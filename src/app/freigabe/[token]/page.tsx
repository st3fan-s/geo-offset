import { notFound } from "next/navigation";
import { and, eq, inArray, desc, gte } from "drizzle-orm";
import { db, schema } from "@/db";
import { Panel, Empty, fmtDate } from "@/components/ui";
import { Icon, Logo } from "@/components/icon";
import { siteFor, previewUrl } from "@/lib/wp";
import { TYPE_LABEL } from "@/lib/fixes";
import { clientDecide } from "../../actions";

export const metadata = { title: "Freigabe · GEO Offset", robots: { index: false } };

const PLAIN: Record<string, string> = {
  jsonld: "Unsichtbare Zusatzinformationen für Suchmaschinen und KI-Assistenten im Code der Seite.",
  robots: "Regeln, welche Suchmaschinen und KI-Dienste die Website lesen dürfen.",
  llms_txt: "Eine kurze Zusammenfassung der Website speziell für KI-Assistenten.",
  meta: "Die Kurzbeschreibung, die Google unter dem Link in den Suchergebnissen zeigt.",
  redirect: "Alte, nicht mehr vorhandene Adressen leiten automatisch auf die passende Seite weiter.",
  alt_text: "Bildbeschreibungen, die Suchmaschinen und Screenreader lesen.",
  faq: "Ein sichtbarer Abschnitt mit Fragen und Antworten auf der Seite.",
  draft: "Ein neuer Text als Entwurf.",
};

export default async function Approval({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [c] = await db.select().from(schema.clients).where(eq(schema.clients.approvalToken, token));
  if (!c || c.archived) notFound();
  const site = await siteFor(c.id);
  const waiting = await db.select().from(schema.fixes).where(and(eq(schema.fixes.clientId, c.id), eq(schema.fixes.status, "awaiting_client"))).orderBy(schema.fixes.id);
  const recent = await db.select().from(schema.fixes).where(and(eq(schema.fixes.clientId, c.id), inArray(schema.fixes.clientDecision, ["approved", "rejected"]), gte(schema.fixes.updatedAt, new Date(Date.now() - 60 * 864e5)))).orderBy(desc(schema.fixes.updatedAt)).limit(10);
  return (
    <div className="public">
      <div className="pubhead"><span className="brand"><Logo />GEO Offset</span><span>Freigaben für {c.name}</span></div>
      <div className="head"><div><h1>{waiting.length ? `${waiting.length} ${waiting.length === 1 ? "Änderung wartet" : "Änderungen warten"} auf Ihre Freigabe` : "Aktuell ist nichts freizugeben"}</h1><p>Ihre Agentur hat diese Verbesserungen für {c.domain} vorbereitet. Über „Vorschau ansehen“ sehen Sie die Seite mit der Änderung, bevor Besucher sie sehen. Jede Änderung lässt sich jederzeit zurücknehmen.</p></div></div>
      {waiting.map((f) => {
        const p = f.payload as Record<string, unknown>;
        const target = f.type === "faq" ? String(p.path ?? "/") : f.type === "llms_txt" ? "/llms.txt" : f.type === "robots" ? "/robots.txt" : f.targets[0] && f.targets[0] !== "*" ? f.targets[0] : "/";
        return (
          <Panel key={f.id} title={f.title} sub={TYPE_LABEL[f.type]}>
            <p className="why">{f.why}</p>
            <p className="note">{PLAIN[f.type]}</p>
            {f.type === "faq" && <div className="qa" style={{ marginTop: 10 }}>{(p.items as { q: string; a: string }[]).map((i) => <div key={i.q}><b>{i.q}</b><p>{i.a}</p></div>)}</div>}
            {f.type === "meta" && <div className="qa" style={{ marginTop: 10 }}>{(p.items as { path: string; description?: string }[]).map((i) => <div key={i.path}><b>{i.path}</b><p>{i.description}</p></div>)}</div>}
            <div className="acts">{site?.secret && <a className="btn" href={previewUrl(site, target)} target="_blank" rel="noreferrer"><Icon n="globe" />Vorschau ansehen</a>}</div>
            <form action={clientDecide} className="form" style={{ marginTop: 14 }}>
              <input type="hidden" name="token" value={token} /><input type="hidden" name="fixId" value={f.id} />
              <label>Anmerkung <span className="hint">optional</span><textarea className="in" name="comment" rows={2} /></label>
              <div className="acts" style={{ marginTop: 0 }}>
                <button className="btn pri" name="decision" value="approved" type="submit"><Icon n="check" />Freigeben</button>
                <button className="btn" name="decision" value="rejected" type="submit">Änderung wünschen</button>
              </div>
            </form>
          </Panel>
        );
      })}
      {!waiting.length && <Panel><Empty>Danke! Sobald es Neues gibt, erhalten Sie diesen Link wieder von Ihrer Agentur.</Empty></Panel>}
      {recent.length > 0 && (
        <Panel title="Zuletzt entschieden">
          <ul className="feed">{recent.map((f) => <li key={f.id} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}><div><p>{f.title}</p>{f.clientComment && <small>„{f.clientComment}“</small>}</div><span className={`chip ${f.clientDecision === "approved" ? "grn" : "yel"}`}>{f.clientDecision === "approved" ? `Freigegeben ${fmtDate(f.updatedAt)}` : "Änderung gewünscht"}</span></li>)}</ul>
        </Panel>
      )}
    </div>
  );
}
