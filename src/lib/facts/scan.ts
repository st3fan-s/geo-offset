/**
 * Faktenblatt automatisch von der Kundenwebsite befüllen und gezielt sagen, was fehlt.
 * Ablauf: wichtige Seiten wählen → Fakten aus Schema.org, Impressum-Mustern und (mit Gemini) aus dem Text lesen
 * → jedes KI-Zitat gegen den Seitentext prüfen → zusammenführen, Widersprüche markieren
 * → als Vorschläge speichern (Stefan bestätigt) → Lücken und Widersprüche als Hinweise.
 */
import { and, eq, gte, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Analysis } from "@/db/schema";
import { get, parsePage, sitemapUrls } from "../crawler";
import { parseRobots } from "../robots";
import { draftJson, geminiConfigured, Type } from "../gemini";
import { getSetting, setSetting } from "../settings";
import { latestCrawl } from "../audit";
import {
  anchors, pickPages, schemaFacts, textFacts, quoteFound, mergeFacts, normLabel, normValue, GROUPS,
  type RawFact, type FactGroup, type Canon, type PageKind,
} from "./extract";

export type GapKind = "conflict" | "fact" | "schema" | "page" | "ai";
export type Gap = {
  key: string;
  kind: GapKind;
  priority: "high" | "medium" | "low";
  title: string;
  detail: string;
  /** Vorschlag für die Bezeichnung im Faktenblatt (Button „Fakt ergänzen“) */
  label?: string;
  group?: FactGroup;
  urls?: string[];
  /** Fix, der das schon löst (Link in die Fix-Liste) */
  fixId?: number;
};

export type ScanState = {
  status: "queued" | "running" | "done" | "failed";
  at: string;
  finishedAt?: string;
  step?: string;
  error?: string;
  pages?: { url: string; kind: PageKind; title: string | null }[];
  businessType?: string;
  counts?: { found: number; suggested: number; unchanged: number; changed: number; conflicts: number; dropped: number };
  gaps?: Gap[];
  ai?: boolean;
};

export const scanKey = (clientId: number) => `factscan:${clientId}`;
export const dismissedKey = (clientId: number) => `factgaps-dismissed:${clientId}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Gemini-Free-Tier: ca. 10 Anfragen pro Minute. Der Scan läuft im Crawl-Strang, daher selbst drosseln. */
const AI_GAP_MS = Number(process.env.FACTSCAN_AI_GAP_MS ?? 7000);

async function state(clientId: number, patch: Partial<ScanState>) {
  const cur = (await getSetting<ScanState>(scanKey(clientId))) ?? { status: "queued", at: new Date().toISOString() };
  await setSetting(scanKey(clientId), { ...cur, ...patch });
}

type Page = { url: string; kind: PageKind; title: string | null; text: string; html: string; jsonld: unknown[]; jsonldTypes: string[] };

async function collectPages(domain: string, mainLang: string): Promise<{ origin: string; pages: Page[] }> {
  const bare = domain.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const host = bare.replace(/\/.*$/, "").replace(/^www\./, "");
  const home = await get(`https://${bare}/`).catch(() => get(`http://${bare}/`));
  const origin = new URL(home.url).origin;
  const robots = await get(`${origin}/robots.txt`).catch(() => null);
  const sm = parseRobots(robots?.status === 200 ? robots.text : "").sitemaps;
  const fromSitemap = await sitemapUrls(origin, sm, host, 600).catch(() => [] as string[]);
  const cache = new Map<string, Awaited<ReturnType<typeof get>>>([[home.url, home]]);
  const fetchOnce = async (u: string) => cache.get(u) ?? get(u).then((r) => { cache.set(u, r); return r; });
  const max = Number(process.env.FACTSCAN_MAX_PAGES ?? 24);
  const cands = [{ url: home.url }, ...anchors(home.text, home.url, host), ...fromSitemap.map((url) => ({ url }))];
  // Zweite Ebene: Links aus Sprach-Startseiten und Produktübersichten (falls die Sitemap fehlt)
  for (const p of pickPages(cands, mainLang, max).filter((x) => (x.kind === "home" || x.kind === "products") && x.url !== home.url).slice(0, 6)) {
    try { const r = await fetchOnce(p.url); if (r.type.includes("html")) cands.push(...anchors(r.text, r.url, host)); } catch { /* */ }
  }
  const picked = pickPages(cands, mainLang, max);
  const pages: Page[] = [];
  const queue = [...picked];
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (queue.length) {
      const p = queue.shift()!;
      try {
        const r = await fetchOnce(p.url);
        if (r.status !== 200 || !r.type.includes("html")) continue;
        const parsed = parsePage(r.text, r.url, host);
        pages.push({ url: r.url, kind: p.kind, title: parsed.title, text: parsed.text, html: r.text, jsonld: parsed.jsonld, jsonldTypes: parsed.jsonldTypes });
      } catch { /* Seite nicht erreichbar */ }
    }
  }));
  const order = new Map(picked.map((p, i) => [p.url, i]));
  pages.sort((a, b) => (order.get(a.url) ?? 99) - (order.get(b.url) ?? 99));
  return { origin, pages };
}

