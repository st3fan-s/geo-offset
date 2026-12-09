import { and, eq, gte, desc, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { analyzeAnswer, askGemini, draftJson, geminiConfigured, Type } from "./gemini";
import { askAiMode, askAiOverview, serpapiConfigured } from "./serpapi";
import { engineName, type EngineId } from "./engines";
import { proposeFix } from "./fixes";

type Client = typeof schema.clients.$inferSelect;

/** Fragt einen Prompt automatisch bei einer Engine ab und speichert die Antwort. */
export async function askAuto(promptId: number, engine: EngineId) {
  const [p] = await db.select().from(schema.prompts).where(eq(schema.prompts.id, promptId));
  if (!p) return null;
  const [c] = await db.select().from(schema.clients).where(eq(schema.clients.id, p.clientId));
  let res: { text: string; citedUrls: string[] } | null;
  if (engine === "gemini") res = await askGemini(p.text);
  else if (engine === "ai_mode") res = await askAiMode(p.text, c.market, p.language);
  else if (engine === "ai_overviews") res = await askAiOverview(p.text, c.market, p.language);
  else throw new Error(`${engineName(engine)} wird manuell abgefragt.`);
  // Keine AI Overview angezeigt: als leere Antwort speichern (zählt als "nicht erwähnt")
  const [a] = await db.insert(schema.answers).values({
    promptId, clientId: p.clientId, engine, via: "auto",
    text: res?.text ?? "", citedUrls: res?.citedUrls ?? [], mentioned: res ? null : false,
  }).returning({ id: schema.answers.id });
  return res ? a.id : null;
}

/** Speichert eine von Stefan eingefügte Antwort. */
export async function saveManualAnswer(promptId: number, engine: EngineId, text: string) {
  const [p] = await db.select().from(schema.prompts).where(eq(schema.prompts.id, promptId));
  if (!p) throw new Error("Prompt nicht gefunden.");
  const urls = [...new Set([...text.matchAll(/https?:\/\/[^\s)\]>"']+/g)].map((m) => m[0].replace(/[.,;:]+$/, "")))];
  const [a] = await db.insert(schema.answers).values({ promptId, clientId: p.clientId, engine, via: "manual", text, citedUrls: urls }).returning({ id: schema.answers.id });
  return a.id;
}

/** Analysiert eine gespeicherte Antwort und legt bei falschen Fakten Fix-Vorschläge an. */
export async function analyze(answerId: number) {
  const [a] = await db.select().from(schema.answers).where(eq(schema.answers.id, answerId));
  if (!a || !a.text) return;
  const [p] = await db.select().from(schema.prompts).where(eq(schema.prompts.id, a.promptId));
  const [c] = await db.select().from(schema.clients).where(eq(schema.clients.id, a.clientId));
  const facts = await db.select().from(schema.facts).where(and(eq(schema.facts.clientId, c.id), eq(schema.facts.status, "confirmed")));
  const comps = await db.select().from(schema.competitors).where(eq(schema.competitors.clientId, c.id));
  try {
    const r = await analyzeAnswer({
      brand: c.name, domain: c.domain, competitors: comps.map((x) => x.name), facts, prompt: p.text, answer: a.text,
    });
    const domainHit = [...a.citedUrls, ...r.citedUrls].some((u) => u.includes(c.domain.replace(/^www\./, "")));
    const mentioned = r.mentioned || domainHit;
    await db.update(schema.answers).set({
      analysis: r, analysisError: null, mentioned, rank: mentioned ? (r.rank ?? r.brandsInOrder.length + 1) : null, sentiment: r.sentiment,
      citedUrls: [...new Set([...a.citedUrls, ...r.citedUrls])],
    }).where(eq(schema.answers.id, answerId));
    for (const claim of r.claims.filter((x) => x.verdict === "wrong")) await proposeFactFix(c, claim, a.engine);
  } catch (e) {
    await db.update(schema.answers).set({ analysisError: (e as Error).message }).where(eq(schema.answers.id, answerId));
    throw e;
  }
}

async function proposeFactFix(c: Client, claim: { claim: string; factLabel: string | null; expected?: string }, engine: string) {
  const label = claim.factLabel ?? claim.claim.slice(0, 60);
  const [fact] = claim.factLabel
    ? await db.select().from(schema.facts).where(and(eq(schema.facts.clientId, c.id), eq(schema.facts.status, "confirmed"), eq(schema.facts.label, claim.factLabel)))
    : [];
  const expected = fact?.value ?? claim.expected;
  if (!expected) return;

  // Alle Antworten der letzten 30 Tage mit derselben falschen Aussage sammeln (Belege).
  const since = new Date(Date.now() - 30 * 864e5);
  const recent = await db.select().from(schema.answers).where(and(eq(schema.answers.clientId, c.id), gte(schema.answers.askedAt, since)));
  const hits = recent.filter((r) => r.analysis?.claims.some((x) => x.verdict === "wrong" && (x.factLabel ?? x.claim.slice(0, 60)) === label));
  const byEngine = new Map<string, number>();
  for (const h of hits) byEngine.set(h.engine, (byEngine.get(h.engine) ?? 0) + 1);
  if (!byEngine.size) byEngine.set(engine, 1);
  const engines = [...byEngine.keys()].map(engineName);
  const targetPath = fact?.sourceUrl ? new URL(fact.sourceUrl, `https://${c.domain}`).pathname : "/";

  let qa = { question: `${label}?`, answer: expected };
  if (await geminiConfigured()) {
    try {
      qa = await draftJson<{ question: string; answer: string }>(
        `Formuliere eine kurze FAQ-Frage, wie Gäste/Kunden sie stellen würden, und eine klare Antwort in 1–2 Sätzen für die Website von ${c.name} (Sprache: ${c.language}).
Thema: ${label}. Richtige Angabe laut Unternehmen: ${expected}. Die Antwort muss genau diese Angabe enthalten und darf nichts erfinden.`,
        { type: Type.OBJECT, properties: { question: { type: Type.STRING }, answer: { type: Type.STRING } }, required: ["question", "answer"] },
      );
    } catch { /* Vorlage verwenden */ }
  }

  await proposeFix({
    clientId: c.id, type: "faq", category: "Fakten in KI-Antworten", source: "ai", dedupeKey: `fact:${label.toLowerCase()}`,
    title: `Falsche Angabe korrigieren: ${label}`,
    why: `${engines.join(" und ")} ${engines.length > 1 ? "sagen" : "sagt"}: „${claim.claim}“. Laut Faktenblatt stimmt: ${expected}. Eine klare Frage-Antwort auf der Seite mit FAQ-Schema gibt den Engines eine zitierbare Quelle für die richtige Angabe.`,
    evidence: [
      ...[...byEngine.entries()].map(([e, n]) => ({ tone: "red" as const, text: `${engineName(e)}, ${n} ${n === 1 ? "Antwort" : "Antworten"}: „${claim.claim}“` })),
      { tone: "grn" as const, text: `Faktenblatt: ${label} = ${expected}` },
    ],
    payload: { path: targetPath, heading: "Häufige Fragen", items: [{ q: qa.question, a: qa.answer }] },
    targets: [targetPath], impact: "high", helps: engines.join(", "),
    promptIds: [...new Set(hits.map((h) => h.promptId))], wrongClaim: claim.claim,
  });
}

/** Automatische Engines, die für einen Prompt laufen (SerpApi nur bei Kern-Prompts, wegen Kontingent). */
export async function autoEnginesFor(p: { core: boolean }): Promise<EngineId[]> {
  const e: EngineId[] = [];
  if (await geminiConfigured()) e.push("gemini");
  if (serpapiConfigured() && p.core) e.push("ai_overviews", "ai_mode");
  return e;
}

/* ---------- Kennzahlen ---------- */

export type Answer = typeof schema.answers.$inferSelect;

export async function answersFor(clientId: number, days = 90) {
  return db.select().from(schema.answers)
    .where(and(eq(schema.answers.clientId, clientId), gte(schema.answers.askedAt, new Date(Date.now() - days * 864e5))))
    .orderBy(desc(schema.answers.askedAt));
}

/** Pro Prompt und Engine nur die jüngste Antwort. */
export function latestPerPromptEngine(answers: Answer[]) {
  const m = new Map<string, Answer>();
  for (const a of answers) {
    const k = `${a.promptId}:${a.engine}`;
    if (!m.has(k)) m.set(k, a);
  }
  return [...m.values()];
}

export function shareOfVoice(answers: Answer[]) {
  const done = answers.filter((a) => a.mentioned !== null);
  if (!done.length) return null;
  return Math.round((done.filter((a) => a.mentioned).length / done.length) * 100);
}

/** Wöchentliche Erwähnungsrate je Engine (letzte n Wochen). */
export function weeklyByEngine(answers: Answer[], weeks = 12) {
  const now = Date.now();
  const start = now - weeks * 7 * 864e5;
  const buckets = new Map<string, { m: number; n: number }[]>();
  for (const a of answers) {
    const t = a.askedAt.getTime();
    if (t < start || a.mentioned === null) continue;
    const w = Math.min(weeks - 1, Math.floor((t - start) / (7 * 864e5)));
    if (!buckets.has(a.engine)) buckets.set(a.engine, Array.from({ length: weeks }, () => ({ m: 0, n: 0 })));
    const b = buckets.get(a.engine)![w];
    b.n++; if (a.mentioned) b.m++;
  }
  const labels = Array.from({ length: weeks }, (_, i) => new Date(start + i * 7 * 864e5).toLocaleDateString("de-AT", { day: "numeric", month: "short" }));
  const series = [...buckets.entries()].map(([engine, b]) => {
    let last: number | null = null;
    return { engine, values: b.map((x) => (x.n ? (last = Math.round((x.m / x.n) * 100)) : last)) };
  });
  return { labels, series };
}

export function citedDomains(answers: Answer[], ownDomain: string) {
  const own = ownDomain.replace(/^www\./, "");
  const m = new Map<string, { count: number; answers: Set<number> }>();
  for (const a of answers) {
    for (const u of a.citedUrls) {
      let d: string;
      try { d = new URL(u.startsWith("http") ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { continue; }
      if (d.includes("vertexaisearch")) continue;
      if (!m.has(d)) m.set(d, { count: 0, answers: new Set() });
      const e = m.get(d)!;
      e.count++; e.answers.add(a.id);
    }
  }
  const total = [...m.values()].reduce((s, e) => s + e.count, 0) || 1;
  return [...m.entries()].map(([domain, e]) => ({ domain, own: domain === own || domain.endsWith("." + own), share: Math.round((e.count / total) * 100), answers: e.answers.size }))
    .sort((a, b) => b.share - a.share);
}

export function ownCitedPages(answers: Answer[], ownDomain: string) {
  const own = ownDomain.replace(/^www\./, "");
  const m = new Map<string, number>();
  for (const a of answers) for (const u of a.citedUrls) {
    try { const x = new URL(u); if (x.hostname.replace(/^www\./, "") === own) m.set(x.pathname, (m.get(x.pathname) ?? 0) + 1); } catch { /* */ }
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

/** Klassifiziert Domains grob (für "Zitierte Quellen"; Off-site-Modul folgt in Phase 1b). */
export function sourceType(domain: string, own: boolean, competitorDomains: string[]) {
  if (own) return "Eigene Website";
  if (competitorDomains.some((c) => c && domain.includes(c.replace(/^www\./, "")))) return "Wettbewerber";
  if (/tripadvisor|holidaycheck|trustpilot|yelp|google\.com\/maps|kununu|provenexpert|jameda|booking\.com|expedia|hotels\.com/.test(domain)) return "Bewertungsportal";
  if (/wikipedia|wikidata/.test(domain)) return "Wikipedia";
  if (/reddit|quora|gutefrage|forum/.test(domain)) return "Forum";
  if (/herold|gelbeseiten|firmenabc|11880|cylex|yellowpages|wko\.at|firmen/.test(domain)) return "Verzeichnis";
  if (/youtube|instagram|facebook|tiktok|linkedin|pinterest/.test(domain)) return "Social Media";
  if (/news|zeitung|krone|derstandard|kurier|orf\.at|diepresse|falstaff|kleinezeitung|sn\.at|spiegel|zeit\.de|faz/.test(domain)) return "Presse";
  return "Sonstige";
}

export async function promptsFor(clientId: number) {
  return db.select().from(schema.prompts).where(eq(schema.prompts.clientId, clientId)).orderBy(schema.prompts.id);
}

export async function factsFor(clientId: number) {
  return db.select().from(schema.facts).where(and(eq(schema.facts.clientId, clientId), eq(schema.facts.status, "confirmed"))).orderBy(schema.facts.id);
}

export async function answersForPrompts(ids: number[], since: Date) {
  if (!ids.length) return [];
  return db.select().from(schema.answers).where(and(inArray(schema.answers.promptId, ids), gte(schema.answers.askedAt, since)));
}
