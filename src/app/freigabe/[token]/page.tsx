import { notFound } from "next/navigation";
import { and, eq, inArray, desc, gte } from "drizzle-orm";
import { db, schema } from "@/db";
import { Panel, Empty, fmtDate } from "@/components/ui";
import { Icon, Logo } from "@/components/icon";
import { siteFor, previewUrl } from "@/lib/wp";
import { TYPE_LABEL } from "@/lib/fixes";
import { clientDecide } from "../../actions";
import { clientPostDecide } from "../../social-actions";
import { mediaUrl } from "@/lib/media";
import { PLATFORM } from "@/lib/social";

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
  const posts = await db.select().from(schema.posts).where(and(eq(schema.posts.clientId, c.id), eq(schema.posts.status, "client"))).orderBy(schema.posts.scheduledAt);
  const pMedia = posts.flatMap((p) => p.mediaIds).length ? await db.select().from(schema.media).where(inArray(schema.media.id, posts.flatMap((p) => p.mediaIds))) : [];
  const pAcc = posts.flatMap((p) => p.accountIds).length ? await db.select().from(schema.socialAccounts).where(inArray(schema.socialAccounts.id, posts.flatMap((p) => p.accountIds))) : [];
  const total = waiting.length + posts.length;
  const recent = await db.select().from(schema.fixes).where(and(eq(schema.fixes.clientId, c.id), inArray(schema.fixes.clientDecision, ["approved", "rejected"]), gte(schema.fixes.updatedAt, new Date(Date.now() - 60 * 864e5)))).orderBy(desc(schema.fixes.updatedAt)).limit(10);
  return (
    <div className="public">
      <div className="pubhead"><span className="brand"><Logo />GEO Offset</span><span>Freigaben für {c.name}</span></div>
      <div className="head"><div><h1>{total ? `${total} ${total === 1 ? "Punkt wartet" : "Punkte warten"} auf Ihre Freigabe` : "Aktuell ist nichts freizugeben"}</h1><p>{waiting.length > 0 && <>Ihre Agentur hat Verbesserungen für {c.domain} vorbereitet. Über „Vorschau ansehen“ sehen Sie die Seite mit der Änderung, bevor Besucher sie sehen. Jede Änderung lässt sich jederzeit zurücknehmen. </>}{posts.length > 0 && <>Social-Media-Beiträge gehen erst nach Ihrem OK zum angegebenen Zeitpunkt online.</>}</p></div></div>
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
      {posts.map((p) => {
        const media = p.mediaIds.map((id) => pMedia.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m);
        const where = p.accountIds.map((id) => pAcc.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a);
        return (
          <Panel key={`p${p.id}`} title={p.title} sub={`${where.map((a) => `${PLATFORM[a.platform].label}${a.handle ? ` @${a.handle}` : ""}`).join(", ")} · ${p.scheduledAt ? fmtDate(p.scheduledAt, true) : "sofort nach Freigabe"}`}>
            <div className="proof">
              <div className="shot">{media.length ? media.map((m) => m.mime.startsWith("video/") ? <video key={m.id} src={mediaUrl(m.file)} controls preload="metadata" /> : <img key={m.id} src={mediaUrl(m.file)} alt="" />) : <div className="noimg">Nur Text</div>}</div>
              <div>
                <p className="cap">{p.caption}</p>
                <form action={clientPostDecide} className="form" style={{ marginTop: 14 }}>
                  <input type="hidden" name="token" value={token} /><input type="hidden" name="postId" value={p.id} />
                  <label>Anmerkung <span className="hint">optional</span><textarea className="in" name="comment" rows={2} /></label>
                  <div className="acts" style={{ marginTop: 0 }}>
                    <button className="btn pri" name="decision" value="approved" type="submit"><Icon n="check" />Freigeben</button>
                    <button className="btn" name="decision" value="changes" type="submit">Änderung wünschen</button>
                  </div>
                </form>
              </div>
            </div>
          </Panel>
        );
      })}
      {!total && <Panel><Empty>Danke! Sobald es Neues gibt, erhalten Sie diesen Link wieder von Ihrer Agentur.</Empty></Panel>}
      {recent.length > 0 && (
        <Panel title="Zuletzt entschieden">
          <ul className="feed">{recent.map((f) => <li key={f.id} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}><div><p>{f.title}</p>{f.clientComment && <small>„{f.clientComment}“</small>}</div><span className={`chip ${f.clientDecision === "approved" ? "grn" : "yel"}`}>{f.clientDecision === "approved" ? `Freigegeben ${fmtDate(f.updatedAt)}` : "Änderung gewünscht"}</span></li>)}</ul>
        </Panel>
      )}
    </div>
  );
}