const factSchema = {
  type: Type.OBJECT,
  properties: {
    facts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          page: { type: Type.INTEGER },
          group: { type: Type.STRING, enum: GROUPS },
          label: { type: Type.STRING },
          value: { type: Type.STRING },
          quote: { type: Type.STRING },
        },
        required: ["page", "group", "label", "value", "quote"],
      },
    },
  },
  required: ["facts"],
};

/** Gemini liest Fakten aus dem Seitentext. Jeder Fakt braucht ein wörtliches Zitat, das danach geprüft wird. */
async function aiFacts(client: { name: string; language: string }, pages: Page[], existingLabels: string[]) {
  const out: RawFact[] = [];
  let dropped = 0;
  const batches: Page[][] = [];
  for (let i = 0; i < pages.length; i += 6) batches.push(pages.slice(i, i + 6));
  for (const [bi, batch] of batches.entries()) {
    if (bi > 0) await sleep(AI_GAP_MS);
    const res = await draftJson<{ facts: { page: number; group: FactGroup; label: string; value: string; quote: string }[] }>(
      `Du erstellst das Faktenblatt für ${client.name}. Das Faktenblatt ist die verbindliche Wahrheit, gegen die Antworten von KI-Assistenten (ChatGPT, Gemini, Copilot) geprüft werden.
Lies die Seiten unten und notiere alle überprüfbaren Fakten über das Unternehmen und sein Angebot, z. B.:
- Unternehmen: Firmenname, Rechtsform, Gründungsjahr, Geschäftsführung, Mitarbeiterzahl, Firmenbuch, Zertifizierungen, Auszeichnungen, Märkte/Exportländer
- Standort/Kontakt: Adresse, Telefon, E-Mail, Einzugsgebiet, Anfahrt, Parken
- Angebot und Produkte: Produktnamen, Einsatzzweck, wichtige technische Daten JE PRODUKT (Leistung/PS/kW, Arbeitsbreite, Gewicht, Arbeitstiefe, Trägergerät), Ausstattung, Kapazitäten (Zimmer, Plätze)
- Preise (nur wenn genannt), Öffnungszeiten, Garantie, Lieferzeiten, Service
- Referenzen: Kunden, Partner, Händler
Regeln:
- Nur was wörtlich auf der Seite steht. Nichts ergänzen, nichts schätzen, keine Werbeaussagen ohne Fakt ("beste Qualität").
- quote = das exakte Textstück aus der Seite (max. 200 Zeichen), in dem der Fakt steht, unverändert abgeschrieben.
- label: kurz, auf Deutsch. Bei Produktdaten "Produktname – Merkmal", z. B. "CR15 – Arbeitsbreite". Gleiche Dinge immer gleich benennen.
- Wenn es im bestehenden Faktenblatt schon eine passende Bezeichnung gibt, genau diese verwenden: ${existingLabels.slice(0, 80).join(" | ") || "(noch leer)"}
- value: knapp, mit Einheit, in der Sprache der Seite.
- page = Nummer der Seite.

${batch.map((p, i) => `### Seite ${i + 1}: ${p.url}\nTitel: ${p.title ?? ""}\n${p.text.slice(0, 6000)}`).join("\n\n")}`,
      factSchema,
    );
    for (const f of res?.facts ?? []) {
      const p = batch[f.page - 1];
      if (!p || !f.value?.trim() || !f.label?.trim()) continue;
      if (!quoteFound(f.quote, p.text)) { dropped++; continue; }
      out.push({ group: GROUPS.includes(f.group) ? f.group : "Sonstiges", label: f.label.trim().slice(0, 120), value: f.value.trim().slice(0, 400), url: p.url, quote: f.quote.trim().slice(0, 300), via: "ai" });
    }
  }
  return { facts: out, dropped };
}

