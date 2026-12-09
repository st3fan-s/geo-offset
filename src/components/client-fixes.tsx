import Link from "next/link";
import type { FixStatus, FixType } from "@/db/schema";
import { Panel, Empty, fmtDate } from "@/components/ui";
import { Icon, type IconName } from "@/components/icon";

type F = { id: number; type: FixType; title: string; status: FixStatus; targets: string[]; liveAt: Date | null; verifyAt: Date | null; verifyResult: string | null; helps: string | null };

/** Was der Fix-Typ für den Kunden bedeutet, ohne Fachbegriffe. */
const WHAT: Record<FixType, [IconName, string]> = {
  jsonld: ["file", "Zusatzinfos für Google und KI-Assistenten (Öffnungszeiten, Preise, Adresse)"],
  robots: ["globe", "KI-Assistenten dürfen Ihre Website jetzt lesen"],
  llms_txt: ["file", "Kurzprofil Ihrer Website für KI-Assistenten"],
  meta: ["search", "Titel und Beschreibung in den Google-Ergebnissen"],
  redirect: ["link", "Tote Links leiten jetzt auf die richtige Seite"],
  alt_text: ["eye", "Bildbeschreibungen für Google und Barrierefreiheit"],
  faq: ["pen", "Häufige Fragen mit klaren Antworten"],
  draft: ["pen", "Neuer Inhalt"],
};

const STATE: Partial<Record<FixStatus, [string, string]>> = {
  live: ["cyan", "Live"],
  verifying: ["cyan", "Wird nachgemessen"],
  verified: ["grn", "Wirkung bestätigt"],
  reopened: ["yel", "Wird nachgebessert"],
  approved: ["", "Geplant"],
  awaiting_client: ["mag", "Wartet auf Ihr OK"],
};

const pages = (t: string[]) => (t.includes("*") ? "ganze Website" : t.length > 2 ? `${t.slice(0, 2).join(", ")} und ${t.length - 2} weitere` : t.join(", "));

export function ClientFixes({ fixes, approvalHref, part, postsWaiting = 0 }: { fixes: F[]; approvalHref: string; part: "done" | "next"; postsWaiting?: number }) {
  const done = fixes.filter((f) => ["live", "verifying", "verified", "reopened"].includes(f.status)).sort((a, b) => (b.liveAt?.getTime() ?? 0) - (a.liveAt?.getTime() ?? 0));
  const next = fixes.filter((f) => f.status === "approved" || f.status === "awaiting_client");
  const confirmed = done.filter((f) => f.status === "verified").length;
  const waiting = next.filter((f) => f.status === "awaiting_client").length;
  const row = (f: F) => {
    const [icon, what] = WHAT[f.type];
    const [tone, label] = STATE[f.status] ?? ["", f.status];
    const effect = f.status === "verified" ? f.verifyResult : f.status === "reopened" ? "Die erste Nachmessung war noch nicht gut genug, wir bessern nach." : f.status === "awaiting_client" ? "Erst nach Ihrer Freigabe online." : f.status === "approved" ? "Geht in den nächsten Tagen online." : `Nachmessung am ${fmtDate(f.verifyAt)}`;
    return (
      <li key={f.id} style={{ gridTemplateColumns: "28px minmax(0,1fr) auto" }}>
        <span className="ic" style={{ background: tone ? `var(--${tone}bg)` : "var(--paper2)", color: tone === "yel" ? "var(--yelink)" : tone ? `var(--${tone})` : "var(--ink3)" }}><Icon n={icon} /></span>
        <div>
          <p><b>{f.title}</b></p>
          <small>{what} · {pages(f.targets)}</small>
          {effect && <p className={f.status === "verified" ? "up" : "note"} style={{ margin: "4px 0 0", fontSize: 13.5 }}>{f.status === "verified" && <Icon n="check" />} {effect}</p>}
        </div>
        <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
          <span className={`chip ${tone === "cyan" ? "ai" : tone}`}>{label}</span>
          {f.liveAt && <small className="note">seit {fmtDate(f.liveAt)}</small>}
        </span>
      </li>
    );
  };
  if (part === "next") {
    if (!next.length && !postsWaiting) return null;
    const open = waiting + postsWaiting;
    return (
      <Panel title="Als Nächstes" sub={open ? `${open} ${open === 1 ? "Punkt wartet" : "Punkte warten"} auf Ihre Freigabe` : "bereits freigegeben, geht demnächst online"} right={open ? <Link className="btn pri" href={approvalHref}><Icon n="check" />Zur Freigabe</Link> : undefined}>
        <ul className="feed">
          {next.map(row)}
          {postsWaiting > 0 && <li style={{ gridTemplateColumns: "28px minmax(0,1fr) auto" }}><span className="ic" style={{ background: "var(--magbg)", color: "var(--mag)" }}><Icon n="send" /></span><div><p><b>{postsWaiting} Social-Media-{postsWaiting === 1 ? "Beitrag" : "Beiträge"}</b></p><small>gehen erst nach Ihrem OK zum geplanten Zeitpunkt online</small></div><span className="chip mag">Wartet auf Ihr OK</span></li>}
        </ul>
      </Panel>
    );
  }
  return (
    <Panel title="Was wir auf Ihrer Website verbessert haben" sub={done.length ? `${done.length} Verbesserungen online, ${confirmed} davon mit nachgewiesener Wirkung` : undefined}>
      {done.length ? <ul className="feed">{done.map(row)}</ul> : <Empty>Noch keine Änderung online.</Empty>}
      <p className="note" style={{ marginTop: 10 }}>Jede Änderung wird 7 Tage nach dem Livegang nachgemessen: Wir stellen ChatGPT, Gemini & Co. dieselben Fragen erneut und prüfen die Website technisch. Jede Änderung lässt sich jederzeit zurücknehmen.</p>
    </Panel>
  );
}
