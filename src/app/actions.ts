"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { token, pairingCode } from "@/lib/tokens";
import { enqueue } from "@/lib/queue";
import * as F from "@/lib/fixes";
import { saveManualAnswer, autoEnginesFor } from "@/lib/visibility";
import { defaultPermissions, pluginStatus, siteFor, createDraft } from "@/lib/wp";
import { draftJson, geminiConfigured, Type } from "@/lib/gemini";
import type { EngineId } from "@/lib/engines";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const n = (fd: FormData, k: string) => Number(fd.get(k));
const back = (path: string, msg: string, err = false): never => redirect(`${path}${path.includes("?") ? "&" : "?"}${err ? "err" : "ok"}=${encodeURIComponent(msg)}`);

/** Führt eine Aktion aus und meldet Fehler als Toast statt als Fehlerseite. */
async function run(path: string, fn: () => Promise<string | void>) {
  await requireUser();
  let msg: string | void = undefined;
  try {
    msg = await fn();
  } catch (e) {
    back(path, (e as Error).message, true);
  }
  revalidatePath("/", "layout");
  if (msg) back(path, msg);
  redirect(path);
}

const cleanDomain = (d: string) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");

/* ---------- Kunden ---------- */

export async function createClient(fd: FormData) {
  await requireUser();
  const domain = cleanDomain(s(fd, "domain"));
  if (!s(fd, "name") || !domain) back("/kunden/neu", "Name und Domain sind Pflicht.", true);
  const [c] = await db.insert(schema.clients).values({
    name: s(fd, "name"), domain, market: s(fd, "market") || "AT", language: s(fd, "language") || "de",
    contactName: s(fd, "contact") || null, approvalToken: token(), monitorToken: token(),
  }).returning();
  const [cr] = await db.insert(schema.crawls).values({ clientId: c.id }).returning();
  await enqueue("crawl", { clientId: c.id, crawlId: cr.id });
  await enqueue("gsc", { clientId: c.id, days: 90 });
  const { scanKey } = await import("@/lib/facts/scan");
  const { setSetting } = await import("@/lib/settings");
  await setSetting(scanKey(c.id), { status: "queued", at: new Date().toISOString(), ai: await geminiConfigured() });
  await enqueue("factscan", { clientId: c.id }, { attempts: 2 });
  back(`/k/${c.id}/fakten`, "Kunde angelegt. Website-Audit und Faktenblatt laufen. Bitte die gefundenen Fakten prüfen und Prompts ergänzen.");
}

export async function updateClient(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/einstellungen`, async () => {
    await db.update(schema.clients).set({
      name: s(fd, "name"), domain: cleanDomain(s(fd, "domain")), market: s(fd, "market"), language: s(fd, "language"),
      contactName: s(fd, "contact") || null, gscProperty: s(fd, "gsc") || null,
    }).where(eq(schema.clients.id, id));
    return "Gespeichert.";
  });
}

export async function archiveClient(fd: FormData) {
  await requireUser();
  await db.update(schema.clients).set({ archived: true }).where(eq(schema.clients.id, n(fd, "clientId")));
  redirect("/?ok=Kunde archiviert.");
}

export async function renewLinks(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/einstellungen`, async () => {
    await db.update(schema.clients).set({ approvalToken: token(), monitorToken: token() }).where(eq(schema.clients.id, id));
    return "Neue Kunden-Links erzeugt. Die alten Links funktionieren nicht mehr.";
  });
}

/** Ein kurzer Testaufruf an Gemini, Ergebnis oder Google-Fehler als Hinweis. */
export async function testGemini() {
  await run("/integrationen", async () => {
    const { generate, MODEL, geminiAuthMode } = await import("@/lib/gemini");
    const { text } = await generate([{ text: "Antworte nur mit: OK" }], { temperature: 0 });
    return `Gemini antwortet (${await geminiAuthMode()}, Modell ${MODEL()}): ${text.trim().slice(0, 40)}`;
  });
}

export async function disconnectGemini() {
  await run("/integrationen", async () => {
    const { GEMINI_ACCOUNT_KEY } = await import("@/lib/gemini");
    const { deleteSetting } = await import("@/lib/settings");
    await deleteSetting(GEMINI_ACCOUNT_KEY);
    return "Gemini-Verbindung mit dem Google-Konto getrennt.";
  });
}

/* ---------- Faktenblatt, Wettbewerber, Prompts ---------- */

const FACTS = (id: number) => `/k/${id}/fakten`;