/** Gleicht Bezeichnungen an („Leistung“ und „Motorleistung“ beim selben Produkt), damit Widersprüche auffallen. */
async function unifyLabels(raw: RawFact[], existing: string[]) {
  const labels = [...new Set(raw.map((f) => f.label))];
  if (labels.length < 2) return raw;
  try {
    const res = await draftJson<{ map: { from: string; to: string }[] }>(
      `Vereinheitliche diese Bezeichnungen aus einem Faktenblatt. Bezeichnungen, die dasselbe Merkmal desselben Produkts/derselben Sache meinen, bekommen dieselbe Bezeichnung (bevorzugt eine aus "bestehend", sonst die klarste deutsche).
Verschiedene Produkte oder verschiedene Merkmale NIE zusammenlegen (CR15 und CR200 bleiben getrennt; Arbeitsbreite und Gesamtbreite bleiben getrennt). Gib für jede Bezeichnung from → to zurück.
Bestehend: ${existing.join(" | ") || "(keine)"}
Bezeichnungen:
${labels.map((l) => `- ${l}`).join("\n")}`,
      { type: Type.OBJECT, properties: { map: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { from: { type: Type.STRING }, to: { type: Type.STRING } }, required: ["from", "to"] } } }, required: ["map"] },
    );
    const m = new Map((res?.map ?? []).map((x) => [x.from, x.to.trim()]));
    return raw.map((f) => ({ ...f, label: m.get(f.label) || f.label }));
  } catch (e) {
    console.error("[factscan] Bezeichnungen angleichen fehlgeschlagen", (e as Error).message);
    return raw;
  }
}

/** Speichert Vorschläge. Bestätigte Fakten bleiben unangetastet; geänderte Werte kommen als Vorschlag mit Verweis. */
async function saveSuggestions(clientId: number, canon: Canon[]) {
  const all = await db.select().from(schema.facts).where(eq(schema.facts.clientId, clientId));
  // Alte, unbearbeitete Vorschläge eines früheren Scans ersetzen
  const oldSuggested = all.filter((f) => f.status === "suggested" && f.origin === "scan").map((f) => f.id);
  if (oldSuggested.length) await db.delete(schema.facts).where(inArray(schema.facts.id, oldSuggested));
  const confirmed = all.filter((f) => f.status === "confirmed");
  const rejected = new Set(all.filter((f) => f.status === "rejected").map((f) => `${normLabel(f.label)}|${normValue(f.value, f.label)}`));
  let suggested = 0, unchanged = 0, changed = 0;
  for (const c of canon) {
    const lk = normLabel(c.label);
    const vals = [c.value, ...c.alternatives.map((a) => a.value)].map((v) => normValue(v, c.label));
    const same = confirmed.filter((f) => normLabel(f.label) === lk);
    const match = same.find((f) => vals[0] === normValue(f.value, f.label));
    if (match) {
      // Wert stimmt: nur Belege ergänzen. Widerspruch auf der Website trotzdem melden (über Lücken).
      const sources = [...new Set([...(match.sources ?? []), ...c.sources])];
      await db.update(schema.facts).set({
        sources, sourceUrl: match.sourceUrl ?? c.sources[0], quote: match.quote ?? c.quote, grp: match.grp ?? c.group,
        alternatives: c.alternatives, updatedAt: new Date(),
      }).where(eq(schema.facts.id, match.id));
      unchanged++;
      continue;
    }
    // Mehrfachwerte (zweite E-Mail usw.) nicht als Änderung behandeln, wenn der bestätigte Wert irgendwo vorkommt
    if (same.length && same.some((f) => vals.includes(normValue(f.value, f.label)))) { unchanged++; continue; }
    if (rejected.has(`${lk}|${vals[0]}`)) continue;
    await db.insert(schema.facts).values({
      clientId, label: c.label, value: c.value, grp: c.group, quote: c.quote, sources: c.sources, sourceUrl: c.sources[0] ?? null,
      alternatives: c.alternatives, status: "suggested", origin: "scan", replacesId: same[0]?.id ?? null, updatedAt: new Date(),
    });
    suggested++;
    if (same.length) changed++;
  }
  return { suggested, unchanged, changed };
}

