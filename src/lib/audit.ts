import { and, eq, desc } from "drizzle-orm";
import { db, schema } from "@/db";
import type { CrawlResult, PageResult } from "./crawler";
import { allowBots, AI_BOTS } from "./robots";
import { proposeFix } from "./fixes";
import { draftJson, geminiConfigured, Type } from "./gemini";

type Client = typeof schema.clients.$inferSelect;
type Issue = { code: string; severity: "error" | "warning" | "ai" | "notice"; title: string; detail: string; urls: string[] };

const path = (u: string) => { try { const x = new URL(u); return x.pathname + x.search; } catch { return u; } };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Wichtige Seiten: Startseite plus Seiten mit den meisten internen Verweisen. */
const ARCHIVE = /\/(author|category|tag|page|feed|kategorie|schlagwort)\//i;

/** Normalisiert URLs für den Vergleich (ohne Hash, Query, abschließenden Slash). */
function norm(u: string) {
  try { const x = new URL(u); return (x.origin + x.pathname).replace(/\/+$/, ""); } catch { return u; }
}

/** Wichtigste Seiten nach internen Links: ohne Duplikate, Archive und geschützte Bereiche. */
export function keyPages(pages: PageResult[], n = 8) {
  const inbound = new Map<string, number>();
  for (const p of pages) for (const l of p.links) inbound.set(norm(l), (inbound.get(norm(l)) ?? 0) + 1);
  const seen = new Set<string>();
  return pages.filter((p) => {
    if (p.status !== 200 || p.noindex || p.redirectedTo) return false;
    const pth = new URL(p.url).pathname;
    if (ARCHIVE.test(pth) || isProtected(p.url)) return false;
    const k = norm(p.canonical ?? p.url);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => (inbound.get(norm(b.url)) ?? 0) - (inbound.get(norm(a.url)) ?? 0)).slice(0, n);
}

/** Entfernt einen gemeinsamen Seitennamen-Suffix wie " – Testhotel" aus Titeln. */
export function cleanTitles(titles: (string | null)[]) {
  const suf = new Map<string, number>();
  for (const t of titles) { const m = t?.match(/\s[–—|·-]\s[^–—|·-]+$/); if (m) suf.set(m[0], (suf.get(m[0]) ?? 0) + 1); }
  const common = [...suf.entries()].filter(([, c]) => c >= 2).map(([s]) => s);
  return titles.map((t) => { if (!t) return t; for (const s of common) if (t.endsWith(s) && t.length > s.length) return t.slice(0, -s.length).trim(); return t; });
}

/** Wertet einen Crawl aus: Befunde (Issues) und Gesundheitswert. */
export function evaluate(c: CrawlResult): { issues: Issue[]; health: number } {
  const ok = c.pages.filter((p) => p.status === 200 && !p.redirectedTo);
  const issues: Issue[] = [];
  const add = (i: Issue) => { if (i.urls.length || ["robots", "llms", "firewall", "org_schema", "js_only"].some((k) => i.code.startsWith(k))) issues.push(i); };

  const errors = c.pages.filter((p) => p.status === null || p.status >= 500);
  add({ code: "server_error", severity: "error", title: "Seiten mit Serverfehler", detail: `${plural(errors.length, "Seite antwortet", "Seiten antworten")} mit einem Fehler oder gar nicht.`, urls: errors.map((p) => p.url) });

  const broken = [...c.brokenLinks.keys()];
  if (broken.length) {
    const from = new Set([...c.brokenLinks.values()].flat());
    add({ code: "broken_links", severity: "error", title: "Defekte interne Links", detail: `${plural(broken.length, "Ziel ist", "Ziele sind")} nicht erreichbar, verlinkt von ${plural(from.size, "Seite", "Seiten")}.`, urls: broken });
  }

  const blocked = Object.entries(c.botAccess).filter(([, v]) => v === "blocked").map(([k]) => k);
  if (blocked.length) add({ code: "robots_blocked", severity: "ai", title: `KI-Crawler gesperrt: ${blocked.join(", ")}`, detail: "robots.txt verbietet diesen Crawlern die ganze Website. Ihre KI-Antworten können die Seite dann nicht lesen oder zitieren.", urls: [] });
  if (c.firewallBlocked.length) add({ code: "firewall_blocked", severity: "ai", title: `Firewall blockiert ${c.firewallBlocked.join(", ")}`, detail: "Die robots.txt erlaubt den Zugriff, aber der Server weist diese Crawler ab (z. B. Sicherheits-Plugin oder CDN). Das muss im Hosting oder Sicherheits-Plugin freigegeben werden.", urls: [] });
  if (!c.llmsTxt) add({ code: "llms_missing", severity: "ai", title: "Keine llms.txt", detail: "Eine llms.txt gibt KI-Assistenten eine kurze, geprüfte Zusammenfassung der Website und ihrer wichtigsten Seiten.", urls: [] });

  const home = c.pages.find((p) => p.url === c.origin + "/");
  const orgTypes = ["Organization", "LocalBusiness", "Hotel", "Restaurant", "Store", "ProfessionalService", "MedicalBusiness", "LodgingBusiness", "Corporation"];
  if (home && !home.jsonldTypes.some((t) => orgTypes.includes(t) || t.endsWith("Business"))) {
    add({ code: "org_schema_missing", severity: "ai", title: "Kein Unternehmens-Schema auf der Startseite", detail: "Strukturierte Daten (Organization/LocalBusiness) sagen KI und Suchmaschinen eindeutig, wer ihr seid, wo und wann ihr erreichbar seid.", urls: [home.url] });
  }

  const noMeta = ok.filter((p) => !p.noindex && !p.metaDescription);
  add({ code: "meta_missing", severity: "warning", title: "Fehlende Meta-Beschreibungen", detail: `${plural(noMeta.length, "Seite hat", "Seiten haben")} keine Meta-Beschreibung.`, urls: noMeta.map((p) => p.url) });
  const noTitle = ok.filter((p) => !p.title);
  add({ code: "title_missing", severity: "error", title: "Seiten ohne Titel", detail: `${plural(noTitle.length, "Seite", "Seiten")} ohne <title>.`, urls: noTitle.map((p) => p.url) });
  const byTitle = new Map<string, string[]>();
  for (const p of ok) if (p.title && !p.noindex) byTitle.set(p.title, [...(byTitle.get(p.title) ?? []), p.url]);
  const dup = [...byTitle.values()].filter((v) => v.length > 1).flat();
  add({ code: "title_duplicate", severity: "warning", title: "Doppelte Seitentitel", detail: `${plural(dup.length, "Seite teilt", "Seiten teilen")} den Titel mit einer anderen Seite.`, urls: dup });
  const noH1 = ok.filter((p) => !p.h1 && !p.noindex);
  add({ code: "h1_missing", severity: "notice", title: "Seiten ohne H1-Überschrift", detail: `${plural(noH1.length, "Seite", "Seiten")} ohne Hauptüberschrift.`, urls: noH1.map((p) => p.url) });
  const alt = ok.filter((p) => p.imagesMissingAlt.length);
  const altCount = new Set(alt.flatMap((p) => p.imagesMissingAlt)).size;
  add({ code: "alt_missing", severity: "warning", title: "Bilder ohne Alt-Text", detail: `${plural(altCount, "Bild", "Bilder")} auf ${plural(alt.length, "Seite", "Seiten")} ohne Bildbeschreibung.`, urls: alt.map((p) => p.url) });
  const slow = ok.filter((p) => p.loadMs > 2500);
  add({ code: "slow", severity: "warning", title: "Langsame Server-Antwort", detail: `${plural(slow.length, "Seite braucht", "Seiten brauchen")} über 2,5 s, bis das HTML da ist.`, urls: slow.map((p) => p.url) });
  const thin = ok.filter((p) => !p.noindex && p.wordCount < 150);
  add({ code: "thin", severity: "notice", title: "Sehr wenig Text", detail: `${plural(thin.length, "Seite hat", "Seiten haben")} unter 150 Wörter. KI-Assistenten finden dort kaum zitierbare Antworten.`, urls: thin.map((p) => p.url) });
  const noindex = c.pages.filter((p) => p.noindex);
  add({ code: "noindex", severity: "notice", title: "Seiten auf noindex", detail: `${plural(noindex.length, "Seite ist", "Seiten sind")} für Suchmaschinen gesperrt. Bitte prüfen, ob das gewollt ist.`, urls: noindex.map((p) => p.url) });
  const jsHeavy = [...c.jsOnly.entries()].filter(([, r]) => r > 0.4).map(([u]) => u);
  if (jsHeavy.length) add({ code: "js_only", severity: "ai", title: "Inhalte nur mit JavaScript sichtbar", detail: "Auf diesen Seiten erscheint ein großer Teil des Textes erst mit JavaScript. Viele KI-Crawler führen kein JavaScript aus und sehen eine fast leere Seite.", urls: jsHeavy });

  const w = { error: 6, warning: 2, ai: 5, notice: 0.5 };
  const penalty = issues.reduce((s, i) => s + w[i.severity] * Math.min(5, Math.max(1, Math.ceil(i.urls.length / 3))), 0);
  return { issues, health: Math.max(0, Math.min(100, Math.round(100 - penalty))) };
}

/** Geschützte Pfade, die GEO Offset nie ändert (Buchung, Preise, Warenkorb). */
export const PROTECTED = (process.env.PROTECTED_PATHS ?? "/buchung,/booking,/preise,/prices,/checkout,/warenkorb,/cart,/kasse").split(",").map((s) => s.trim()).filter(Boolean);
const isProtected = (u: string) => PROTECTED.some((p) => path(u).toLowerCase().startsWith(p.toLowerCase()));

/** Macht aus einem Crawl konkrete Fix-Vorschläge. */
export async function proposeAuditFixes(client: Client, crawlId: number, c: CrawlResult, issueIds: Map<string, number>) {
  const facts = await db.select().from(schema.facts).where(and(eq(schema.facts.clientId, client.id), eq(schema.facts.status, "confirmed")));
  const ok = c.pages.filter((p) => p.status === 200);
  const link = async (code: string, fixId: number) => {
    const iid = issueIds.get(code);
    if (iid) await db.update(schema.issues).set({ fixId }).where(eq(schema.issues.id, iid));
  };

  // robots.txt: gesperrte KI-Crawler zulassen
  const blocked = Object.entries(c.botAccess).filter(([, v]) => v === "blocked").map(([k]) => k);
  if (blocked.length) {
    const before = c.robotsTxt ?? "";
    const after = allowBots(before, blocked, PROTECTED.filter((p) => before.toLowerCase().includes(p)));
    const id = await proposeFix({
      clientId: client.id, type: "robots", category: "KI-Crawler-Zugriff", source: "audit", dedupeKey: "robots",
      title: `${blocked.join(", ")} in robots.txt zulassen`,
      why: `robots.txt sperrt ${blocked.join(", ")} für die ganze Website. Diese Crawler versorgen ${blocked.map((b) => AI_BOTS.find((x) => x.agent === b)?.owner ?? b).join(", ")}. Andere Regeln bleiben unverändert, Buchungs- und Preisseiten bleiben gesperrt.`,
      evidence: blocked.map((b) => ({ tone: "red" as const, text: `${b}: Disallow: / (gesperrt)` })),
      payload: { before, body: after }, targets: ["/robots.txt"], impact: blocked.some((b) => /GPTBot|OAI|Google-Extended|Bingbot|Googlebot/.test(b)) ? "high" : "medium",
      helps: blocked.join(", "),
    });
    await link("robots_blocked", id);
  }

  // llms.txt
  if (!c.llmsTxt) {
    const kp = keyPages(c.pages, 10);
    const titles = cleanTitles(kp.map((p) => p.title ?? null));
    const home = c.pages.find((p) => p.url === c.origin + "/");
    const summary = home?.metaDescription ?? facts.slice(0, 2).map((f) => `${f.label}: ${f.value}`).join(". ");
    const body = [
      `# ${client.name}`, "",
      summary ? `> ${summary}` : null, summary ? "" : null,
      "## Wichtige Seiten",
      ...kp.map((p, i) => `- [${(titles[i] || path(p.url)).replace(/[[\]]/g, "")}](${p.url})${p.metaDescription ? `: ${p.metaDescription}` : ""}`),
      ...(facts.length ? ["", "## Fakten", ...facts.map((f) => `- ${f.label}: ${f.value}`)] : []),
      "",
    ].filter((l) => l !== null).join("\n");
    const id = await proposeFix({
      clientId: client.id, type: "llms_txt", category: "KI-Crawler-Zugriff", source: "audit", dedupeKey: "llms",
      title: "llms.txt veröffentlichen",
      why: "Die llms.txt gibt KI-Assistenten eine kurze, kuratierte Zusammenfassung der Website mit den wichtigsten Seiten und den Fakten aus dem Faktenblatt.",
      evidence: [{ tone: "yel", text: "Beim letzten Crawl keine /llms.txt gefunden" }],
      payload: { body }, targets: ["/llms.txt"], impact: "medium", helps: "ChatGPT, Claude, Perplexity, Copilot",
    });
    await link("llms_missing", id);
  }

  // Weiterleitungen für defekte interne Links
  const targets = ok.filter((p) => !p.redirectedTo && !p.noindex);
  const redirects = [...c.brokenLinks.keys()].filter((u) => !isProtected(u)).slice(0, 50).map((u) => ({ from: path(u), to: bestMatch(path(u), targets.map((p) => path(p.url))), code: 301 }));
  if (redirects.length) {
    const id = await proposeFix({
      clientId: client.id, type: "redirect", category: "Technisches SEO", source: "audit", dedupeKey: "redirects",
      title: `${plural(redirects.length, "defekten Link", "defekte Links")} weiterleiten`,
      why: "Interne Links zeigen auf Seiten, die es nicht mehr gibt. 301-Weiterleitungen schicken Besucher und Crawler zur passendsten aktuellen Seite. Ziele bitte prüfen.",
      evidence: [{ tone: "red", text: `${plural(redirects.length, "internes Ziel liefert", "interne Ziele liefern")} 404 oder einen Fehler` }],
      payload: { items: redirects }, targets: redirects.map((r) => r.from), impact: "medium", helps: "Google, Bing",
    });
    await link("broken_links", id);
  }

  if (!geminiConfigured()) return;

  // Unternehmens-Schema
  const home = c.pages.find((p) => p.url === c.origin + "/");
  if (home && issueIds.has("org_schema_missing")) {
    try {
      const out = await draftJson<{ jsonld: string; type: string }>(
        `Erstelle JSON-LD (schema.org) für die Startseite dieses Unternehmens. Wähle den spezifischsten passenden Typ (z. B. Hotel, Restaurant, LocalBusiness, ProfessionalService, Organization).
Nutze NUR Angaben aus dem Faktenblatt und dem Seitentext; erfinde nichts. Lass Felder weg, die du nicht belegen kannst.
Name: ${client.name}
URL: ${c.origin}/
Faktenblatt:
${facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "(leer)"}
Seitentext (Auszug): ${home.text.slice(0, 4000)}
Gib "type" (gewählter Typ) und "jsonld" (das JSON-LD-Objekt als String) zurück.`,
        { type: Type.OBJECT, properties: { type: { type: Type.STRING }, jsonld: { type: Type.STRING } }, required: ["type", "jsonld"] },
      );
      const schemaObj = JSON.parse(out.jsonld);
      const id = await proposeFix({
        clientId: client.id, type: "jsonld", category: "Fakten in KI-Antworten", source: "audit", dedupeKey: "jsonld:org",
        title: `${out.type}-Schema auf der Startseite ergänzen`,
        why: "Die Startseite hat keine strukturierten Unternehmensdaten. Mit Name, Adresse, Kontakt und Öffnungszeiten als JSON-LD lesen KI-Assistenten und Suchmaschinen die Fakten direkt aus der Quelle. Entwurf aus dem Faktenblatt, bitte prüfen.",
        evidence: [{ tone: "yel", text: `Startseite: ${home.jsonldTypes.length ? `nur ${home.jsonldTypes.join(", ")}` : "kein JSON-LD"}` }],
        payload: { schema: schemaObj }, targets: ["/"], impact: "high", helps: "Alle Engines",
      });
      await link("org_schema_missing", id);
    } catch (e) { console.error("Schema-Entwurf fehlgeschlagen", e); }
  }

  // Meta-Beschreibungen (max. 25 pro Lauf)
  const noMeta = ok.filter((p) => !p.noindex && !p.metaDescription && !isProtected(p.url)).slice(0, 25);
  if (noMeta.length) {
    try {
      const out = await draftJson<{ items: { path: string; description: string }[] }>(
        `Schreibe Meta-Beschreibungen (max. 155 Zeichen, Sprache der Seite, sachlich, mit dem wichtigsten Nutzen, keine Übertreibungen) für diese Seiten von ${client.name}. Nutze nur Informationen aus dem Seitentext.
${noMeta.map((p) => `### ${path(p.url)}\nTitel: ${p.title ?? ""}\nText: ${p.text.slice(0, 1200)}`).join("\n\n")}`,
        { type: Type.OBJECT, properties: { items: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { path: { type: Type.STRING }, description: { type: Type.STRING } }, required: ["path", "description"] } } }, required: ["items"] },
      );
      const items = out.items.filter((i) => noMeta.some((p) => path(p.url) === i.path)).map((i) => ({ path: i.path, description: i.description.slice(0, 160) }));
      if (items.length) {
        const id = await proposeFix({
          clientId: client.id, type: "meta", category: "Technisches SEO", source: "audit", dedupeKey: "meta",
          title: `${plural(items.length, "fehlende Meta-Beschreibung", "fehlende Meta-Beschreibungen")} schreiben`,
          why: "Diese Seiten haben keine Meta-Beschreibung. Die Entwürfe sind aus dem Text der jeweiligen Seite geschrieben, unter 155 Zeichen.",
          evidence: [{ tone: "yel", text: `${plural(noMeta.length, "Seite", "Seiten")} ohne Beschreibung` }],
          payload: { items }, targets: items.map((i) => i.path), impact: "medium", helps: "Google, Bing",
        });
        await link("meta_missing", id);
      }
    } catch (e) { console.error("Meta-Entwurf fehlgeschlagen", e); }
  }

  // Alt-Texte (max. 15 Bilder pro Lauf, Gemini sieht das Bild)
  const imgs = [...new Set(ok.filter((p) => !isProtected(p.url)).flatMap((p) => p.imagesMissingAlt))].slice(0, 15);
  if (imgs.length) {
    const items: { src: string; alt: string }[] = [];
    for (const src of imgs) {
      try {
        const alt = await describeImage(src, client.language);
        if (alt) items.push({ src, alt });
      } catch { /* Bild nicht ladbar */ }
    }
    if (items.length) {
      const id = await proposeFix({
        clientId: client.id, type: "alt_text", category: "Technisches SEO", source: "audit", dedupeKey: "alt",
        title: `Alt-Texte für ${plural(items.length, "Bild", "Bilder")} ergänzen`,
        why: "Bildbeschreibungen helfen Suchmaschinen und KI-Assistenten, die Inhalte zu verstehen, und machen die Seite barrierefreier. Die Entwürfe beschreiben, was auf dem Bild zu sehen ist.",
        evidence: [{ tone: "yel", text: `${plural(imgs.length, "Bild", "Bilder")} mit leerem Alt-Text` }],
        payload: { items }, targets: ["*"], impact: "low", helps: "Google Bilder, alle Engines",
      });
      await link("alt_missing", id);
    }
  }
  void crawlId;
}