export async function addFact(fd: FormData) {
  const id = n(fd, "clientId");
  await run(FACTS(id), async () => {
    if (!s(fd, "label") || !s(fd, "value")) throw new Error("Bezeichnung und Wert ausfüllen.");
    await db.insert(schema.facts).values({ clientId: id, label: s(fd, "label"), value: s(fd, "value"), sourceUrl: s(fd, "source") || null, grp: s(fd, "group") || null, status: "confirmed", origin: "manual" });
    return "Fakt gespeichert.";
  });
}

export async function deleteFact(fd: FormData) {
  const id = n(fd, "clientId");
  await run(FACTS(id), async () => { await db.delete(schema.facts).where(and(eq(schema.facts.id, n(fd, "id")), eq(schema.facts.clientId, id))); });
}

export async function updateFact(fd: FormData) {
  const id = n(fd, "clientId");
  await run(FACTS(id), async () => {
    if (!s(fd, "value")) throw new Error("Wert ausfüllen.");
    await db.update(schema.facts).set({ value: s(fd, "value"), ...(s(fd, "label") ? { label: s(fd, "label") } : {}), updatedAt: new Date() })
      .where(and(eq(schema.facts.id, n(fd, "id")), eq(schema.facts.clientId, id)));
    return "Fakt geändert.";
  });
}

/** Liest Fakten von der Kundenwebsite (läuft im Hintergrund). */
export async function scanFacts(fd: FormData) {
  const id = n(fd, "clientId");
  await run(FACTS(id), async () => {
    const { scanKey } = await import("@/lib/facts/scan");
    const { getSetting, setSetting } = await import("@/lib/settings");
    const cur = await getSetting<{ status: string; at: string }>(scanKey(id));
    if (cur && (cur.status === "queued" || cur.status === "running") && Date.now() - new Date(cur.at).getTime() < 20 * 60_000) return "Die Website wird schon gelesen.";
    await setSetting(scanKey(id), { status: "queued", at: new Date().toISOString(), ai: await geminiConfigured() });
    await enqueue("factscan", { clientId: id }, { attempts: 2 });
    return "Die Website wird gelesen. Das dauert etwa ein bis drei Minuten.";
  });
}

/** Übernimmt einen Vorschlag (optional mit geändertem oder gewähltem Wert) ins Faktenblatt. */
export async function confirmFact(fd: FormData) {
  const id = n(fd, "clientId");
  await run(FACTS(id), async () => {
    const [f] = await db.select().from(schema.facts).where(and(eq(schema.facts.id, n(fd, "id")), eq(schema.facts.clientId, id)));
    if (!f) throw new Error("Fakt nicht gefunden.");
    const label = s(fd, "label") || f.label;
    // "Diesen Wert nehmen" bei einem Widerspruch: gewählter Wert mit seinen Belegen, der bisherige wird zur Abweichung
    const alt = s(fd, "pick") ? f.alternatives.find((a) => a.value === s(fd, "pick")) : undefined;
    const value = alt?.value ?? (s(fd, "value") || f.value);
    const belege = alt
      ? { sources: alt.sources, sourceUrl: alt.sources[0] ?? f.sourceUrl, quote: alt.quote ?? null, alternatives: [{ value: f.value, sources: f.sources, quote: f.quote ?? undefined }, ...f.alternatives.filter((a) => a !== alt)] }
      : { sources: f.sources, sourceUrl: f.sourceUrl, quote: f.quote, alternatives: f.alternatives };
    if (f.replacesId) {
      await db.update(schema.facts).set({ value, label, ...belege, grp: f.grp, updatedAt: new Date() })
        .where(and(eq(schema.facts.id, f.replacesId), eq(schema.facts.clientId, id)));
      await db.delete(schema.facts).where(eq(schema.facts.id, f.id));
    } else {
      await db.update(schema.facts).set({ status: "confirmed", value, label, ...belege, updatedAt: new Date() }).where(eq(schema.facts.id, f.id));
    }
    return `„${label}“ übernommen.`;
  });
}

export async function rejectFact(fd: FormData) {
  const id = n(fd, "clientId");
  await run(FACTS(id), async () => {
    await db.update(schema.facts).set({ status: "rejected", updatedAt: new Date() }).where(and(eq(schema.facts.id, n(fd, "id")), eq(schema.facts.clientId, id)));
  });
}