const path = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };

/** Feste Prüfungen ohne KI: Widersprüche, Schema, Impressum, Fragen aus KI-Antworten. */
async function ruleGaps(clientId: number, pages: Page[], canon: Canon[]): Promise<Gap[]> {
  const gaps: Gap[] = [];
  for (const c of canon.filter((x) => x.alternatives.length)) {
    const vals = [{ value: c.value, sources: c.sources }, ...c.alternatives];
    gaps.push({
      key: `conflict:${normLabel(c.label)}`, kind: "conflict", priority: "high", group: c.group, label: c.label,
      title: `Widerspruch auf der Website: ${c.label}`,
      detail: `Die Website nennt ${vals.map((v) => `„${v.value}“ (${v.sources.map(path).slice(0, 3).join(", ")})`).join(" und ")}. KI-Assistenten übernehmen dann eine der Angaben zufällig. Richtigen Wert bestätigen und auf allen Seiten vereinheitlichen.`,
      urls: [...new Set(vals.flatMap((v) => v.sources))],
    });
  }
  const home = pages.find((p) => p.kind === "home");
  const orgTypes = /Organization|Corporation|LocalBusiness|Store|Hotel|Restaurant|Service|Company|Manufacturer|Dealer|LodgingBusiness|FoodEstablishment/;
  const orgPage = pages.find((p) => p.jsonldTypes.some((t) => orgTypes.test(t)));
  const crawl = await latestCrawl(clientId);
  const [orgFix] = await db.select({ id: schema.fixes.id }).from(schema.fixes).where(and(eq(schema.fixes.clientId, clientId), eq(schema.fixes.dedupeKey, "jsonld:org")));
  if (home && !orgPage) {
    gaps.push({
      key: "schema:org", kind: "schema", priority: "high", fixId: orgFix?.id,
      title: "Unternehmensdaten fehlen als Schema.org",
      detail: "Keine der geprüften Seiten hat Organization- oder LocalBusiness-Daten (JSON-LD). Damit fehlen Name, Adresse, Kontakt und Profile in maschinenlesbarer Form. Der nächste Website-Audit schreibt den Schema-Fix mit den bestätigten Fakten.",
      urls: [home.url],
    });
  } else if (orgPage) {
    const sch = canon.filter((c) => c.sources.includes(orgPage.url));
    const hasSame = pages.some((p) => /"sameAs"/.test(p.html));
    const missing = [
      !/"address"/.test(orgPage.html) && "Adresse",
      !/"telephone"/.test(orgPage.html) && "Telefon",
      !hasSame && canon.some((c) => c.group === "Social") && "Social-Profile (sameAs)",
      !/"logo"/.test(orgPage.html) && "Logo",
    ].filter(Boolean) as string[];
    if (missing.length) gaps.push({
      key: "schema:org-fields", kind: "schema", priority: "medium", fixId: orgFix?.id,
      title: `Unternehmens-Schema unvollständig: ${missing.join(", ")}`,
      detail: `Das Schema auf ${path(orgPage.url)} (${orgPage.jsonldTypes.filter((t) => orgTypes.test(t)).join(", ")}) enthält ${missing.join(", ")} nicht, obwohl die Angaben ${sch.length ? "teilweise " : ""}auf der Website stehen. KI-Assistenten lesen diese Felder direkt.`,
      urls: [orgPage.url],
    });
  }
  const productPages = pages.filter((p) => p.kind === "product");
  const noProduct = productPages.filter((p) => !p.jsonldTypes.some((t) => /Product|Service|Offer|Vehicle|HotelRoom|Menu/.test(t)));
  if (noProduct.length >= 2) gaps.push({
    key: "schema:product", kind: "schema", priority: "medium",
    title: `${noProduct.length} Produktseiten ohne Product-Schema`,
    detail: "Produktname, technische Daten und Hersteller stehen nur im Fließtext. Mit Product-Schema (name, description, brand, additionalProperty für Leistung, Breite, Gewicht) übernehmen KI-Assistenten die Daten verlässlicher und mischen Modelle seltener.",
    urls: noProduct.map((p) => p.url),
  });
  if (!pages.some((p) => p.kind === "impressum")) gaps.push({
    key: "page:impressum", kind: "page", priority: "medium",
    title: "Kein Impressum gefunden",
    detail: "Im Impressum stehen Firmenname, Rechtsform, Firmenbuch und UID. KI-Assistenten nutzen es, um das Unternehmen eindeutig zuzuordnen. Ist es nur als Bild oder PDF hinterlegt, als Text auf eine eigene Seite stellen.",
  });
  if (!pages.some((p) => p.kind === "faq") && !pages.some((p) => p.jsonldTypes.includes("FAQPage"))) gaps.push({
    key: "page:faq", kind: "page", priority: "low",
    title: "Keine FAQ-Seite",
    detail: "KI-Assistenten beantworten Fragen gern mit Passagen aus FAQs. Eine FAQ mit den echten Kundenfragen (z. B. aus den Prompts und der Search Console) erhöht die Chance, zitiert zu werden.",
  });
  if (crawl?.status === "done" && !crawl.llmsTxt) {
    const [lf] = await db.select({ id: schema.fixes.id }).from(schema.fixes).where(and(eq(schema.fixes.clientId, clientId), eq(schema.fixes.dedupeKey, "llms")));
    gaps.push({ key: "page:llms", kind: "page", priority: "low", fixId: lf?.id, title: "llms.txt fehlt", detail: "Die llms.txt fasst die wichtigsten Seiten und die bestätigten Fakten für KI-Assistenten zusammen. Der Fix dafür wird mit dem Faktenblatt befüllt." });
  }
  // Was KI-Assistenten über den Kunden behaupten, wozu das Faktenblatt nichts sagt
  const answers = await db.select({ analysis: schema.answers.analysis, engine: schema.answers.engine }).from(schema.answers)
    .where(and(eq(schema.answers.clientId, clientId), gte(schema.answers.askedAt, new Date(Date.now() - 90 * 864e5))));
  const unknown = new Map<string, { claim: string; n: number; engines: Set<string> }>();
  for (const a of answers) for (const c of (a.analysis as Analysis | null)?.claims ?? []) {
    if (c.verdict !== "unknown") continue;
    const k = c.claim.toLowerCase().slice(0, 80);
    const g = unknown.get(k) ?? { claim: c.claim, n: 0, engines: new Set<string>() };
    g.n++; g.engines.add(a.engine); unknown.set(k, g);
  }
  const top = [...unknown.values()].sort((a, b) => b.n - a.n).slice(0, 6);
  if (top.length) gaps.push({
    key: "ai:unknown", kind: "ai", priority: "high",
    title: `${top.length === 1 ? "Eine KI-Aussage" : `${top.length} KI-Aussagen`} ohne Gegenstück im Faktenblatt`,
    detail: `KI-Assistenten sagen über ${top.length === 1 ? "diesen Punkt" : "diese Punkte"} etwas, das das Faktenblatt weder bestätigt noch widerlegt, daher wird es nicht geprüft: ${top.map((t) => `„${t.claim}“`).join("; ")}. Richtigen Wert als Fakt ergänzen.`,
  });
  return gaps;
}

