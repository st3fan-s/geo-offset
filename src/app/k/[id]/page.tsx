import Link from "next/link";
import { and, eq, inArray, desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { Shell } from "@/components/shell";
import { Head, Figs, Panel, Delta, fmtNum, relDays } from "@/components/ui";
import { Icon, type IconName } from "@/components/icon";
import { LineChart } from "@/components/chart";
import { loadClient } from "./data";
import { answersFor, latestPerPromptEngine, shareOfVoice, weeklyByEngine } from "@/lib/visibility";
import { gscTotals, gscWeekly, recentEvents } from "@/lib/metrics";
import { latestCrawl } from "@/lib/audit";
import { OPEN, STATUS_LABEL } from "@/lib/fixes";
import { MANUAL_ENGINES } from "@/lib/engines";
import { siteFor } from "@/lib/wp";

const IMPACT = { high: 0, medium: 1, low: 2 } as const;
const ACTION: Record<string, [string, IconName, string, string]> = {
  found: ["Neuer Fix-Vorschlag", "wrench", "var(--magbg)", "var(--mag)"],
  staging: ["Auf Staging", "clock", "var(--yelbg)", "var(--yelink)"],
  sent_to_client: ["Zur Kundenfreigabe geschickt", "send", "var(--yelbg)", "var(--yelink)"],
  client_approved: ["Kunde hat freigegeben", "check", "var(--grnbg)", "var(--grn)"],
  client_rejected: ["Kunde möchte Änderungen", "alert", "var(--redbg)", "var(--red)"],
  live: ["Live geschaltet", "up", "var(--grnbg)", "var(--grn)"],
  verified: ["Nachmessung bestanden", "check", "var(--grnbg)", "var(--grn)"],
  reopened: ["Nachmessung: noch nicht gelöst", "alert", "var(--yelbg)", "var(--yelink)"],
  rolled_back: ["Zurückgenommen", "undo", "var(--redbg)", "var(--red)"],
  tech_ok: ["Technisch geprüft", "check", "var(--cyanbg)", "var(--cyan)"],
  tech_warn: ["Technische Prüfung: Hinweis", "alert", "var(--yelbg)", "var(--yelink)"],
};

export default async function Overview({ params }: { params: Promise<{ id: string }> }) {
  const c = await loadClient(params);
  const [answers, now, prev, weekly, crawl, fixes, events, site, factCount, promptCount, suggestedCount] = await Promise.all([
    answersFor(c.id, 90), gscTotals(c.id, 30, 2), gscTotals(c.id, 58, 30), gscWeekly(c.id), latestCrawl(c.id),
    db.select().from(schema.fixes).where(and(eq(schema.fixes.clientId, c.id), inArray(schema.fixes.status, OPEN))),
    recentEvents(c.id), siteFor(c.id),
    db.$count(schema.facts, and(eq(schema.facts.clientId, c.id), eq(schema.facts.status, "confirmed"))), db.$count(schema.prompts, and(eq(schema.prompts.clientId, c.id), eq(schema.prompts.active, true))),
    db.$count(schema.facts, and(eq(schema.facts.clientId, c.id), eq(schema.facts.status, "suggested"))),
  ]);
  const prevCrawl = (await db.select().from(schema.crawls).where(and(eq(schema.crawls.clientId, c.id), eq(schema.crawls.status, "done"))).orderBy(desc(schema.crawls.id)).limit(2))[1];
  const latest = latestPerPromptEngine(answers);
  const sov = shareOfVoice(latest);
  const monthAgo = latestPerPromptEngine(answers.filter((a) => a.askedAt.getTime() < Date.now() - 28 * 864e5));
  const sovPrev = shareOfVoice(monthAgo);
  const wk = weeklyByEngine(answers);
  const overall = wk.labels.map((_, i) => { const v = wk.series.map((s) => s.values[i]).filter((x): x is number => x !== null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; });
  const firstClicks = weekly.clicks.find((x) => x !== null && x > 0) ?? null;
  const wrongFacts = latest.flatMap((a) => (a.analysis?.claims ?? []).filter((x) => x.verdict === "wrong").map((x) => ({ ...x, engine: a.engine })));
  const health = crawl?.status === "done" ? crawl.health : prevCrawl?.health ?? null;
  const manualDue = promptCount * MANUAL_ENGINES.length - latest.filter((a) => a.via === "manual" && a.askedAt.getTime() > Date.now() - 30 * 864e5).length;

  const next: { title: string; text: string; href: string; label: string; pri?: boolean }[] = [];
  if (!factCount) next.push({ title: "Faktenblatt anlegen", text: "Ohne Faktenblatt kann GEO Offset falsche Angaben in KI-Antworten nicht erkennen. GEO Offset liest die Fakten von der Website, du bestätigst nur.", href: `/k/${c.id}/fakten`, label: "Öffnen", pri: true });
  if (suggestedCount) next.push({ title: `${suggestedCount} ${suggestedCount === 1 ? "Fakt" : "Fakten"} von der Website prüfen`, text: "Vorschläge fürs Faktenblatt warten auf deine Bestätigung. Erst bestätigte Fakten werden gegen KI-Antworten geprüft.", href: `/k/${c.id}/fakten`, label: "Prüfen", pri: !!factCount });
  if (!promptCount) next.push({ title: "Prompts festlegen", text: "Welche Fragen stellen Kunden der KI? Vorschläge macht Gemini.", href: `/k/${c.id}/einstellungen#prompts`, label: "Öffnen", pri: true });
  if (!site?.secret) next.push({ title: "WordPress-Plugin verbinden", text: "Damit Fixes mit einem Klick live gehen.", href: `/k/${c.id}/fixes?tab=verbindung`, label: "Verbinden" });
  for (const f of fixes.filter((x) => x.status === "awaiting_client")) next.push({ title: `Wartet auf Kunden: ${f.title}`, text: "Der Kunde sieht den Fix in seinem Freigabe-Link.", href: `/k/${c.id}/fixes?fix=${f.id}`, label: "Öffnen" });
  for (const f of [...fixes].filter((x) => x.status !== "awaiting_client").sort((a, b) => IMPACT[a.impact as keyof typeof IMPACT] - IMPACT[b.impact as keyof typeof IMPACT]).slice(0, 4)) next.push({ title: f.title, text: f.why.slice(0, 140) + (f.why.length > 140 ? "…" : ""), href: `/k/${c.id}/fixes?fix=${f.id}`, label: STATUS_LABEL[f.status] === "Bereit" ? "Fix" : STATUS_LABEL[f.status], pri: f.impact === "high" });
  if (promptCount && manualDue > 0) next.push({ title: `${manualDue} manuelle Abfragen offen`, text: "ChatGPT, Claude, Perplexity und Copilot: Prompts stellen, Antwort einfügen.", href: `/k/${c.id}/ki/abfrage`, label: "Abfragen" });

  const title = sov !== null
    ? `KI-Antworten erwähnen ${c.name} in ${sov} % der geprüften Prompts${sovPrev !== null && sov !== sovPrev ? `, ${sov > sovPrev ? "plus" : "minus"} ${Math.abs(sov - sovPrev)} Punkte in 4 Wochen` : ""}`
    : `${c.name}: Einrichtung läuft`;
  const sub = [
    now.rows ? `${fmtNum(now.clicks, 0)} Klicks aus der Google-Suche in 4 Wochen.` : "Search Console liefert noch keine Daten.",
    wrongFacts.length ? `${wrongFacts.length} falsche ${wrongFacts.length === 1 ? "Angabe" : "Angaben"} in KI-Antworten.` : null,
    fixes.length ? `${fixes.length} offene Fixes.` : null,
  ].filter(Boolean).join(" ");

  return (
    <Shell clientId={c.id} crumb="Übersicht">
      <Head title={title} text={sub} />
      <Figs items={[
        { label: "Klicks (Google, 4 Wochen)", value: now.rows ? fmtNum(now.clicks, 0) : "–", delta: <Delta d={prev.clicks ? Math.round(((now.clicks - prev.clicks) / prev.clicks) * 100) : null} unit=" %" />, spark: weekly.clicks },
        { label: "Ø Position", value: now.position ? fmtNum(now.position) : "–", delta: <Delta d={now.position && prev.position ? Math.round((now.position - prev.position) * 10) / 10 : null} inverse />, spark: weekly.position, color: "var(--ink3)" },
        { label: "KI-Share-of-Voice", value: sov ?? "–", unit: sov !== null ? " %" : undefined, delta: <Delta d={sov !== null && sovPrev !== null ? sov - sovPrev : null} unit=" Pkt." />, spark: overall, color: "var(--mag)" },
        { label: "Offene Fixes", value: fixes.length, delta: <span className="d flat">{fixes.filter((f) => f.impact === "high").length} mit hoher Wirkung</span> },
        { label: "Website-Gesundheit", value: health ?? "–", unit: health !== null ? "/100" : undefined, delta: <Delta d={health !== null && prevCrawl?.health != null && crawl?.id !== prevCrawl.id ? health - prevCrawl.health : null} vs="ggü. letztem Audit" />, color: "var(--grn)" },
      ]} />
      <div className="grid g2">
        <Panel title="Sichtbarkeit je Kanal" sub="KI: Erwähnungsrate in %, Suche: Klicks als Index (erste Woche = 100)">
          <LineChart labels={wk.labels} unit="" series={[
            { name: "KI-Antworten", color: "var(--mag)", values: overall },
            { name: "Suche", color: "var(--ink)", dash: "2 3", values: weekly.clicks.map((x) => (x !== null && firstClicks ? Math.round((x / firstClicks) * 100) : null)) },
          ]} />
        </Panel>
        <Panel title="Als Nächstes" sub="Nach erwarteter Wirkung">
          {next.length ? (
            <ul className="feed todo">
              {next.slice(0, 6).map((x) => (
                <li key={x.title}><div><p><b>{x.title}</b></p><small>{x.text}</small></div><Link className={`btn sm ${x.pri ? "pri" : ""}`} href={x.href}>{x.label === "Fix" && <Icon n="wrench" />}{x.label}</Link></li>
              ))}
            </ul>
          ) : <p className="note">Alles erledigt. Neue Vorschläge kommen mit dem nächsten Audit und der nächsten KI-Abfrage.</p>}
        </Panel>
      </div>
      <Panel title="Was sich getan hat" sub="Fixes, Freigaben und Nachmessungen">
        {events.length ? (
          <ul className="feed">
            {events.map((e, i) => {
              const a = ACTION[e.action] ?? ["Bearbeitet", "pen", "var(--paper2)", "var(--ink3)"];
              return (
                <li key={i}>
                  <span className="ic" style={{ background: a[2], color: a[3] }}><Icon n={a[1]} /></span>
                  <div><p>{a[0]}: <Link href={`/k/${c.id}/fixes?fix=${e.fixId}`}>{e.title}</Link></p><small>{e.actor}{e.note ? ` · ${e.note}` : ""}</small></div>
                  <span className="t">{relDays(e.at)}</span>
                </li>
              );
            })}
          </ul>
        ) : <p className="note">Noch keine Aktivität. Der erste Audit erzeugt die ersten Fix-Vorschläge.</p>}
      </Panel>
    </Shell>
  );
}