/** Übernimmt alle Vorschläge ohne Widerspruch und ohne Änderung an bestätigten Fakten. */
export async function confirmAllFacts(fd: FormData) {
  const id = n(fd, "clientId");
  await run(FACTS(id), async () => {
    const list = await db.select().from(schema.facts).where(and(eq(schema.facts.clientId, id), eq(schema.facts.status, "suggested")));
    const ok = list.filter((f) => !f.replacesId && !f.alternatives.length && (!s(fd, "group") || f.grp === s(fd, "group")));
    if (ok.length) await db.update(schema.facts).set({ status: "confirmed", updatedAt: new Date() }).where(inArray(schema.facts.id, ok.map((f) => f.id)));
    const left = list.length - ok.length;
    return `${ok.length} ${ok.length === 1 ? "Fakt" : "Fakten"} übernommen.${left && !s(fd, "group") ? ` ${left} mit Widerspruch oder Änderung bitte einzeln prüfen.` : ""}`;
  });
}

export async function dismissGap(fd: FormData) {
  const id = n(fd, "clientId");
  await run(FACTS(id), async () => {
    const { dismissedKey } = await import("@/lib/facts/scan");
    const { getSetting, setSetting } = await import("@/lib/settings");
    const cur = (await getSetting<string[]>(dismissedKey(id))) ?? [];
    await setSetting(dismissedKey(id), [...new Set([...cur, s(fd, "key")])]);
  });
}

export async function restoreGaps(fd: FormData) {
  const id = n(fd, "clientId");
  await run(FACTS(id), async () => {
    const { dismissedKey } = await import("@/lib/facts/scan");
    const { setSetting } = await import("@/lib/settings");
    await setSetting(dismissedKey(id), []);
  });
}

export async function addCompetitor(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/einstellungen`, async () => {
    if (!s(fd, "name")) throw new Error("Name ausfüllen.");
    await db.insert(schema.competitors).values({ clientId: id, name: s(fd, "name"), domain: cleanDomain(s(fd, "domain")) || null });
  });
}

export async function deleteCompetitor(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/einstellungen`, async () => { await db.delete(schema.competitors).where(and(eq(schema.competitors.id, n(fd, "id")), eq(schema.competitors.clientId, id))); });
}

export async function addPrompts(fd: FormData) {
  const id = n(fd, "clientId");
  const lines = s(fd, "prompts").split("\n").map((l) => l.trim()).filter(Boolean);
  await run(`/k/${id}/einstellungen`, async () => {
    if (!lines.length) throw new Error("Mindestens einen Prompt eingeben (eine Zeile pro Prompt).");
    await db.insert(schema.prompts).values(lines.map((text) => ({ clientId: id, text, language: s(fd, "language") || "de", core: fd.get("core") === "on" })));
    return `${lines.length} ${lines.length === 1 ? "Prompt" : "Prompts"} hinzugefügt.`;
  });
}

export async function updatePrompt(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/einstellungen`, async () => {
    const pid = n(fd, "id");
    const op = s(fd, "op");
    const where = and(eq(schema.prompts.id, pid), eq(schema.prompts.clientId, id));
    const [p] = await db.select().from(schema.prompts).where(where);
    if (!p) throw new Error("Prompt nicht gefunden.");
    if (op === "delete") await db.delete(schema.prompts).where(where);
    if (op === "active") await db.update(schema.prompts).set({ active: !p.active }).where(where);
    if (op === "core") await db.update(schema.prompts).set({ core: !p.core }).where(where);
  });
}

/** Schlägt mit Gemini typische Fragen vor, die potenzielle Kunden KI-Assistenten stellen. */
export async function suggestPrompts(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/einstellungen`, async () => {
    if (!(await geminiConfigured())) throw new Error("Dafür wird der Gemini-Schlüssel gebraucht (Integrationen).");
    const [c] = await db.select().from(schema.clients).where(eq(schema.clients.id, id));
    const facts = await db.select().from(schema.facts).where(and(eq(schema.facts.clientId, id), eq(schema.facts.status, "confirmed")));
    const existing = await db.select().from(schema.prompts).where(eq(schema.prompts.clientId, id));
    const out = await draftJson<{ prompts: string[] }>(
      `Ein Unternehmen will messen, ob KI-Assistenten (ChatGPT, Gemini, Copilot …) es empfehlen.
Unternehmen: ${c.name}, Website ${c.domain}, Markt ${c.market}, Sprache ${c.language}.
Fakten: ${facts.map((f) => `${f.label}: ${f.value}`).join("; ") || "keine"}
Schreibe 12 realistische Fragen, die potenzielle Kunden einem KI-Assistenten stellen, OHNE den Firmennamen zu nennen (z. B. "Bestes Wellnesshotel in Salzburg für Familien"). Mischung aus Empfehlung, Vergleich, Preis, Ort, konkreten Bedürfnissen. Sprache: ${c.language}.
Nicht wiederholen: ${existing.map((p) => p.text).join(" | ") || "–"}`,
      { type: Type.OBJECT, properties: { prompts: { type: Type.ARRAY, items: { type: Type.STRING } } }, required: ["prompts"] },
    );
    const list = out.prompts.map((p) => p.trim()).filter(Boolean).slice(0, 15);
    if (list.length) await db.insert(schema.prompts).values(list.map((text) => ({ clientId: id, text, language: c.language, active: false })));
    return `${list.length} Vorschläge hinzugefügt (inaktiv). Passende aktivieren.`;
  });
}

