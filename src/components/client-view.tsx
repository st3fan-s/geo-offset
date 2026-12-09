import type { Answer } from "@/lib/visibility";
import { Panel, Empty, Bar, fmtNum, fmtDate } from "@/components/ui";
import { Icon } from "@/components/icon";
import { ENGINES } from "@/lib/engines";
import { PLATFORM } from "@/lib/social";
import type { Platform } from "@/db/schema";

const engineName = (id: string) => ENGINES.find((e) => e.id === id)?.name ?? id;

/** Share of Voice: wie oft der Kunde und die Mitbewerber in denselben KI-Antworten genannt werden. Nur Namen und Anteile. */
export function ClientCompetitors({ latest, own, competitors }: { latest: Answer[]; own: string; competitors: string[] }) {
  const done = latest.filter((a) => a.analysis);
  if (!done.length) return <Panel title="Wer bei Ihren Fragen genannt wird"><Empty>Die ersten Messungen laufen.</Empty></Panel>;
  const counts = new Map<string, number>();
  const norm = (s: string) => s.trim().toLowerCase();
  const known = new Map(competitors.map((n) => [norm(n), n]));
  for (const a of done) {
    const seen = new Set<string>();
    for (const n of [...(a.analysis!.competitorsMentioned ?? []), ...(a.analysis!.brandsInOrder ?? [])]) {
      const k = norm(n);
      if (k === norm(own) || seen.has(k)) continue;
      seen.add(k);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  const ownPct = Math.round((done.filter((a) => a.analysis!.mentioned).length / done.length) * 100);
  const rows = [...counts.entries()].map(([k, n]) => ({ name: known.get(k) ?? k.replace(/\b\w/g, (c) => c.toUpperCase()), pct: Math.round((n / done.length) * 100), mine: false }))
    .sort((a, b) => b.pct - a.pct).slice(0, 6);
  const all = [{ name: own, pct: ownPct, mine: true }, ...rows].sort((a, b) => b.pct - a.pct);
  const max = Math.max(1, ...all.map((r) => r.pct));
  const ahead = rows.filter((r) => r.pct > ownPct).length;
  return (
    <Panel title="Wer bei Ihren Fragen genannt wird" sub={`Anteil der ${done.length} KI-Antworten, in denen ein Anbieter vorkommt`}>
      <div className="rows">
        {all.map((r) => (
          <div className="row" key={r.name}>
            <span className="lbl" style={r.mine ? { color: "var(--mag)", fontWeight: 650 } : undefined}>{r.name}</span>
            <Bar pct={(r.pct / max) * 100} color={r.mine ? "var(--mag)" : "var(--ink3)"} />
            <span className="v">{r.pct} %</span>
          </div>
        ))}
      </div>
      <p className="note" style={{ marginTop: 12 }}>{ahead ? `${ahead} ${ahead === 1 ? "Anbieter wird" : "Anbieter werden"} derzeit öfter genannt als Sie. Genau dort setzen unsere Verbesserungen an.` : "Sie werden bei Ihren Fragen am häufigsten genannt."}</p>
    </Panel>
  );
}

/** Wie KI-Assistenten die Firma beschreiben, mit markierten Falschaussagen. */
export function ClientPerception({ latest, fixedClaims }: { latest: Answer[]; fixedClaims: Set<string> }) {
  const words = new Map<string, number>();
  for (const a of latest) for (const d of a.analysis?.descriptors ?? []) words.set(d.toLowerCase(), (words.get(d.toLowerCase()) ?? 0) + 1);
  const wrong = new Map<string, { claim: string; expected?: string; engines: Set<string> }>();
  for (const a of latest) for (const x of a.analysis?.claims ?? []) {
    if (x.verdict !== "wrong") continue;
    const k = x.factLabel ?? x.claim;
    const g = wrong.get(k) ?? { claim: x.claim, expected: x.expected, engines: new Set<string>() };
    g.engines.add(engineName(a.engine)); wrong.set(k, g);
  }
  const sent = latest.filter((a) => a.mentioned && a.analysis).map((a) => a.analysis!.sentiment);
  const pos = sent.filter((x) => x > 0.2).length;
  return (
    <Panel title="Wie KI-Assistenten Sie beschreiben" sub={sent.length ? `${Math.round((pos / sent.length) * 100)} % der Antworten über Sie sind positiv` : undefined}>
      {words.size ? <div className="words">{[...words.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([w, n]) => <span className="word" key={w}><b>{w}</b><span>{n}</span></span>)}</div> : <p className="note">Noch keine Beschreibungen.</p>}
      {wrong.size > 0 && (
        <div className="facts" style={{ marginTop: 16 }}>
          {[...wrong.entries()].map(([k, g]) => {
            const fixing = fixedClaims.has(k) || fixedClaims.has(g.claim);
            return (
              <div className="fact" key={k}>
                <span className="ic" style={{ background: "var(--redbg)", color: "var(--red)" }}><Icon n="alert" /></span>
                <div><p>Falsch: <b>„{g.claim}“</b>{g.expected ? <> · Richtig: <b>{g.expected}</b></> : null}</p><div className="src">gesehen bei {[...g.engines].join(", ")}</div></div>
                <span className={`chip ${fixing ? "ai" : "yel"}`}>{fixing ? "Korrektur online" : "Korrektur in Arbeit"}</span>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

type Acc = { id: number; platform: Platform; name: string; handle: string | null; followers: number | null; start: number | null };
type Post = { id: number; accountId: number; caption: string | null; permalink: string | null; at: Date; likes: number | null; comments: number | null; views: number | null };

/** Social: Follower-Entwicklung je Konto und die stärksten Beiträge der letzten 30 Tage. */
export function ClientSocial({ accounts, posts }: { accounts: Acc[]; posts: Post[] }) {
  if (!accounts.length) return null;
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const top = [...posts].sort((a, b) => ((b.likes ?? 0) + (b.comments ?? 0) * 3) - ((a.likes ?? 0) + (a.comments ?? 0) * 3)).slice(0, 4);
  const reach = posts.reduce((s, p) => s + (p.views ?? 0), 0);
  const inter = posts.reduce((s, p) => s + (p.likes ?? 0) + (p.comments ?? 0), 0);
  return (
    <div className="grid g2">
      <Panel title="Social Media" sub={`letzte 30 Tage · ${posts.length} Beiträge${reach ? `, ${fmtNum(reach, 0)} Aufrufe` : ""}, ${fmtNum(inter, 0)} Interaktionen`}>
        <div className="rows">
          {accounts.map((a) => {
            const d = a.followers != null && a.start != null ? a.followers - a.start : null;
            return (
              <div key={a.id} style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 14 }}>
                <span><b style={{ fontWeight: 600 }}>{a.handle ? `@${a.handle.replace(/^@/, "")}` : a.name}</b> <span className="note">{PLATFORM[a.platform].label}</span></span>
                <span>{fmtNum(a.followers ?? 0, 0)} Follower {d !== null && d !== 0 && <span className={d > 0 ? "up" : "dn"} style={{ fontSize: 13 }}>{d > 0 ? "+" : ""}{fmtNum(d, 0)}</span>}</span>
              </div>
            );
          })}
        </div>
      </Panel>
      <Panel title="Stärkste Beiträge" sub="nach Likes und Kommentaren">
        {top.length ? <ul className="feed">{top.map((p) => {
          const a = acc.get(p.accountId)!;
          return (
            <li key={p.id} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
              <div><p style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.permalink ? <a href={p.permalink} target="_blank" rel="noreferrer">{(p.caption ?? "Beitrag").split("\n")[0]}</a> : (p.caption ?? "Beitrag").split("\n")[0]}</p><small>{PLATFORM[a.platform].label} · {fmtDate(p.at)}</small></div>
              <span className="note" style={{ whiteSpace: "nowrap" }}>♥ {fmtNum(p.likes ?? 0, 0)} · 💬 {fmtNum(p.comments ?? 0, 0)}{p.views ? ` · ▶ ${fmtNum(p.views, 0)}` : ""}</span>
            </li>
          );
        })}</ul> : <Empty>Keine Beiträge in den letzten 30 Tagen.</Empty>}
      </Panel>
    </div>
  );
}
