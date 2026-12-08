import { and, eq, gte, lt, sql, desc } from "drizzle-orm";
import { db, schema } from "@/db";

const day = (offset: number) => new Date(Date.now() - offset * 864e5).toISOString().slice(0, 10);

/** Klicks, Impressionen, Ø Position für einen Zeitraum (Tage vor heute). */
export async function gscTotals(clientId: number, fromDaysAgo: number, toDaysAgo: number) {
  const g = schema.gscRows;
  const [r] = await db.select({
    clicks: sql<number>`coalesce(sum(${g.clicks}),0)::int`,
    impressions: sql<number>`coalesce(sum(${g.impressions}),0)::int`,
    position: sql<number | null>`sum(${g.position} * ${g.impressions}) / nullif(sum(${g.impressions}),0)`,
    rows: sql<number>`count(*)::int`,
  }).from(g).where(and(eq(g.clientId, clientId), gte(g.day, day(fromDaysAgo)), lt(g.day, day(toDaysAgo))));
  return { ...r, position: r.position === null ? null : Number(r.position) };
}

/** Wöchentliche Klicks (12 Wochen). */
export async function gscWeekly(clientId: number, weeks = 12) {
  const g = schema.gscRows;
  const rows = await db.select({ day: g.day, clicks: sql<number>`sum(${g.clicks})::int`, impressions: sql<number>`sum(${g.impressions})::int`, pos: sql<number>`sum(${g.position} * ${g.impressions}) / nullif(sum(${g.impressions}),0)` })
    .from(g).where(and(eq(g.clientId, clientId), gte(g.day, day(weeks * 7 + 2)))).groupBy(g.day);
  const start = Date.now() - (weeks * 7 + 2) * 864e5;
  const clicks: (number | null)[] = Array(weeks).fill(null);
  const posNum = Array(weeks).fill(0), posDen = Array(weeks).fill(0);
  for (const r of rows) {
    const w = Math.min(weeks - 1, Math.floor((new Date(r.day).getTime() - start) / (7 * 864e5)));
    if (w < 0) continue;
    clicks[w] = (clicks[w] ?? 0) + r.clicks;
    if (r.pos !== null) { posNum[w] += Number(r.pos) * r.impressions; posDen[w] += r.impressions; }
  }
  const position = posNum.map((v, i) => (posDen[i] ? Math.round((v / posDen[i]) * 10) / 10 : null));
  const labels = Array.from({ length: weeks }, (_, i) => new Date(start + i * 7 * 864e5).toLocaleDateString("de-AT", { day: "numeric", month: "short" }));
  return { labels, clicks, position };
}

/** Suchbegriffe der letzten 28 Tage mit Veränderung der Position ggü. den 28 Tagen davor. */
export async function gscQueries(clientId: number, limit = 200) {
  const g = schema.gscRows;
  const agg = (from: number, to: number) => db.select({
    query: g.query,
    clicks: sql<number>`sum(${g.clicks})::int`,
    impressions: sql<number>`sum(${g.impressions})::int`,
    position: sql<number>`sum(${g.position} * ${g.impressions}) / nullif(sum(${g.impressions}),0)`,
    page: sql<string>`(array_agg(${g.page} order by ${g.clicks} desc))[1]`,
  }).from(g).where(and(eq(g.clientId, clientId), gte(g.day, day(from)), lt(g.day, day(to)))).groupBy(g.query);
  const now = await agg(30, 0);
  const prev = new Map((await agg(58, 30)).map((r) => [r.query, Number(r.position)]));
  return now.map((r) => ({ ...r, position: Number(r.position), prevPosition: prev.get(r.query) ?? null }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, limit);
}

export async function recentEvents(clientId: number, limit = 8) {
  return db.select({ at: schema.fixEvents.at, action: schema.fixEvents.action, actor: schema.fixEvents.actor, note: schema.fixEvents.note, title: schema.fixes.title, fixId: schema.fixes.id })
    .from(schema.fixEvents).innerJoin(schema.fixes, eq(schema.fixes.id, schema.fixEvents.fixId))
    .where(eq(schema.fixes.clientId, clientId)).orderBy(desc(schema.fixEvents.at)).limit(limit);
}
