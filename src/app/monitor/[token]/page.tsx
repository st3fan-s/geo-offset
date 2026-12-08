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

export const metadata = { title: "Monitoring · GEO Offset", robots: { index: false } };

export default async function Monitor({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [c] = await db.select().from(schema.clients).where(eq(schema.clients.monitorToken, token));
  if (!c || c.archived) notFound();
  const [answers, now, prev, crawl] = await Promise.all([answersFor(c.id, 120), gscTotals(c.id, 30, 2), gscTotals(c.id, 58, 30), latestCrawl(c.id)]);
  const latest = latestPerPromptEngine(answers);
  const sov = shareOfVoice(latest);
  const sovPrev = shareOfVoice(latestPerPromptEngine(answers.filter((a) => a.askedAt.getTime() < Date.now() - 28 * 864e5)));
  const wk = weeklyByEngine(answers);
  const live = await db.select().from(schema.fixes).where(and(eq(schema.fixes.clientId, c.id), inArray(schema.fixes.status, ["live", "verifying", "verified", "reopened"]))).orderBy(desc(schema.fixes.liveAt)).limit(20);
  const wrong = new Set(latest.flatMap((a) => (a.analysis?.claims ?? []).filter((x) => x.verdict === "wrong").map((x) => x.factLabel ?? x.claim)));
  return (
    <div className="public" style={{ maxWidth: 1200 }}>
      <div className="pubhead"><span className="brand"><Logo />GEO Offset</span><span>Monitoring für {c.name} · Stand {fmtDate(new Date(), true)}</span></div>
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
      <Panel flush title="Umgesetzte Verbesserungen" sub="Jede Änderung wird nach 7 Tagen nachgemessen">
        {live.length ? <div className="tw"><table><thead><tr><th>Seit</th><th>Verbesserung</th><th>Ergebnis</th></tr></thead><tbody>{live.map((f) => <tr key={f.id}><td style={{ whiteSpace: "nowrap" }}>{fmtDate(f.liveAt)}</td><td className="kw">{f.title}</td><td className={f.status === "verified" ? "up" : ""}>{f.verifyResult ?? `Nachmessung am ${fmtDate(f.verifyAt)}`}</td></tr>)}</tbody></table></div> : <Empty>Noch keine Änderung live.</Empty>}
      </Panel>
    </div>
  );
}