async function describeImage(src: string, lang: string) {
  const { GoogleGenAI } = await import("@google/genai");
  const { takeQuota } = await import("./quota");
  const r = await fetch(src, { signal: AbortSignal.timeout(15000) });
  const type = r.headers.get("content-type") ?? "";
  if (!r.ok || !/image\/(jpeg|png|webp|gif)/.test(type)) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 4_000_000) return null;
  await takeQuota("gemini");
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  const out = await ai.models.generateContent({
    model: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
    contents: [{ role: "user", parts: [
      { inlineData: { mimeType: type.split(";")[0], data: buf.toString("base64") } },
      { text: `Schreibe einen Alt-Text (max. 120 Zeichen, Sprache: ${lang}) für dieses Bild auf einer Unternehmenswebsite. Beschreibe sachlich, was zu sehen ist. Nur den Text, ohne Anführungszeichen, ohne "Bild von".` },
    ] }],
  });
  return out.text?.trim().replace(/^["„]|["“]$/g, "").slice(0, 125) ?? null;
}

/** Wählt die aktuelle Seite, deren Pfad dem defekten Pfad am ähnlichsten ist. */
export function bestMatch(broken: string, candidates: string[]) {
  const tok = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9äöüß]+/).filter((t) => t.length > 2));
  const b = tok(broken);
  let best = "/", score = 0;
  for (const c of candidates) {
    const t = tok(c);
    const inter = [...b].filter((x) => t.has(x)).length;
    const s = inter / Math.max(1, new Set([...b, ...t]).size) + (c.split("/")[1] === broken.split("/")[1] ? 0.2 : 0);
    if (s > score) { score = s; best = c; }
  }
  return best;
}

export async function latestCrawl(clientId: number) {
  const [c] = await db.select().from(schema.crawls).where(eq(schema.crawls.clientId, clientId)).orderBy(desc(schema.crawls.id)).limit(1);
  return c ?? null;
}
