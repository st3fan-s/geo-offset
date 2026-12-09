import { notFound } from "next/navigation";
import { and, eq, inArray, desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { Panel, Figs, Delta, Empty, fmtDate, fmtNum } from "@/components/ui";
import { Logo } from "@/components/icon";
import { LineChart } from "@/components/chart";
import { answersFor, latestPerPromptEngine, shareOfVoice, weeklyByEngine } from "@/lib/visibility";
import { gscTotals } from "@/lib/metrics";
import { latestCrawl } from "@/lib/audit";
import { ENGINES } from "@/lib/engines";
import { getBrand, keywordReport, safeImg } from "@/lib/keyword-report";
import { PdfButton } from "@/components/client";

export const metadata = { title: "Monitoring · GEO Offset", robots: { index: false } };

export default async function Monitor({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [c] = await db.select().from(schema.clients).where(eq(schema.clients.monitorToken, token));
  if (!c || c.archived) notFound();
  const [answers, now, prev, crawl, kw, brand] = await Promise.all([answersFor(c.id, 120), gscTotals(c.id, 30, 2), gscTotals(c.id, 58, 30), latestCrawl(c.id), keywordReport(c.id), getBrand()]);
  const logo = safeImg(brand.logo);
  const latest = latestPerPromptEngine(answers);
  const sov = shareOfVoice(latest);
  const sovPrev = shareOfVoice(latestPerPromptEngine(answers.filter((a) => a.askedAt.getTime() < Date.now() - 28 * 864e5)));
  const wk = weeklyByEngine(answers);
  const live = await db.select().from(schema.fixes).where(and(eq(schema.fixes.clientId, c.id), inArray(schema.fixes.status, ["live", "verifying", "verified", "reopened"]))).orderBy(desc(schema.fixes.liveAt)).limit(20);
  const wrong = new Set(latest.flatMap((a) => (a.analysis?.claims ?? []).filter((x) => x.verdict === "wrong").map((x) => x.factLabel ?? x.claim)));
  return (
    <div className="public" style={{ maxWidth: 1200 }}>
      <div className="pubhead" style={{ flexDirection: "row-reverse", justifyContent: "space-between" }}><span className="brand">{logo ? <img src={logo} alt={brand.name ?? "Agentur"} style={{ height: 60, maxWidth: 360, objectFit: "contain" }} /> : <><Logo />{brand.name || "GEO Offset"}</>}</span><span>Monitoring für {c.name} · Stand {fmtDate(new Date(), true)}</span></div>
      <div className="head"><div><h1>{sov !== null ? `KI-Assistenten nennen ${c.name} in ${sov} % der geprüften Fragen` : `Sichtbarkeit von ${c.name}`}</h1><p>Wie oft ChatGPT, Gemini, Copilot, Claude, Perplexity und die KI-Antworten von Google Ihr Unternehmen empfehlen, wie Sie in der Google-Suche gefunden werden und welche Verbesserungen bereits umgesetzt sind.</p></div></div>
      <Figs items={[
        { label: "KI-Share-of-Voice", value: sov ?? "–", unit: sov !== null ? " %" : undefined, delta: <Delta d={sov !== null && sovPrev !== null ? sov - sovPrev : null} unit=" Pkt." vs="ggü. vor 4 Wochen" /> },
        { label: "Klicks aus Google (4 Wochen)", value: now.rows ? fmtNum(now.clicks, 0) : "–", delta: <Delta d={prev.clicks ? Math.round(((now.clicks - prev.clicks) / prev.clicks) * 100) : null} unit=" %" /> },
        { label: "Falsche Angaben in KI-Antworten", value: wrong.size, delta: <span className="d flat">{wrong.size ? "werden korrigiert" : "keine gefunden"}</span> },
        { label: "Website-Gesundheit", value: crawl?.health ?? "–", unit: crawl?.health != null ? "/100" : undefined, delta: <span className="d flat">{crawl?.finishedAt ? `geprüft ${fmtDate(crawl.finishedAt)}` : ""}</span> },
      ]} />
      <Panel title="Erwähnungen je KI-Assistent" sub="Anteil der Antworten, die Sie nennen">
        {wk.series.length ? <LineChart toggle labels={wk.labels} unit="%" series={wk.series.map((s) => { const e = ENGINES.find((x) => x.id === s.engine)!; return { name: e.name, color: e.color, dash: e.dash, values: s.values }; })} /> : <Empty>Die ersten Messungen laufen.</Empty>}
      </Panel>
      {kw.count > 0 && <>
        <span id="suchbegriffe" />
        <Panel flush title="Ihre Suchbegriffe in Google" sub={`${kw.period} · ${fmtNum(kw.count, 0)} Suchbegriffe, ${fmtNum(kw.top10, 0)} davon auf Seite 1`} right={<PdfButton href={`/monitor/${token}/bericht`} className="btn pri">Als PDF herunterladen</PdfButton>}>
          {kw.summary.length > 0 && <div style={{ padding: "4px 18px 14px", display: "grid", gap: 6, maxWidth: 820 }}>{kw.summary.map((x) => <p key={x} style={{ margin: 0 }}>{x}</p>)}</div>}
          <div className="tw"><table><thead><tr><th>Suchbegriff</th><th className="n">Klicks</th><th className="n">Impressionen</th><th className="n">Position</th><th className="n">Veränderung</th><th>Seite</th></tr></thead><tbody>
            {kw.queries.slice(0, 25).map((r) => (
              <tr key={r.query}>
                <td className="kw">{r.query}</td><td className="n">{fmtNum(r.clicks, 0)}</td><td className="n">{fmtNum(r.impressions, 0)}</td><td className="n"><b>{fmtNum(r.position)}</b></td>
                <td className="n">{r.change === null ? <span className="chip mag">Neu</span> : Math.abs(r.change) < 0.5 ? <span className="flat">–</span> : <span className={r.change > 0 ? "up" : "dn"}>{r.change > 0 ? "▲" : "▼"} {fmtNum(Math.abs(r.change))}</span>}</td>
                <td><a href={r.page} target="_blank" rel="noreferrer">{r.path}</a></td>
              </tr>
            ))}
          </tbody></table></div>
        </Panel>
        <Panel flush title="Welche Seiten Besucher aus Google bekommen" sub="nach Klicks">
          <div className="tw"><table><thead><tr><th>Seite</th><th className="n">Klicks</th><th className="n">Impressionen</th><th className="n">Ø Position</th><th>Stärkste Suchbegriffe</th></tr></thead><tbody>
            {kw.pages.slice(0, 10).map((p) => <tr key={p.page}><td className="kw"><a href={p.page} target="_blank" rel="noreferrer">{p.path}</a></td><td className="n">{fmtNum(p.clicks, 0)}</td><td className="n">{fmtNum(p.impressions, 0)}</td><td className="n">{fmtNum(p.position)}</td><td className="note">{p.top.join(" · ")}</td></tr>)}
          </tbody></table></div>
        </Panel>
        <p className="note" style={{ marginTop: -8 }}>Quelle: Google Search Console, letzte 4 Wochen (Google meldet mit 2 Tagen Verzug). Position 1 ist ganz oben; ▲ heißt besser als in den 4 Wochen davor. Das PDF enthält die Top 50 und die Chancen knapp vor Seite 1.</p>
      </>}
      <Panel flush title="Umgesetzte Verbesserungen" sub="Jede Änderung wird nach 7 Tagen nachgemessen">
        {live.length ? <div className="tw"><table><thead><tr><th>Seit</th><th>Verbesserung</th><th>Ergebnis</th></tr></thead><tbody>{live.map((f) => <tr key={f.id}><td style={{ whiteSpace: "nowrap" }}>{fmtDate(f.liveAt)}</td><td className="kw">{f.title}</td><td className={f.status === "verified" ? "up" : ""}>{f.verifyResult ?? `Nachmessung am ${fmtDate(f.verifyAt)}`}</td></tr>)}</tbody></table></div> : <Empty>Noch keine Änderung live.</Empty>}
      </Panel>
    </div>
  );
}