/* ---------- Audit und KI-Abfragen ---------- */

export async function startCrawl(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/suche?tab=audit`, async () => {
    const running = await db.$count(schema.crawls, and(eq(schema.crawls.clientId, id), inArray(schema.crawls.status, ["queued", "running"])));
    if (running) throw new Error("Es läuft bereits ein Audit.");
    const [cr] = await db.insert(schema.crawls).values({ clientId: id }).returning();
    await enqueue("crawl", { clientId: id, crawlId: cr.id });
    return "Audit gestartet. Das dauert je nach Größe der Website einige Minuten.";
  });
}

export async function runPromptsNow(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/ki`, async () => {
    const ps = await db.select().from(schema.prompts).where(and(eq(schema.prompts.clientId, id), eq(schema.prompts.active, true)));
    let jobs = 0;
    for (const p of ps) for (const e of await autoEnginesFor(p)) { await enqueue("ask", { promptId: p.id, engine: e }); jobs++; }
    if (!jobs) throw new Error(ps.length ? "Keine automatische Engine eingerichtet (Gemini-Schlüssel unter Integrationen)." : "Noch keine aktiven Prompts.");
    return `${jobs} Abfragen eingereiht. Gemini ist auf 8 pro Minute gedrosselt, die Ergebnisse erscheinen nach und nach.`;
  });
}

export async function saveManual(fd: FormData) {
  const id = n(fd, "clientId");
  const next = s(fd, "next") || `/k/${id}/ki/abfrage`;
  await run(next, async () => {
    const text = s(fd, "text");
    if (text.length < 20) throw new Error("Bitte die vollständige Antwort einfügen.");
    const aid = await saveManualAnswer(n(fd, "promptId"), s(fd, "engine") as EngineId, text);
    await enqueue("analyze", { answerId: aid });
    return "Antwort gespeichert. Die Auswertung läuft.";
  });
}

