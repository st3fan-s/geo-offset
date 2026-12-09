import Link from "next/link";
import { Fragment } from "react";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Shell } from "@/components/shell";
import { Head, Figs, Panel, Delta, Tabs, Bar, Empty, fmtNum, fmtDate } from "@/components/ui";
import { Icon } from "@/components/icon";
import { LineChart } from "@/components/chart";
import { loadClient } from "../data";
import { answersFor, latestPerPromptEngine, shareOfVoice, weeklyByEngine, citedDomains, ownCitedPages, sourceType, promptsFor } from "@/lib/visibility";
import { ENGINES, engineName } from "@/lib/engines";
import { runPromptsNow, reanalyze } from "../../../actions";
import { geminiConfigured } from "@/lib/gemini";
import { serpapiConfigured } from "@/lib/serpapi";

export default async function AI({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; a?: string }> }) {
  const c = await loadClient(params);
  const { tab = "erwaehnungen", a: openAnswer } = await searchParams;
  const [answers, prompts, comps] = await Promise.all([answersFor(c.id, 120), promptsFor(c.id), db.select().from(schema.competitors).where(eq(schema.competitors.clientId, c.id))]);
  const latest = latestPerPromptEngine(answers);
  const analysed = latest.filter((a) => a.mentioned !== null);
  const sov = shareOfVoice(latest);
  const sovPrev = shareOfVoice(latestPerPromptEngine(answers.filter((a) => a.askedAt.getTime() < Date.now() - 28 * 864e5)));
  const ranks = analysed.filter((a) => a.rank).map((a) => a.rank!);
  const own = citedDomains(latest, c.domain).find((d) => d.own);
  const sent = analysed.filter((a) => a.mentioned && a.sentiment !== null).map((a) => a.sentiment!);
  const avgSent = sent.length ? Math.round((sent.reduce((x, y) => x + y, 0) / sent.length) * 100) / 100 : null;
  const wrong = latest.flatMap((a) => (a.analysis?.claims ?? []).filter((x) => x.verdict === "wrong").map((x) => ({ ...x, a })));
  const active = prompts.filter((p) => p.active);
  const lastRun = answers[0]?.askedAt;
  const base = `/k/${c.id}/ki`;

  const byEngine = ENGINES.map((e) => {
    const rows = analysed.filter((a) => a.engine === e.id);
    return { e, n: rows.length, rate: rows.length ? Math.round((rows.filter((r) => r.mentioned).length / rows.length) * 100) : null, cit: rows.reduce((s, r) => s + r.citedUrls.filter((u) => u.includes(c.domain.replace(/^www\./, ""))).length, 0) };
  });

  return (
    <Shell clientId={c.id} crumb="KI-Sichtbarkeit">
      <Head
        title={sov !== null ? `${c.name} wird in ${sov} % der KI-Antworten erwähnt` : "Noch keine KI-Antworten ausgewertet"}
        text={`${active.length} aktive Prompts. Automatisch: ${[(await geminiConfigured()) && "Gemini", serpapiConfigured() && "AI Overviews und AI Mode (Kern-Prompts)"].filter(Boolean).join(", ") || "noch keine Engine eingerichtet"}. Manuell: ChatGPT, Claude, Perplexity, Copilot.${lastRun ? ` Letzte Antwort ${fmtDate(lastRun, true)}.` : ""}`}
      >
        <Link className="btn" href={`${base}/abfrage`}><Icon n="pen" />Manuelle Abfrage</Link>
        <form action={runPromptsNow}><input type="hidden" name="clientId" value={c.id} /><button className="btn pri" type="submit"><Icon n="refresh" />Jetzt abfragen</button></form>
      </Head>
      <Figs items={[
        { label: "Share of Voice", value: sov ?? "–", unit: sov !== null ? " %" : undefined, delta: <Delta d={sov !== null && sovPrev !== null ? sov - sovPrev : null} unit=" Pkt." vs="ggü. vor 4 Wochen" /> },
        { label: "Antworten mit Erwähnung", value: analysed.filter((x) => x.mentioned).length, unit: ` von ${analysed.length}`, delta: <span className="d flat">je Prompt und Engine die jüngste</span> },
        { label: "Ø Rang in der Antwort", value: ranks.length ? fmtNum(ranks.reduce((x, y) => x + y, 0) / ranks.length) : "–", delta: <span className="d flat">1 = zuerst genannt</span> },
        { label: "Zitate eurer Website", value: own?.answers ?? 0, delta: <span className="d flat">{own ? `${own.share} % aller Quellen` : "noch nicht zitiert"}</span> },
        { label: "Tonalität", value: avgSent !== null ? fmtNum(avgSent, 2) : "–", unit: avgSent !== null ? " / 1" : undefined, delta: <span className="d flat">−1 negativ bis +1 positiv</span> },
      ]} />
      <Tabs base={base} current={tab} items={[["erwaehnungen", "Erwähnungen"], ["quellen", "Zitierte Quellen"], ["wahrnehmung", "Wie die KI euch beschreibt", wrong.length], ["antworten", "Alle Antworten", answers.length]]} />
      <div className="tabBody">
        {tab === "erwaehnungen" && <Mentions />}
        {tab === "quellen" && <Sources />}
        {tab === "wahrnehmung" && <Perception />}
        {tab === "antworten" && <AllAnswers />}
      </div>
    </Shell>
  );

  function Mentions() {
    const wk = weeklyByEngine(answers);
    const compNames = comps.map((x) => x.name.toLowerCase());
    return (
      <>
        <div className="grid g2">
          <Panel title="Erwähnungsrate je Engine" sub="Anteil der Antworten, die euch nennen, je Woche">
            {wk.series.length ? <LineChart toggle labels={wk.labels} unit="%" series={wk.series.map((s) => { const e = ENGINES.find((x) => x.id === s.engine)!; return { name: e.name, color: e.color, dash: e.dash, values: s.values }; })} /> : <Empty>Noch keine Daten. „Jetzt abfragen“ startet die automatischen Engines.</Empty>}
          </Panel>
          <Panel title="Je Engine" sub="Jüngste Antwort je Prompt" flush>
            <div className="tw"><table><thead><tr><th>Engine</th><th className="n">Erwähnt</th><th className="n">Antworten</th><th className="n">Zitate</th></tr></thead><tbody>
              {byEngine.map(({ e, n, rate, cit }) => (
                <tr key={e.id}><td><span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><span className="dot" style={{ background: e.color }} />{e.name}{e.mode === "manual" && <span className="chip">manuell</span>}</span></td><td className="n"><b>{rate === null ? "–" : `${rate} %`}</b></td><td className="n">{n}</td><td className="n">{cit}</td></tr>
              ))}
            </tbody></table></div>
          </Panel>
        </div>
        <Panel flush title="Prompts" sub="Euer Rang unter den genannten Anbietern. Ein Wettbewerbername heißt: er wird genannt, ihr nicht.">
          {active.length ? (
            <div className="tw" style={{ padding: "0 6px 6px" }}>
              <div className="mx" role="table" style={{ gridTemplateColumns: `minmax(240px,1.6fr) repeat(${ENGINES.length},minmax(72px,1fr))` }}>
                <div className="hd" role="columnheader">Prompt</div>
                {ENGINES.map((e) => <div className="hd" role="columnheader" key={e.id}>{e.name}</div>)}
                {active.map((p) => (
                  <Row key={p.id} p={p} />
                ))}
              </div>
            </div>
          ) : <Empty>Noch keine aktiven Prompts. <Link href={`/k/${c.id}/einstellungen#prompts`}>Prompts anlegen</Link></Empty>}
        </Panel>
      </>
    );
    function Row({ p }: { p: (typeof prompts)[number] }) {
      return (
        <>
          <div role="cell">{p.text}{p.core && <span className="chip ai" style={{ marginLeft: 6 }}>Kern</span>}</div>
          {ENGINES.map((e) => {
            const a = latest.find((x) => x.promptId === p.id && x.engine === e.id);
            let cell = <span className="pill pn" title="Noch nicht abgefragt">·</span>;
            if (a && a.mentioned === null && !a.analysisError) cell = <span className="pill p0" title="Wird ausgewertet">…</span>;
            else if (a?.mentioned) cell = <span className={`pill ${a.rank === 1 ? "p1" : "p2"}`} title={`Rang ${a.rank} bei ${e.name}`}>{a.rank ?? "✓"}</span>;
            else if (a) {
              const comp = a.analysis?.brandsInOrder.find((b) => compNames.some((x) => b.toLowerCase().includes(x)));
              cell = comp ? <span className="pill pc" title={`${comp} statt euch genannt`}>{comp.split(" ")[0]}</span> : <span className="pill p0" title="Nicht erwähnt">–</span>;
            }
            return <div className="c" role="cell" key={e.id}>{a ? <Link href={`${base}?tab=antworten&a=${a.id}#a${a.id}`} style={{ textDecoration: "none" }}>{cell}</Link> : cell}</div>;
          })}
        </>
      );
    }
  }

  function Sources() {
    const doms = citedDomains(latest, c.domain);
    const pages = ownCitedPages(latest, c.domain);
    const compDomains = comps.map((x) => x.domain ?? "");
    const maxShare = doms[0]?.share ?? 1;
    return (
      <div className="grid g2">
        <Panel flush title="Domains, die KI-Engines zitieren" sub={`In Antworten auf eure ${active.length} Prompts`}>
          {doms.length ? (
            <div className="tw"><table><thead><tr><th>Domain</th><th>Typ</th><th>Anteil der Zitate</th><th className="n">Antworten</th></tr></thead><tbody>
              {doms.slice(0, 30).map((d) => { const t = sourceType(d.domain, d.own, compDomains); return (
                <tr key={d.domain}><td className="kw" style={d.own ? { color: "var(--mag)" } : undefined}>{d.domain}</td><td><span className={`chip ${d.own ? "mag" : t === "Wettbewerber" ? "yel" : ""}`}>{t}</span></td>
                  <td><span style={{ display: "flex", alignItems: "center", gap: 10 }}><span style={{ flex: 1 }}><Bar pct={(d.share / maxShare) * 100} color={d.own ? "var(--mag)" : undefined} /></span><b style={{ width: 40, textAlign: "right" }}>{d.share} %</b></span></td><td className="n">{d.answers}</td></tr>
              ); })}
            </tbody></table></div>
          ) : <Empty>Noch keine Quellen. Gemini und AI Mode liefern Quellen automatisch, bei manuellen Antworten zählen die eingefügten Links.</Empty>}
        </Panel>
        <div className="grid" style={{ alignContent: "start" }}>
          <Panel title="Eure Seiten, die zitiert werden">
            {pages.length ? <div className="rows">{pages.slice(0, 10).map(([p, n]) => <div className="row" key={p}><span className="lbl"><a href={`https://${c.domain}${p}`} target="_blank" rel="noreferrer">{p}</a></span><Bar pct={(n / pages[0][1]) * 100} color="var(--mag)" /><span className="v">{n}</span></div>)}</div> : <p className="note">Noch keine Seite eurer Website zitiert.</p>}
          </Panel>
          <Panel title="Off-site-Maßnahmen">
            <p className="note" style={{ margin: 0 }}>Bewertungsportale, Verzeichnisse und Presse, die oft zitiert werden, werden in Phase 1b zu einer Maßnahmenliste (Eintrag anlegen, Fakten korrigieren). Die Einordnung oben ist schon die Grundlage dafür.</p>
          </Panel>
        </div>
      </div>
    );
  }

  function Perception() {
    const ok = latest.flatMap((a) => (a.analysis?.claims ?? []).filter((x) => x.verdict === "ok").map((x) => ({ ...x, a })));
    const groupedWrong = new Map<string, { claim: string; expected?: string; engines: Set<string>; n: number }>();
    for (const w of wrong) { const k = w.factLabel ?? w.claim; const g = groupedWrong.get(k) ?? { claim: w.claim, expected: w.expected, engines: new Set(), n: 0 }; g.engines.add(engineName(w.a.engine)); g.n++; groupedWrong.set(k, g); }
    const groupedOk = new Map<string, { claim: string; engines: Set<string> }>();
    for (const o of ok) { const k = o.factLabel ?? o.claim; const g = groupedOk.get(k) ?? { claim: o.claim, engines: new Set() }; g.engines.add(engineName(o.a.engine)); groupedOk.set(k, g); }
    const words = new Map<string, number>();
    for (const a of latest) for (const d of a.analysis?.descriptors ?? []) words.set(d.toLowerCase(), (words.get(d.toLowerCase()) ?? 0) + 1);
    const pos = sent.filter((x) => x > 0.2).length, neg = sent.filter((x) => x < -0.2).length, neu = sent.length - pos - neg;
    const ex = latest.find((a) => a.mentioned && a.analysis?.claims.some((x) => x.verdict === "wrong")) ?? latest.find((a) => a.mentioned);
    return (
      <>
        <div className="grid g2">
          <Panel title="Falsche oder veraltete Angaben" sub="Geprüft gegen das Faktenblatt">
            <div className="facts">
              {[...groupedWrong.entries()].map(([k, g]) => (
                <div className="fact" key={k}>
                  <span className="ic" style={{ background: "var(--redbg)", color: "var(--red)" }}><Icon n="alert" /></span>
                  <div><p><b>„{g.claim}“</b> {g.expected ? `Richtig: ${g.expected}.` : ""}</p><div className="src">{[...g.engines].join(", ")} · {g.n} {g.n === 1 ? "Antwort" : "Antworten"}</div></div>
                  <Link className="btn sm" href={`/k/${c.id}/fixes`}><Icon n="wrench" />Fix</Link>
                </div>
              ))}
              {[...groupedOk.entries()].slice(0, 6).map(([k, g]) => (
                <div className="fact" key={k}>
                  <span className="ic" style={{ background: "var(--grnbg)", color: "var(--grn)" }}><Icon n="check" /></span>
                  <div><p><b>„{g.claim}“</b> Stimmt mit dem Faktenblatt überein.</p><div className="src">{[...g.engines].join(", ")}</div></div><span />
                </div>
              ))}
              {!groupedWrong.size && !groupedOk.size && <p className="note">Noch keine Aussagen geprüft. Je vollständiger das <Link href={`/k/${c.id}/fakten`}>Faktenblatt</Link>, desto mehr wird geprüft.</p>}
            </div>
          </Panel>
          <Panel title="Wörter, mit denen die KI euch beschreibt" sub={`Aus ${analysed.filter((x) => x.mentioned).length} Antworten`}>
            {words.size ? <div className="words">{[...words.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([w, n]) => <span className="word" key={w}><b>{w}</b><span>{n}</span></span>)}</div> : <p className="note">Noch keine Beschreibungen.</p>}
            {sent.length > 0 && (
              <div style={{ marginTop: 18 }}>
                <div className="gauge"><i style={{ width: `${(pos / sent.length) * 100}%`, background: "var(--grn)" }} /><i style={{ width: `${(neu / sent.length) * 100}%`, background: "var(--ink3)" }} /><i style={{ flex: 1, background: "var(--red)" }} /></div>
                <p className="note" style={{ display: "flex", gap: 14, marginTop: 8 }}><span><span className="dot" style={{ background: "var(--grn)" }} /> Positiv {Math.round((pos / sent.length) * 100)} %</span><span><span className="dot" style={{ background: "var(--ink3)" }} /> Neutral {Math.round((neu / sent.length) * 100)} %</span><span><span className="dot" style={{ background: "var(--red)" }} /> Negativ {Math.round((neg / sent.length) * 100)} %</span></p>
              </div>
            )}
          </Panel>
        </div>
        {ex && (
          <Panel title="Beispielantwort" sub={`Prompt: ${prompts.find((p) => p.id === ex.promptId)?.text ?? ""}`}>
            <AnswerText a={ex} />
          </Panel>
        )}
      </>
    );
  }

  function AllAnswers() {
    return (
      <Panel flush title="Alle Antworten" sub="Letzte 120 Tage">
        {answers.length ? (
          <div className="tw"><table><thead><tr><th>Datum</th><th>Engine</th><th>Prompt</th><th>Ergebnis</th><th /></tr></thead><tbody>
            {answers.slice(0, 200).map((a) => (
              <Fragment key={a.id}>
                <tr id={`a${a.id}`}>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(a.askedAt, true)}</td>
                  <td>{engineName(a.engine)} <span className="note">{a.via === "manual" ? "manuell" : "auto"}</span></td>
                  <td>{prompts.find((p) => p.id === a.promptId)?.text}</td>
                  <td>{a.analysisError ? <span className="chip red" title={a.analysisError}>Auswertung fehlgeschlagen</span> : a.mentioned === null ? <span className="chip">wird ausgewertet</span> : !a.text ? <span className="chip">keine KI-Antwort angezeigt</span> : a.mentioned ? <span className="chip grn">erwähnt, Rang {a.rank}</span> : <span className="chip">nicht erwähnt</span>}</td>
                  <td className="n"><Link className="btn sm ghost" href={openAnswer === String(a.id) ? `${base}?tab=antworten` : `${base}?tab=antworten&a=${a.id}#a${a.id}`} scroll={false}>{openAnswer === String(a.id) ? "Zuklappen" : "Ansehen"}</Link></td>
                </tr>
                {openAnswer === String(a.id) && (
                  <tr><td colSpan={5}><AnswerText a={a} />
                    <form action={reanalyze} style={{ marginTop: 8 }}><input type="hidden" name="clientId" value={c.id} /><input type="hidden" name="answerId" value={a.id} /><button className="btn sm" type="submit"><Icon n="refresh" />Neu auswerten</button></form>
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody></table></div>
        ) : <Empty>Noch keine Antworten.</Empty>}
      </Panel>
    );
  }

  function AnswerText({ a }: { a: (typeof answers)[number] }) {
    const bad = (a.analysis?.claims ?? []).filter((x) => x.verdict === "wrong").map((x) => x.claim);
    const marks = [c.name, ...bad].filter(Boolean);
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = marks.length ? a.text.split(new RegExp(`(${marks.map(esc).join("|")})`, "gi")) : [a.text];
    return (
      <div className="ans">
        <div className="who"><span className="dot" style={{ background: ENGINES.find((e) => e.id === a.engine)?.color }} />{engineName(a.engine)} · {fmtDate(a.askedAt, true)}{a.via === "manual" ? " · eingefügt" : ""}</div>
        {parts.map((p, i) => bad.some((b) => b.toLowerCase() === p.toLowerCase()) ? <mark key={i} className="bad">{p}</mark> : p.toLowerCase() === c.name.toLowerCase() ? <mark key={i}>{p}</mark> : p)}
        {a.citedUrls.length > 0 && <p className="note" style={{ margin: "10px 0 0", whiteSpace: "normal" }}>{a.citedUrls.slice(0, 10).map((u, i) => <span key={u}>[{i + 1}] {u.replace(/^https?:\/\//, "").slice(0, 70)} · </span>)}</p>}
      </div>
    );
  }
}

export async function generateMetadata() { return { title: "KI-Sichtbarkeit · GEO Offset" }; }
