import { and, eq, gte, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { gscQueries, gscTotals } from "@/lib/metrics";
import { getSetting } from "@/lib/settings";
import { DEFAULT_BRAND } from "@/lib/brand/default";

/** Agentur-Angaben für Berichte (Integrationen → Agentur für Berichte). */
export type Brand = { name?: string; website?: string; logo?: string };
export async function getBrand(): Promise<Brand> {
  const b = (await getSetting<Brand>("brand")) ?? {};
  return { name: b.name ?? DEFAULT_BRAND.name, website: b.website, logo: b.logo === "" ? undefined : b.logo ?? DEFAULT_BRAND.logo };
}
export const safeImg = (src?: string) => (src && /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(src) ? src : null);

const day = (offset: number) => new Date(Date.now() - offset * 864e5).toISOString().slice(0, 10);
const nf = (n: number, d = 1) => n.toLocaleString("de-AT", { maximumFractionDigits: d });
const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null);
const dLong = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString("de-AT", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Vienna" });

/** Seiten mit Klicks, Impressionen, Ø Position und den stärksten Suchbegriffen (letzte 28 Tage). */
export async function gscPages(clientId: number, limit = 15) {
  const g = schema.gscRows;
  const rows = await db.select({
    page: g.page,
    clicks: sql<number>`sum(${g.clicks})::int`,
    impressions: sql<number>`sum(${g.impressions})::int`,
    position: sql<number>`sum(${g.position} * ${g.impressions}) / nullif(sum(${g.impressions}),0)`,
    queries: sql<number>`count(distinct ${g.query})::int`,
    top: sql<string[]>`(array_agg(${g.query} order by ${g.clicks} desc, ${g.impressions} desc))[1:40]`,
  }).from(g).where(and(eq(g.clientId, clientId), gte(g.day, day(30)), lt(g.day, day(0)))).groupBy(g.page);
  return rows
    .map((r) => ({ ...r, position: Number(r.position), top: [...new Set(r.top)].slice(0, 3), path: r.page.replace(/^https?:\/\/[^/]+/, "") || "/" }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, limit);
}

async function dataRange(clientId: number) {
  const g = schema.gscRows;
  const [r] = await db.select({ from: sql<string | null>`min(${g.day})::text`, to: sql<string | null>`max(${g.day})::text` })
    .from(g).where(and(eq(g.clientId, clientId), gte(g.day, day(30)), lt(g.day, day(0))));
  return r;
}

export async function keywordReport(clientId: number) {
  const [raw, pages, now, prev, range] = await Promise.all([gscQueries(clientId, 1000), gscPages(clientId), gscTotals(clientId, 30, 0), gscTotals(clientId, 58, 30), dataRange(clientId)]);
  const queries = raw.map((r) => ({ ...r, change: r.prevPosition === null ? null : Math.round((r.prevPosition - r.position) * 10) / 10, path: r.page.replace(/^https?:\/\/[^/]+/, "") || "/" }));
  const change = (r: (typeof queries)[number]) => r.change;
  const top3 = queries.filter((r) => r.position <= 3.5).length;
  const top10 = queries.filter((r) => r.position <= 10.5).length;
  const near = queries.filter((r) => r.position > 10.5 && r.position <= 20 && r.impressions >= 5).sort((a, b) => b.impressions - a.impressions).slice(0, 6);
  const winners = queries.filter((r) => (change(r) ?? 0) >= 1 && r.impressions >= 5).sort((a, b) => change(b)! - change(a)!).slice(0, 5);
  const fresh = queries.filter((r) => r.prevPosition === null && r.impressions >= 5).sort((a, b) => b.impressions - a.impressions).slice(0, 5);

  const summary: string[] = [];
  const dc = pct(now.clicks, prev.clicks);
  if (now.rows) {
    summary.push(`In den letzten 4 Wochen wurde die Website über ${nf(queries.length, 0)} verschiedene Suchbegriffe ${nf(now.impressions, 0)}-mal in der Google-Suche angezeigt und ${nf(now.clicks, 0)}-mal angeklickt${dc === null ? "." : `, das sind ${dc >= 0 ? `${dc} % mehr` : `${-dc} % weniger`} Klicks als in den 4 Wochen davor.`}`);
    summary.push(`${nf(top10, 0)} Suchbegriffe stehen auf der ersten Ergebnisseite (Position 1–10), ${nf(top3, 0)} davon unter den ersten drei.`);
    if (now.position && prev.position) {
      const dp = Math.round((prev.position - now.position) * 10) / 10;
      if (Math.abs(dp) >= 0.3) summary.push(`Die durchschnittliche Position hat sich von ${nf(prev.position)} auf ${nf(now.position)} ${dp > 0 ? "verbessert" : "verschlechtert"}.`);
    }
    if (near.length) summary.push(`Die größte Chance: ${near.length === 6 ? "mindestens 6" : nf(near.length, 0)} Suchbegriffe stehen knapp hinter der ersten Seite (Position 11–20), etwa „${near[0].query}“. Hier lohnt es sich, die passende Seite gezielt auszubauen.`);
  }
  return {
    from: range?.from ?? null, to: range?.to ?? null,
    period: range?.from && range.to ? `${dLong(range.from)} bis ${dLong(range.to)}` : "letzte 4 Wochen",
    totals: { now, prev, clicksDelta: dc, impressionsDelta: pct(now.impressions, prev.impressions) },
    count: queries.length, top3, top10,
    queries,
    pages, near, winners, fresh, summary,
  };
}
export type KeywordReport = Awaited<ReturnType<typeof keywordReport>>;

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function changeCell(ch: number | null) {
  if (ch === null) return `<span class="new">Neu</span>`;
  if (Math.abs(ch) < 0.5) return `<span class="flat">–</span>`;
  return ch > 0 ? `<span class="up">▲ ${nf(ch)}</span>` : `<span class="dn">▼ ${nf(-ch)}</span>`;
}
function delta(d: number | null, unit = " %", digits = 0) {
  if (d === null) return `<span class="flat">kein Vergleich</span>`;
  return `<span class="${d >= 0 ? "up" : "dn"}">${d >= 0 ? "▲" : "▼"} ${nf(Math.abs(d), digits)}${unit}</span> <span class="flat">ggü. 4 Wochen davor</span>`;
}

/** Druckfertiges HTML für den PDF-Bericht (A4, Chromium rendert es im Worker). */
export function keywordReportHtml(r: KeywordReport, client: { name: string; domain: string }, brand: Brand, opts: { maxQueries?: number } = {}) {
  const logo = safeImg(brand.logo);
  const agency = brand.name?.trim() || "GEO Offset";
  const qs = r.queries.slice(0, opts.maxQueries ?? 50);
  const posDelta = r.totals.now.position && r.totals.prev.position ? Math.round((r.totals.prev.position - r.totals.now.position) * 10) / 10 : null;
  const pagesMax = Math.max(1, ...r.pages.map((p) => p.clicks));
  const list = (items: KeywordReport["near"], extra: (x: KeywordReport["near"][number]) => string) =>
    items.length ? `<ul class="hl">${items.map((x) => `<li><b>${esc(x.query)}</b><span>${extra(x)}</span></li>`).join("")}</ul>` : `<p class="muted">Keine in diesem Zeitraum.</p>`;

  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Suchbegriffe ${esc(client.name)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
@page{size:A4;margin:16mm 15mm 18mm}
*{box-sizing:border-box}
:root{--ink:#15171A;--ink2:#474C52;--ink3:#6A7076;--line:#E2E4E1;--paper2:#F5F5F2;--mag:#C0185A;--cyan:#00739F;--grn:#1F7A4D;--red:#B42318;--rail:#0B3440}
body{margin:0;font-family:"Schibsted Grotesk","DejaVu Sans",system-ui,sans-serif;color:var(--ink);font-size:10pt;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
header{display:flex;flex-direction:row-reverse;justify-content:space-between;align-items:center;padding-bottom:10px;border-bottom:2px solid var(--rail)}
header .ag{display:flex;align-items:center;gap:10px;font-weight:700;font-size:11pt}
header .ag img{max-height:34px;max-width:170px;object-fit:contain}
header .doc{text-align:left;color:var(--ink3);font-size:8.5pt;line-height:1.35}
header .doc b{display:block;color:var(--mag);font-size:9pt;letter-spacing:.08em;text-transform:uppercase}
h1{font-size:20pt;line-height:1.15;letter-spacing:-.02em;margin:18px 0 4px;font-weight:750}
.sub{color:var(--ink2);margin:0 0 16px}
h2{font-size:11.5pt;margin:22px 0 8px;font-weight:700;display:flex;align-items:baseline;gap:8px}
h2 small{font-weight:400;color:var(--ink3);font-size:8.5pt}
.figs{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid var(--line);border-radius:6px;overflow:hidden}
.fig{padding:10px 12px;border-left:1px solid var(--line)}
.fig:first-child{border-left:0}
.fig .l{font-size:8pt;color:var(--ink3);display:block}
.fig .v{font-size:19pt;font-weight:750;letter-spacing:-.02em;display:block;margin:2px 0}
.fig .d{font-size:7.5pt}
.sum{margin-top:14px;padding:12px 14px;background:var(--paper2);border-left:3px solid var(--mag);border-radius:0 6px 6px 0}
.sum b{font-size:8pt;letter-spacing:.08em;text-transform:uppercase;color:var(--mag)}
.sum p{margin:5px 0 0}
table{width:100%;border-collapse:collapse;font-size:8.8pt}
thead{display:table-header-group}
tr{break-inside:avoid}
th{text-align:left;font-weight:600;color:var(--ink3);font-size:7.8pt;border-bottom:1px solid var(--ink);padding:5px 6px}
td{padding:4.5px 6px;border-bottom:1px solid var(--line);vertical-align:top}
.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
td.kw{font-weight:600}
td.pg{color:var(--ink3);font-size:8pt;overflow-wrap:anywhere}
td.tq{color:var(--ink3);font-size:8pt}
.up{color:var(--grn);font-weight:600}.dn{color:var(--red);font-weight:600}.flat{color:var(--ink3)}
.new{color:var(--mag);font-weight:600;font-size:8pt}
.bar{display:inline-block;height:6px;background:var(--cyan);border-radius:3px;vertical-align:middle;margin-right:6px}
.cols{display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px;break-inside:avoid}
.cols h3{font-size:9.5pt;margin:0 0 6px}
.cols p.k{margin:0 0 6px;color:var(--ink3);font-size:8pt}
.hl{list-style:none;margin:0;padding:0}
.hl li{display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid var(--line);font-size:8.6pt}
.hl li span{color:var(--ink3);white-space:nowrap}
.muted{color:var(--ink3);font-size:8.5pt}
h2{break-after:avoid}
.foot{margin-top:18px;color:var(--ink3);font-size:7.8pt}
</style></head><body>
<header><div class="ag">${logo ? `<img src="${logo}" alt="">` : ""}${logo ? "" : `<span>${esc(agency)}</span>`}</div><div class="doc"><b>Suchbegriff-Bericht</b>${esc(client.domain)}<br>${esc(r.period)}</div></header>
<h1>${esc(client.name)}: So wird Ihre Website in Google gefunden</h1>
<p class="sub">Die Suchbegriffe, über die Menschen Ihre Website in der Google-Suche sehen und anklicken. Quelle: Google Search Console, ${esc(r.period)}.</p>
<section class="figs">
<div class="fig"><span class="l">Klicks aus Google</span><span class="v">${nf(r.totals.now.clicks, 0)}</span><span class="d">${delta(r.totals.clicksDelta)}</span></div>
<div class="fig"><span class="l">Impressionen</span><span class="v">${nf(r.totals.now.impressions, 0)}</span><span class="d">${delta(r.totals.impressionsDelta)}</span></div>
<div class="fig"><span class="l">Ø Position</span><span class="v">${r.totals.now.position ? nf(r.totals.now.position) : "–"}</span><span class="d">${posDelta === null ? `<span class="flat">kleiner ist besser</span>` : delta(posDelta, " Plätze", 1)}</span></div>
<div class="fig"><span class="l">Suchbegriffe auf Seite 1</span><span class="v">${nf(r.top10, 0)}</span><span class="d"><span class="flat">von ${nf(r.count, 0)} · ${nf(r.top3, 0)} in den Top 3</span></span></div>
</section>
${r.summary.length ? `<div class="sum"><b>Einschätzung</b>${r.summary.map((s) => `<p>${esc(s)}</p>`).join("")}</div>` : ""}
<h2>Top-Suchbegriffe <small>nach Klicks, ${qs.length} von ${nf(r.count, 0)}</small></h2>
<table><thead><tr><th>#</th><th>Suchbegriff</th><th class="n">Klicks</th><th class="n">Impr.</th><th class="n">CTR</th><th class="n">Position</th><th class="n">Veränd.</th><th>Seite</th></tr></thead><tbody>
${qs.map((q, i) => `<tr><td class="flat">${i + 1}</td><td class="kw">${esc(q.query)}</td><td class="n">${nf(q.clicks, 0)}</td><td class="n">${nf(q.impressions, 0)}</td><td class="n">${q.impressions ? nf((q.clicks / q.impressions) * 100) : "0"} %</td><td class="n"><b>${nf(q.position)}</b></td><td class="n">${changeCell(q.change)}</td><td class="pg">${esc(q.path)}</td></tr>`).join("")}
</tbody></table>
<h2>Nach Seiten <small>welche Seiten die Besucher aus Google bekommen</small></h2>
<table><thead><tr><th>Seite</th><th class="n">Klicks</th><th class="n">Impr.</th><th class="n">Ø Pos.</th><th class="n">Begriffe</th><th>Stärkste Suchbegriffe</th></tr></thead><tbody>
${r.pages.map((p) => `<tr><td class="kw" style="overflow-wrap:anywhere"><span class="bar" style="width:${Math.max(2, Math.round((p.clicks / pagesMax) * 40))}px"></span>${esc(p.path)}</td><td class="n">${nf(p.clicks, 0)}</td><td class="n">${nf(p.impressions, 0)}</td><td class="n">${nf(p.position)}</td><td class="n">${nf(p.queries, 0)}</td><td class="tq">${p.top.map(esc).join(" · ")}</td></tr>`).join("")}
</tbody></table>
<h2>Bewegung und Chancen</h2>
<div class="cols">
<div><h3>Aufsteiger</h3><p class="k">Position verbessert ggü. 4 Wochen davor</p>${list(r.winners, (x) => `▲ ${nf(x.change ?? 0)} → ${nf(x.position)}`)}</div>
<div><h3>Neu gefunden</h3><p class="k">erstmals in diesem Zeitraum</p>${list(r.fresh, (x) => `Pos. ${nf(x.position)}`)}</div>
<div><h3>Fast auf Seite 1</h3><p class="k">Position 11–20, viele Impressionen</p>${list(r.near, (x) => `Pos. ${nf(x.position)} · ${nf(x.impressions, 0)} Impr.`)}</div>
</div>
<p class="foot">Klicks: wie oft jemand in Google auf Ihre Seite geklickt hat. Impressionen: wie oft Ihre Seite in den Ergebnissen angezeigt wurde. CTR: Anteil der Klicks an den Impressionen. Position: durchschnittlicher Rang in den Suchergebnissen (1 = ganz oben). Google meldet sehr seltene Suchanfragen aus Datenschutzgründen nicht einzeln, deshalb ergibt die Summe der Suchbegriffe nicht ganz die Gesamtzahl. Erstellt am ${esc(new Date().toLocaleDateString("de-AT", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Vienna" }))}${brand.name ? ` von ${esc(brand.name)}` : ""}${brand.website ? ` · ${esc(brand.website)}` : ""}.</p>
</body></html>`;
}

export const reportFilename = (domain: string, to: string | null) => `Suchbegriffe-${domain.replace(/[^a-z0-9.-]/gi, "")}-${(to ?? new Date().toISOString()).slice(0, 7)}.pdf`;