export async function reanalyze(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/ki?tab=antworten`, async () => {
    await enqueue("analyze", { answerId: n(fd, "answerId") });
    return "Auswertung neu gestartet.";
  });
}

/* ---------- Fixes ---------- */

async function fixAction(fd: FormData, fn: (id: number) => Promise<string | void>) {
  const cid = n(fd, "clientId"), fid = n(fd, "fixId");
  await run(`/k/${cid}/fixes?fix=${fid}`, async () => {
    const [f] = await db.select({ c: schema.fixes.clientId }).from(schema.fixes).where(eq(schema.fixes.id, fid));
    if (f?.c !== cid) throw new Error("Fix gehört nicht zu diesem Kunden.");
    return fn(fid);
  });
}

const actor = async () => (await requireUser()).name;

export async function fixStage(fd: FormData) {
  await fixAction(fd, async (id) => { await F.applyToStaging(id, await actor()); return "Auf Staging gespielt. Vorschau prüfen, dann freigeben."; });
}
export async function fixApprove(fd: FormData) {
  await fixAction(fd, async (id) => (await F.approve(id, await actor())) === "client" ? "Zur Kundenfreigabe geschickt. Der Kunde sieht den Fix in seinem Freigabe-Link." : `Live. Die Nachmessung läuft in ${F.VERIFY_DAYS} Tagen.`);
}
export async function fixRollback(fd: FormData) {
  await fixAction(fd, async (id) => { await F.rollback(id, await actor()); return "Zurückgenommen. Der vorherige Zustand ist wieder live."; });
}
export async function fixDiscard(fd: FormData) {
  await fixAction(fd, async (id) => { await F.discard(id, await actor()); return "Verworfen."; });
}
export async function fixManual(fd: FormData) {
  await fixAction(fd, async (id) => { await F.markManual(id, await actor()); return "Als Entwickler-Aufgabe markiert."; });
}
export async function fixRemeasure(fd: FormData) {
  await fixAction(fd, async (id) => { await F.remeasure(id, await actor()); return `Neue Nachmessung in ${F.VERIFY_DAYS} Tagen geplant.`; });
}
export async function fixNeedsClient(fd: FormData) {
  await fixAction(fd, async (id) => { await F.setNeedsClient(id, fd.get("needs") === "on"); });
}

/** Bearbeiteter Inhalt aus dem Formular, je Fix-Typ. */
export async function fixEdit(fd: FormData) {
  await fixAction(fd, async (id) => {
    const [f] = await db.select().from(schema.fixes).where(eq(schema.fixes.id, id));
    const p = { ...(f.payload as Record<string, unknown>) };
    switch (f.type) {
      case "robots": case "llms_txt": p.body = s(fd, "body"); break;
      case "jsonld": try { p.schema = JSON.parse(s(fd, "body")); } catch { throw new Error("Das JSON-LD ist kein gültiges JSON."); } break;
      case "meta": p.items = (p.items as { path: string }[]).map((it, i) => ({ ...it, description: s(fd, `d${i}`), title: s(fd, `t${i}`) || undefined })); break;
      case "redirect": p.items = s(fd, "body").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const [from, to] = l.split(/\s*(?:->|→)\s*/); if (!from || !to) throw new Error(`Zeile „${l}“: Format „/alt -> /neu“.`); return { from, to, code: 301 }; }); break;
      case "alt_text": p.items = (p.items as { src: string }[]).map((it, i) => ({ ...it, alt: s(fd, `a${i}`) })).filter((it) => it.alt); break;
      case "faq": case "draft": {
        const items: { q: string; a: string }[] = [];
        for (let i = 0; i < 20; i++) if (s(fd, `q${i}`) && s(fd, `a${i}`) && fd.get(`use${i}`) === "on") items.push({ q: s(fd, `q${i}`), a: s(fd, `a${i}`) });
        if (s(fd, "qnew") && s(fd, "anew")) items.push({ q: s(fd, "qnew"), a: s(fd, "anew") });
        if (f.type === "faq") { p.items = items; p.path = s(fd, "path") || p.path; p.heading = s(fd, "heading") || p.heading; }
        else { p.title = s(fd, "title"); p.content = s(fd, "content"); }
        break;
      }
    }
    if (f.type === "meta") {
      const keep: unknown[] = [];
      (p.items as unknown[]).forEach((it, i) => { if (fd.get(`use${i}`) === "on") keep.push(it); });
      p.items = keep;
    }
    await F.updatePayload(id, p, await actor());
    return "Änderungen gespeichert.";
  });
}

export async function fixCreateDraft(fd: FormData) {
  await fixAction(fd, async (id) => {
    const [f] = await db.select().from(schema.fixes).where(eq(schema.fixes.id, id));
    const site = await siteFor(f.clientId);
    if (!site?.secret) throw new Error("Kein WordPress-Plugin verbunden.");
    const p = f.payload as { title: string; content: string };
    const r = await createDraft(site, { title: p.title, content: p.content });
    await db.update(schema.fixes).set({ status: "live", liveAt: new Date(), verifyResult: `WordPress-Entwurf #${r.post_id}: ${r.edit_url}` }).where(eq(schema.fixes.id, id));
    await F.logEvent(id, "draft_created", await actor(), r.edit_url);
    return "Als WordPress-Entwurf angelegt. Bitte in WordPress prüfen und veröffentlichen.";
  });
}

/* ---------- WordPress-Verbindung ---------- */

export async function wpPairingCode(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/fixes?tab=verbindung`, async () => {
    const code = pairingCode();
    const expires = new Date(Date.now() + 30 * 60_000);
    const existing = await siteFor(id);
    if (existing) await db.update(schema.wpSites).set({ pairingCode: code, pairingExpires: expires }).where(eq(schema.wpSites.id, existing.id));
    else await db.insert(schema.wpSites).values({ clientId: id, pairingCode: code, pairingExpires: expires, permissions: defaultPermissions() });
    return "Kopplungscode erzeugt. 30 Minuten gültig.";
  });
}

export async function wpDisconnect(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/fixes?tab=verbindung`, async () => {
    await db.update(schema.wpSites).set({ secret: null, siteUrl: null, connectedAt: null, previewToken: null }).where(eq(schema.wpSites.clientId, id));
    return "Verbindung getrennt. Bereits live geschaltete Fixes bleiben aktiv, bis das Plugin deaktiviert wird.";
  });
}

