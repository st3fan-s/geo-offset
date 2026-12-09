import Link from "next/link";
import type { ReactNode } from "react";
import { eq, desc, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { Shell } from "@/components/shell";
import { Head, Panel, Tabs, Empty, Bar, Delta, fmtNum, fmtDate } from "@/components/ui";
import { Icon } from "@/components/icon";
import { LineChart } from "@/components/chart";
import { AutoRefresh, Submit, PdfButton } from "@/components/client";
import { loadClient } from "../data";
import { gscQueries, gscTotals, gscWeekly } from "@/lib/metrics";
import { AI_BOTS } from "@/lib/robots";
import { startCrawl, gscSyncNow, setGscProperty } from "../../../actions";
import { googleConfigured, listProperties, matchProperty, gscStatusKey, type GscStatus } from "@/lib/gsc";
import { getSetting } from "@/lib/settings";

const SEV = { error: ["red", "Fehler"], warning: ["yel", "Warnung"], ai: ["cyan", "Für KI"], notice: ["", "Hinweis"] } as const;

export default async function SearchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; q?: string; sort?: string }> }) {
  const c = await loadClient(params);
  const sp = await searchParams;
  const hasGsc = (await db.$count(schema.gscRows, eq(schema.gscRows.clientId, c.id))) > 0;
  const tab = sp.tab ?? (hasGsc ? "begriffe" : "audit");
  const base = `/k/${c.id}/suche`;
  const crawls = await db.select().from(schema.crawls).where(eq(schema.crawls.clientId, c.id)).orderBy(desc(schema.crawls.id)).limit(3);
  const running = crawls.find((x) => x.status === "queued" || x.status === "running");
  const done = crawls.find((x) => x.status === "done");
  const issueCount = done ? await db.$count(schema.issues, eq(schema.issues.crawlId, done.id)) : 0;
  const [now, prev] = await Promise.all([gscTotals(c.id, 30, 2), gscTotals(c.id, 58, 30)]);

  return (
    <Shell clientId={c.id} crumb="Suche">
      <Head
        title={hasGsc ? `${fmtNum(now.clicks, 0)} Klicks aus der Google-Suche in den letzten 4 Wochen` : "Suche: Website-Audit und Rankings"}
        text={hasGsc ? `Daten aus der Google Search Console (${c.gscProperty}), Ø Position ${now.position ? fmtNum(now.position) : "–"}.` : "Rankings kommen aus der Google Search Console, sobald Google verbunden ist und eine Property zur Domain passt."}
      >
        <form action={startCrawl}><input type="hidden" name="clientId" value={c.id} /><Submit className="btn pri" pendingText="Startet…"><Icon n="refresh" />Neuer Audit</Submit></form>
      </Head>
      <Tabs base={base} current={tab} items={[["begriffe", "Suchbegriffe"], ["rankings", "Verlauf"], ["audit", "Website-Audit", issueCount], ["wettbewerber", "Wettbewerber"]]} />
      <div className="tabBody">
        {tab === "begriffe" && await Queries()}
        {tab === "rankings" && await Trend()}
        {tab === "audit" && await Audit()}
        {tab === "wettbewerber" && <Panel><Empty>Wettbewerber-Rankings kommen in Phase 2 (Stichproben über das SerpApi-Kontingent). Wer in KI-Antworten statt euch genannt wird, steht schon unter <Link href={`/k/${c.id}/ki`}>KI-Sichtbarkeit</Link>.</Empty></Panel>}
      </div>
    </Shell>
  );

  async function NotConnected() {
    const connected = googleConfigured() && !!(await getSetting("google"));
    if (!connected) return <Panel><Empty>Google Search Console ist noch nicht verbunden. <Link href="/integrationen">Integrationen öffnen</Link></Empty></Panel>;
    const status = await getSetting<GscStatus>(gscStatusKey(c.id));
    const account = (await getSetting<{ email?: string }>("google"))?.email;
    let props: string[] = [], listError: string | null = null;
    try { props = await listProperties(); } catch (e) { listError = (e as Error).message; }
    const match = c.gscProperty ?? matchProperty(props, c.domain);
    const host = c.domain.replace(/^www\./, "");
    const near = props.filter((p) => p.toLowerCase().includes(host.split(".")[0]));
    let reason: ReactNode;
    if (listError) reason = <>Google meldet einen Fehler beim Laden der Properties: <b>{listError}</b></>;
    else if (status?.error) reason = <>Letzter Abgleich ({fmtDate(new Date(status.at))}) für <b>{status.property}</b> ist fehlgeschlagen: <b>{status.error}</b></>;
    else if (!match) reason = <>Im verbundenen Google-Konto{account ? <> (<b>{account}</b>)</> : null} gibt es keine Property für <b>{c.domain}</b>. Das Konto sieht {props.length} Properties.</>;
    else if (status && status.property === match && status.rows === 0) reason = <>Property <b>{match}</b> ist zugeordnet, Google liefert für die letzten 90 Tage aber keine Daten (Stand {fmtDate(new Date(status.at))}). Bei einer neu angelegten Property kommen die ersten Daten nach 2–3 Tagen.</>;
    else reason = <>Property <b>{match}</b> passt. Die Daten sind noch nicht geladen. Starte den Abgleich, nach etwa einer Minute neu laden.</>;
    return (
      <Panel><Empty>
        <p>{reason}</p>
        <form action={gscSyncNow} style={{ marginTop: 12 }}><input type="hidden" name="clientId" value={c.id} /><button className="btn" type="submit"><Icon n="refresh" />Jetzt abgleichen</button></form>
        {!match && !listError && <>
          <p className="note">So behebst du das: Der Inhaber der Search Console von {c.domain} fügt {account ?? "dein Google-Konto"} unter Einstellungen → Nutzer und Berechtigungen hinzu (Berechtigung „Eingeschränkt“ reicht). Gibt es noch gar keine Property, lege sie als Domain-Property <code>sc-domain:{host}</code> an. Danach hier „Jetzt abgleichen“.</p>
          {props.length > 0 && <form action={setGscProperty} style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
            <input type="hidden" name="clientId" value={c.id} />
            <select className="in" name="gsc" defaultValue={near[0] ?? ""} aria-label="Property wählen" style={{ maxWidth: 360 }}>
              <option value="">Property manuell zuordnen…</option>
              {props.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <button className="btn" type="submit">Zuordnen und abgleichen</button>
          </form>}
        </>}
      </Empty></Panel>
    );
  }

  async function Queries() {
    if (!hasGsc) return NotConnected();
    let rows = await gscQueries(c.id, 500);
    const q = (sp.q ?? "").toLowerCase();
    if (q) rows = rows.filter((r) => r.query.includes(q) || r.page.includes(q));
    const sort = sp.sort ?? "clicks";
    rows.sort((a, b) => sort === "position" ? a.position - b.position : sort === "change" ? ((b.prevPosition ?? b.position) - b.position) - ((a.prevPosition ?? a.position) - a.position) : sort === "impressions" ? b.impressions - a.impressions : b.clicks - a.clicks);
    const H: [string, string, boolean][] = [["Suchbegriff", "", false], ["Klicks", "clicks", true], ["Impressionen", "impressions", true], ["Position", "position", true], ["Veränderung", "change", true], ["Seite", "", false]];
    return (
      <>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between" }}>
          <form className="field"><Icon n="search" /><input name="q" defaultValue={sp.q} placeholder="Suchbegriff oder Seite filtern" aria-label="Filtern" /><input type="hidden" name="tab" value="begriffe" /></form>
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
            <a className="btn ghost" href={`${base}/bericht?vorschau=1`} target="_blank" rel="noreferrer">Vorschau</a>
            <a className="btn ghost" href={`/monitor/${c.monitorToken}#suchbegriffe`} target="_blank" rel="noreferrer"><Icon n="eye" />Kundenansicht</a>
            <PdfButton href={`${base}/bericht`} className="btn pri">PDF-Bericht</PdfButton>
          </span>
        </div>
        <Panel flush>
          <div className="tw"><table><thead><tr>{H.map(([l, k, num]) => <th key={l} className={num ? "n" : ""} aria-sort={k && sort === k ? "descending" : undefined}>{k ? <Link href={`${base}?tab=begriffe&sort=${k}${sp.q ? `&q=${encodeURIComponent(sp.q)}` : ""}`} scroll={false}>{l}{sort === k ? " ↓" : ""}</Link> : l}</th>)}</tr></thead><tbody>
            {rows.slice(0, 200).map((r) => {
              const ch = r.prevPosition === null ? null : Math.round((r.prevPosition - r.position) * 10) / 10;
              return (
                <tr key={r.query}>
                  <td className="kw">{r.query}</td><td className="n">{fmtNum(r.clicks, 0)}</td><td className="n">{fmtNum(r.impressions, 0)}</td><td className="n"><b>{fmtNum(r.position)}</b></td>
                  <td className="n">{ch === null ? <span className="chip mag">Neu</span> : Math.abs(ch) < 0.5 ? <span className="flat">–</span> : <span className={ch > 0 ? "up" : "dn"}>{ch > 0 ? "▲" : "▼"} {fmtNum(Math.abs(ch))}</span>}</td>
                  <td><a href={r.page} target="_blank" rel="noreferrer">{r.page.replace(/^https?:\/\/[^/]+/, "") || "/"}</a></td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={6}><Empty>Kein Suchbegriff passt zu „{sp.q}“.</Empty></td></tr>}
          </tbody></table></div>
        </Panel>
        <p className="note">Letzte 28 Tage (Search Console hat 2 Tage Verzug). Veränderung vergleicht die Position mit den 28 Tagen davor; ▲ heißt weiter oben. Der PDF-Bericht enthält die Top 50 nach Klicks, eine Aufteilung nach Seiten und eine kurze Einschätzung. Dieselbe Übersicht samt PDF-Download sieht der Kunde über seinen Monitoring-Link.</p>
      </>
    );
  }

  async function Trend() {
    if (!hasGsc) return NotConnected();
    const w = await gscWeekly(c.id);
    return (
      <div className="grid g2">
        <Panel title="Klicks pro Woche"><LineChart labels={w.labels} series={[{ name: "Klicks", color: "var(--mag)", values: w.clicks }]} /></Panel>
        <Panel title="Ø Position" sub="Niedriger ist besser"><LineChart labels={w.labels} series={[{ name: "Position", color: "var(--ink)", values: w.position }]} /><p className="note">Klicks 4 Wochen: {fmtNum(now.clicks, 0)} <Delta d={prev.clicks ? Math.round(((now.clicks - prev.clicks) / prev.clicks) * 100) : null} unit=" %" /></p></Panel>
      </div>
    );
  }

  async function Audit() {
    if (!done) return (
      <Panel>{running && <AutoRefresh />}<Empty>{running ? <>Der erste Audit läuft{running.pagesCrawled ? `: ${running.pagesCrawled} Seiten geprüft` : ""}. Die Seite aktualisiert sich selbst.</> : "Noch kein Audit. „Neuer Audit“ startet ihn."}{crawls[0]?.status === "failed" && <p className="note">Letzter Versuch fehlgeschlagen: {crawls[0].error}</p>}</Empty></Panel>
    );
    const issues = await db.select().from(schema.issues).where(eq(schema.issues.crawlId, done.id));
    const order = { error: 0, ai: 1, warning: 2, notice: 3 };
    issues.sort((a, b) => order[a.severity as keyof typeof order] - order[b.severity as keyof typeof order]);
    const fixIds = issues.map((i) => i.fixId).filter((x): x is number => !!x);
    const fixes = fixIds.length ? await db.select({ id: schema.fixes.id, status: schema.fixes.status }).from(schema.fixes).where(inArray(schema.fixes.id, fixIds)) : [];
    const prevDone = crawls.filter((x) => x.status === "done")[1];
    const counts = { error: 0, warning: 0, ai: 0, notice: 0 };
    for (const i of issues) counts[i.severity as keyof typeof counts]++;
    return (
      <div className="grid g2">
        {running && <AutoRefresh every={8000} />}
        <Panel flush title="Befunde" sub={`${done.pagesCrawled} Seiten geprüft am ${fmtDate(done.finishedAt, true)}${running ? " · neuer Audit läuft" : ""}`}>
          {issues.length ? (
            <ul className="feed" style={{ padding: "6px 18px 12px" }}>
              {issues.map((i) => {
                const [tone, label] = SEV[i.severity as keyof typeof SEV];
                const fx = fixes.find((f) => f.id === i.fixId);
                return (
                  <li key={i.id}>
                    <span className="ic" style={{ background: tone ? `var(--${tone}bg)` : "var(--paper2)", color: tone === "yel" ? "var(--yelink)" : tone ? `var(--${tone})` : "var(--ink3)" }}><Icon n={i.severity === "ai" ? "eye" : "alert"} /></span>
                    <div>
                      <p><b>{i.title}</b></p><small>{i.detail}</small>
                      {i.urls.length > 0 && <details><summary className="note" style={{ cursor: "pointer" }}>{i.urls.length} {i.urls.length === 1 ? "URL" : "URLs"}</summary><ul className="note" style={{ margin: "4px 0 0", paddingLeft: 18 }}>{i.urls.slice(0, 30).map((u) => <li key={u} style={{ display: "list-item", border: 0, padding: 0 }}><a href={u} target="_blank" rel="noreferrer">{u.replace(/^https?:\/\/[^/]+/, "") || "/"}</a></li>)}</ul></details>}
                    </div>
                    <span style={{ display: "flex", gap: 6, alignItems: "center" }}><span className={`chip ${tone === "cyan" ? "ai" : tone}`}>{label}</span>{fx && <Link className="btn sm" href={`/k/${c.id}/fixes?fix=${fx.id}`}>{fx.status === "proposed" ? "Fix" : "Zum Fix"}</Link>}</span>
                  </li>
                );
              })}
            </ul>
          ) : <Empty>Keine Befunde. Sauber.</Empty>}
        </Panel>
        <div className="grid" style={{ alignContent: "start" }}>
          <Panel title="Website-Gesundheit">
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}><span style={{ fontSize: 44, fontWeight: 750, letterSpacing: "-.03em" }}>{done.health}</span><span className="note">von 100</span>{prevDone?.health != null && <Delta d={done.health! - prevDone.health} vs="ggü. letztem Audit" />}</div>
            <div className="gauge" style={{ margin: "12px 0 8px" }}><i style={{ width: `${done.health}%`, background: "var(--grn)" }} /><i style={{ flex: 1, background: "var(--line2)" }} /></div>
            <p className="note">{counts.error} Fehler, {counts.ai} KI-Befunde, {counts.warning} Warnungen, {counts.notice} Hinweise.</p>
          </Panel>
          <Panel title="KI-Crawler-Zugriff" sub="laut robots.txt">
            <div className="rows">
              {AI_BOTS.map((b) => {
                const v = done.botAccess?.[b.agent] ?? "allowed";
                return <div key={b.agent} style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 14 }}><span>{b.agent} <span className="note">{b.owner}</span></span><span className={`chip ${v === "blocked" ? "red" : v === "partial" ? "yel" : "grn"}`}>{v === "blocked" ? "Gesperrt" : v === "partial" ? "Teilweise" : "Erlaubt"}</span></div>;
              })}
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 14 }}><span>llms.txt</span><span className={`chip ${done.llmsTxt ? "grn" : "yel"}`}>{done.llmsTxt ? "Vorhanden" : "Nicht gefunden"}</span></div>
            </div>
          </Panel>
          <Panel title="Seiten nach Status">
            <PageStats crawlId={done.id} />
          </Panel>
        </div>
      </div>
    );
  }
}

async function PageStats({ crawlId }: { crawlId: number }) {
  const ps = await db.select({ status: schema.pages.status, noindex: schema.pages.noindex }).from(schema.pages).where(eq(schema.pages.crawlId, crawlId));
  const b: [string, number, string][] = [
    ["200 OK", ps.filter((p) => p.status === 200 && !p.noindex).length, "var(--grn)"],
    ["noindex", ps.filter((p) => p.noindex).length, "var(--ink3)"],
    ["Weiterleitung", ps.filter((p) => p.status && p.status >= 300 && p.status < 400).length, "var(--cyan)"],
    ["4xx", ps.filter((p) => p.status && p.status >= 400 && p.status < 500).length, "var(--yel)"],
    ["5xx / Fehler", ps.filter((p) => !p.status || p.status >= 500).length, "var(--red)"],
  ];
  return <div className="rows">{b.map(([l, n, col]) => <div className="row" key={l}><span className="lbl">{l}</span><Bar pct={(n / (ps.length || 1)) * 100} color={col} /><span className="v">{n}</span></div>)}</div>;
}