/** Gemini schätzt die Branche und sagt, welche Fakten für genau diesen Kunden noch fehlen. */
async function aiGaps(client: { name: string; domain: string; market: string }, pages: Page[], facts: { label: string; value: string }[]) {
  const res = await draftJson<{ businessType: string; gaps: { title: string; detail: string; priority: "high" | "medium" | "low"; kind: "fact" | "page"; label: string; group: FactGroup; where: string }[] }>(
    `Du bist GEO-Berater (Sichtbarkeit in KI-Assistenten). Kunde: ${client.name} (${client.domain}, Markt ${client.market}).
Geprüfte Seiten: ${pages.map((p) => `${new URL(p.url).pathname} („${p.title ?? ""}“, Schema: ${p.jsonldTypes.join(", ") || "keins"})`).join("; ")}
Bekannte Fakten (${facts.length}):
${facts.slice(0, 150).map((f) => `- ${f.label}: ${f.value.slice(0, 120)}`).join("\n") || "(keine)"}

1. businessType: Branche/Geschäftsmodell in wenigen Worten (z. B. "Hersteller von Anbaugeräten für Forst und Bau, B2B").
2. gaps: bis zu 8 konkrete Angaben, die für GENAU diese Branche wichtig sind, damit KI-Assistenten den Kunden richtig empfehlen und beschreiben, und die in den Fakten oben FEHLEN (nicht wiederholen, was schon da ist).
   Denke an Kaufentscheidungen: was fragen Interessenten eine KI vor dem Kauf/der Buchung? (z. B. für Maschinenhersteller: Trägergerät und benötigte PS je Modell, Händlernetz/Länder, Service und Ersatzteile, Lieferzeit, Garantie, Preisrahmen, Einsatzgebiete, Vergleich der Modelle).
   Je Lücke: title (kurz, deutsch), detail (1–2 Sätze, warum das für KI-Antworten zählt und was konkret ergänzt werden soll), priority, kind ("fact" = Angabe fehlt, "page" = eigene Seite/Abschnitt fehlt), label (Bezeichnung für das Faktenblatt), group (${GROUPS.join(", ")}), where (Pfad der passenden Seite oder "neu").`,
    {
      type: Type.OBJECT,
      properties: {
        businessType: { type: Type.STRING },
        gaps: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: {
          title: { type: Type.STRING }, detail: { type: Type.STRING }, priority: { type: Type.STRING, enum: ["high", "medium", "low"] },
          kind: { type: Type.STRING, enum: ["fact", "page"] }, label: { type: Type.STRING }, group: { type: Type.STRING, enum: GROUPS }, where: { type: Type.STRING },
        }, required: ["title", "detail", "priority", "kind", "label", "group", "where"] } },
      },
      required: ["businessType", "gaps"],
    },
  );
  const gaps: Gap[] = (res?.gaps ?? []).slice(0, 8).map((g) => ({
    key: `${g.kind}:${normLabel(g.label || g.title)}`, kind: g.kind, priority: g.priority, title: g.title, detail: g.detail,
    label: g.label || undefined, group: GROUPS.includes(g.group) ? g.group : "Sonstiges",
    urls: g.where && g.where !== "neu" && g.where.startsWith("/") ? [g.where] : undefined,
  }));
  return { businessType: res?.businessType ?? "", gaps };
}