export async function wpPermissions(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/fixes?tab=verbindung`, async () => {
    const perms = Object.fromEntries(Object.keys(defaultPermissions()).map((k) => [k, fd.get(`perm_${k}`) === "on"]));
    await db.update(schema.wpSites).set({ permissions: perms }).where(eq(schema.wpSites.clientId, id));
    return "Berechtigungen gespeichert.";
  });
}

export async function wpCheck(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/fixes?tab=verbindung`, async () => {
    const site = await siteFor(id);
    if (!site?.secret) throw new Error("Nicht verbunden.");
    const st = await pluginStatus(site);
    await db.update(schema.wpSites).set({ pluginVersion: st.plugin_version, wpVersion: st.wp_version, seoPlugin: st.seo_plugin }).where(eq(schema.wpSites.id, site.id));
    return `Verbindung steht. Plugin ${st.plugin_version}, WordPress ${st.wp_version}${st.robots_physical ? ". Achtung: physische robots.txt auf dem Server, robots-Fixes greifen dort nicht." : "."}`;
  });
}

/* ---------- Google ---------- */

export async function gscSyncNow(fd: FormData) {
  const id = n(fd, "clientId") || undefined;
  await run(id ? `/k/${id}/suche?tab=rankings` : "/integrationen", async () => {
    await enqueue("gsc", { clientId: id, days: 90 });
    return "Search-Console-Abgleich gestartet (letzte 90 Tage).";
  });
}

export async function setGscProperty(fd: FormData) {
  const id = n(fd, "clientId");
  await run(`/k/${id}/suche?tab=begriffe`, async () => {
    const prop = s(fd, "gsc");
    if (!prop) throw new Error("Bitte eine Property auswählen.");
    await db.update(schema.clients).set({ gscProperty: prop }).where(eq(schema.clients.id, id));
    await enqueue("gsc", { clientId: id, days: 90 });
    return `Property ${prop} gespeichert. Abgleich der letzten 90 Tage läuft, das dauert meist unter einer Minute.`;
  });
}

/* ---------- Öffentlich: Kundenfreigabe ---------- */

export async function clientDecide(fd: FormData) {
  const t = s(fd, "token");
  const [c] = await db.select().from(schema.clients).where(eq(schema.clients.approvalToken, t));
  if (!c) redirect("/");
  const fid = n(fd, "fixId");
  const [f] = await db.select().from(schema.fixes).where(eq(schema.fixes.id, fid));
  const path = `/freigabe/${t}`;
  if (f?.clientId !== c.id) back(path, "Diese Änderung gibt es nicht.", true);
  const decision = s(fd, "decision") === "approved" ? "approved" : "rejected";
  try {
    await F.clientDecision(fid, decision, s(fd, "comment") || null, c.contactName ? `${c.contactName} (Kunde)` : "Kunde");
  } catch (e) {
    back(path, (e as Error).message, true);
  }
  revalidatePath(path);
  back(path, decision === "approved" ? "Danke! Die Änderung ist freigegeben und geht jetzt live." : "Danke, wir melden uns mit einer überarbeiteten Version.");
}

/* ---------- Agentur-Angaben für Berichte ---------- */

export async function saveBrand(fd: FormData) {
  await run("/integrationen", async () => {
    const { getSetting, setSetting } = await import("@/lib/settings");
    const cur = (await getSetting<{ name?: string; website?: string; logo?: string }>("brand")) ?? {};
    const next = { ...cur, name: s(fd, "name").slice(0, 120), website: s(fd, "website").slice(0, 120) };
    const file = fd.get("logo");
    if (fd.get("resetLogo")) delete next.logo;
    else if (fd.get("noLogo")) next.logo = "";
    else if (file instanceof File && file.size > 0) {
      const types = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
      if (!types.includes(file.type)) throw new Error("Logo bitte als SVG, PNG, JPG oder WebP.");
      if (file.size > 400_000) throw new Error("Logo ist größer als 400 KB.");
      let buf = Buffer.from(await file.arrayBuffer());
      if (file.type === "image/svg+xml" && /<script|\son\w+\s*=|javascript:/i.test(buf.toString("utf8"))) throw new Error("Das SVG enthält Skripte und wird nicht übernommen.");
      next.logo = `data:${file.type};base64,${buf.toString("base64")}`;
      buf = Buffer.alloc(0);
    }
    await setSetting("brand", next);
    return "Agentur-Angaben gespeichert.";
  });
}
