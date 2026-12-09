import { eq } from "drizzle-orm";
import * as cheerio from "cheerio";
import { db, schema } from "@/db";
import { logEvent } from "./fixes";
import { askAuto, analyze, autoEnginesFor } from "./visibility";
import type { EngineId } from "./engines";

type Fix = typeof schema.fixes.$inferSelect;

async function fetchText(u: string, init?: RequestInit) {
  const r = await fetch(u, { headers: { "user-agent": "GEO-Offset-Check/1.0", "cache-control": "no-cache" }, signal: AbortSignal.timeout(15000), ...init });
  return { status: r.status, text: await r.text(), location: r.headers.get("location") };
}

/** Prüft direkt nach dem Livegang, ob der Fix auf der echten Website ankommt (Caches!). */
export async function techCheck(f: Fix, origin: string): Promise<{ ok: boolean; note: string }> {
  const p = f.payload as Record<string, unknown>;
  const bust = `?geo_offset_check=${Date.now()}`;
  switch (f.type) {
    case "robots":
    case "llms_txt": {
      const file = f.type === "robots" ? "/robots.txt" : "/llms.txt";
      const r = await fetchText(origin + file + bust);
      const want = String(p.body).trim().split("\n").filter(Boolean).slice(-2).join("\n");
      return r.status === 200 && r.text.includes(want.split("\n").pop()!) ? { ok: true, note: `${file} ist live.` } : { ok: false, note: `${file} zeigt noch den alten Stand (Cache oder physische Datei auf dem Server?).` };
    }
    case "jsonld": {
      const r = await fetchText(origin + (f.targets[0] === "*" ? "/" : f.targets[0]) + bust);
      return r.text.includes(`geo-offset-fix-${f.id}`) ? { ok: true, note: "Schema ist im Quelltext." } : { ok: false, note: "Schema nicht im Quelltext gefunden (Seiten-Cache leeren?)." };
    }
    case "faq": {
      const r = await fetchText(origin + String(p.path ?? "/") + bust);
      return r.text.includes(`geo-offset-faq-${f.id}`) ? { ok: true, note: "FAQ-Block ist sichtbar." } : { ok: false, note: "FAQ-Block nicht gefunden (Seiten-Cache leeren?)." };
    }
    case "meta": {
      const items = (p.items as { path: string; description?: string; title?: string }[]) ?? [];
      const it = items[0];
      if (!it) return { ok: true, note: "Keine Einträge." };
      const $ = cheerio.load((await fetchText(origin + it.path + bust)).text);
      const d = $('meta[name="description"]').attr("content") ?? "";
      return it.description && d.trim() === it.description.trim() ? { ok: true, note: "Meta-Beschreibung ist live." } : { ok: false, note: `Auf ${it.path} steht noch eine andere Beschreibung.` };
    }
    case "redirect": {
      const it = ((p.items as { from: string; to: string }[]) ?? [])[0];
      if (!it) return { ok: true, note: "Keine Einträge." };
      const r = await fetchText(origin + it.from, { redirect: "manual" });
      return r.status >= 300 && r.status < 400 && (r.location ?? "").includes(it.to) ? { ok: true, note: "Weiterleitungen greifen." } : { ok: false, note: `${it.from} leitet noch nicht weiter (HTTP ${r.status}).` };
    }
    default:
      return { ok: true, note: "Keine technische Prüfung für diesen Typ." };
  }
}

/** Nachmessung nach 7 Tagen: betroffene Prompts erneut stellen und Ergebnis bewerten. */
export async function verifyFix(fixId: number) {
  const [f] = await db.select().from(schema.fixes).where(eq(schema.fixes.id, fixId));
  if (!f || f.status !== "live") return;
  await db.update(schema.fixes).set({ status: "verifying" }).where(eq(schema.fixes.id, fixId));
  const prompts = f.promptIds.length
    ? (await db.select().from(schema.prompts).where(eq(schema.prompts.clientId, f.clientId))).filter((p) => f.promptIds.includes(p.id))
    : [];
  const newAnswers: number[] = [];
  for (const p of prompts) {
    for (const e of (await autoEnginesFor(p)) as EngineId[]) {
      try {
        const id = await askAuto(p.id, e);
        if (id) { await analyze(id); newAnswers.push(id); }
      } catch (err) { console.error("Nachmessung", err); }
    }
  }
  let result: string, status: "verified" | "reopened" = "verified";
  if (f.wrongClaim && newAnswers.length) {
    const rows = await Promise.all(newAnswers.map(async (id) => (await db.select().from(schema.answers).where(eq(schema.answers.id, id)))[0]));
    const still = rows.filter((a) => a?.analysis?.claims.some((c) => c.verdict === "wrong" && (a.text.includes(f.wrongClaim!) || c.claim === f.wrongClaim)));
    if (still.length) { status = "reopened"; result = `${still.length} von ${rows.length} neuen Antworten enthalten die falsche Angabe noch. Engines brauchen oft länger; der Fix bleibt live.`; }
    else result = `Die falsche Angabe kommt in ${rows.length} neuen Antworten nicht mehr vor.`;
  } else if (newAnswers.length) {
    const rows = await Promise.all(newAnswers.map(async (id) => (await db.select().from(schema.answers).where(eq(schema.answers.id, id)))[0]));
    const m = rows.filter((a) => a?.mentioned).length;
    result = `Nachmessung: in ${m} von ${rows.length} Antworten erwähnt.`;
  } else {
    result = "Technische Prüfung bestanden. Für die manuellen Engines bitte die betroffenen Prompts unter KI-Sichtbarkeit › Manuelle Abfrage neu stellen.";
  }
  await db.update(schema.fixes).set({ status, verifyResult: result, updatedAt: new Date() }).where(eq(schema.fixes.id, fixId));
  await logEvent(fixId, status, "GEO Offset", result);
}