export async function runFactScan(clientId: number) {
  const [client] = await db.select().from(schema.clients).where(eq(schema.clients.id, clientId));
  if (!client) return;
  const ai = await geminiConfigured();
  await state(clientId, { status: "running", step: "Seiten auswählen", error: undefined, ai });
  try {
    const { pages } = await collectPages(client.domain, client.language);
    if (!pages.length) throw new Error(`Die Website ${client.domain} war nicht erreichbar.`);
    await state(clientId, { step: `${pages.length} Seiten lesen`, pages: pages.map((p) => ({ url: p.url, kind: p.kind, title: p.title })) });

    const existing = await db.select().from(schema.facts).where(and(eq(schema.facts.clientId, clientId), eq(schema.facts.status, "confirmed")));
    let raw: RawFact[] = pages.flatMap((p) => [...schemaFacts(p.jsonld, p.url), ...textFacts(p.html, p.text, p.url)]);
    let dropped = 0;
    if (ai) {
      const r = await aiFacts(client, pages, existing.map((f) => f.label));
      dropped = r.dropped;
      await sleep(AI_GAP_MS);
      raw = await unifyLabels([...raw, ...r.facts], existing.map((f) => f.label));
    }
    const canon = mergeFacts(raw);
    await state(clientId, { step: "Vorschläge speichern" });
    const saved = await saveSuggestions(clientId, canon);

    await state(clientId, { step: "Lücken suchen" });
    const gaps = await ruleGaps(clientId, pages, canon);
    let businessType: string | undefined;
    if (ai) {
      await sleep(AI_GAP_MS);
      try {
        const known = [...existing, ...canon].map((f) => ({ label: f.label, value: f.value }));
        const r = await aiGaps(client, pages, known);
        businessType = r.businessType;
        for (const g of r.gaps) if (!gaps.some((x) => x.key === g.key)) gaps.push(g);
      } catch (e) { console.error("[factscan] Lücken-Analyse fehlgeschlagen", (e as Error).message); }
    }
    const prio = { high: 0, medium: 1, low: 2 };
    gaps.sort((a, b) => prio[a.priority] - prio[b.priority]);
    await state(clientId, {
      status: "done", step: undefined, finishedAt: new Date().toISOString(), businessType, gaps,
      counts: { found: canon.length, ...saved, conflicts: canon.filter((c) => c.alternatives.length).length, dropped },
    });
  } catch (e) {
    await state(clientId, { status: "failed", step: undefined, error: (e as Error).message, finishedAt: new Date().toISOString() });
    throw e;
  }
}
