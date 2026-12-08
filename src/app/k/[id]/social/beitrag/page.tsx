import Link from "next/link";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { Shell } from "@/components/shell";
import { Head, Panel, Empty } from "@/components/ui";
import { Icon } from "@/components/icon";
import { MediaUploader, CaptionField } from "@/components/social-client";
import { loadClient } from "../../data";
import { PLATFORM, EDITABLE, accountsFor } from "@/lib/social";
import { mediaUrl } from "@/lib/media";
import { localInput } from "@/lib/time";
import { postSave } from "../../../../social-actions";

export default async function PostEditor({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ id?: string; tag?: string }> }) {
  const c = await loadClient(params);
  const sp = await searchParams;
  const accounts = (await accountsFor(c.id)).filter((a) => a.mode === "full");
  const [p] = sp.id ? await db.select().from(schema.posts).where(and(eq(schema.posts.id, Number(sp.id)), eq(schema.posts.clientId, c.id))) : [];
  const media = p?.mediaIds.length ? await db.select().from(schema.media).where(inArray(schema.media.id, p.mediaIds)) : [];
  const initial = (p?.mediaIds ?? []).map((id) => media.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m)
    .map((m) => ({ id: m.id, url: mediaUrl(m.file), mime: m.mime, name: m.originalName }));
  const locked = p && !EDITABLE.includes(p.status);
  const defaultWhen = p?.scheduledAt ? localInput(p.scheduledAt) : sp.tag && /^\d{4}-\d{2}-\d{2}$/.test(sp.tag) ? `${sp.tag}T10:00` : "";
  const back = `/k/${c.id}/social?tab=${p ? `freigaben&post=${p.id}` : "kalender"}`;

  return (
    <Shell clientId={c.id} crumb="Social">
      <Head title={p ? `Beitrag bearbeiten: ${p.title}` : "Neuer Beitrag"} text="Ein Beitrag kann gleichzeitig auf mehrere Konten gehen. Er wird erst nach der Freigabe (und, falls aktiviert, dem OK des Kunden) zum geplanten Zeitpunkt veröffentlicht.">
        <Link className="btn" href={back}>Abbrechen</Link>
      </Head>
      {!accounts.length ? <Panel><Empty>Zum Posten braucht es ein Konto mit vollem Zugang. Konten nur per Link können nicht posten. <Link href={`/k/${c.id}/social?tab=konten`}>Konten</Link></Empty></Panel>
      : locked ? <Panel><Empty>Dieser Beitrag ist schon freigegeben oder veröffentlicht. Zum Ändern beim Beitrag „Zurück in Entwurf“ wählen. <Link href={back}>Zum Beitrag</Link></Empty></Panel>
      : (
        <form action={postSave} className="form">
          <input type="hidden" name="clientId" value={c.id} />
          {p && <input type="hidden" name="id" value={p.id} />}
          <div className="grid g2">
            <Panel title="Inhalt">
              <div className="form">
                <label>Titel <span className="hint">intern, bei YouTube der Videotitel, bei Facebook-Videos der Titel</span><input className="in" name="title" defaultValue={p?.title ?? ""} maxLength={100} required /></label>
                <CaptionField initial={p?.caption ?? ""} />
                <div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink2)", display: "block", marginBottom: 5 }}>Bilder und Videos</span>
                  <MediaUploader clientId={c.id} initial={initial} />
                </div>
              </div>
            </Panel>
            <div className="grid" style={{ alignContent: "start" }}>
              <Panel title="Wohin">
                <div className="pick">
                  {accounts.map((a) => (
                    <label key={a.id}>
                      <input type="checkbox" name="accounts" value={a.id} defaultChecked={p ? p.accountIds.includes(a.id) : accounts.length === 1} />
                      <span className="ch" style={{ background: PLATFORM[a.platform].color }}>{PLATFORM[a.platform].short}</span>
                      <span>{a.handle ? `@${a.handle}` : a.name}<small className="note" style={{ display: "block" }}>{PLATFORM[a.platform].label}</small></span>
                    </label>
                  ))}
                </div>
                <div className="form" style={{ marginTop: 12 }}>
                  {accounts.some((a) => a.platform === "instagram") && (
                    <label>Instagram als
                      <select className="in" name="igKind" defaultValue={p?.igKind ?? "feed"}>
                        <option value="feed">Beitrag (1 Bild, Karussell oder Video als Reel)</option>
                        <option value="reel">Reel</option>
                        <option value="story">Story</option>
                      </select>
                    </label>
                  )}
                  {accounts.some((a) => a.platform === "youtube") && (
                    <label>YouTube-Sichtbarkeit
                      <select className="in" name="ytPrivacy" defaultValue={p?.ytPrivacy ?? "public"}>
                        <option value="public">Öffentlich</option>
                        <option value="unlisted">Nicht gelistet</option>
                        <option value="private">Privat</option>
                      </select>
                    </label>
                  )}
                </div>
              </Panel>
              <Panel title="Wann und Freigabe">
                <div className="form">
                  <label>Veröffentlichen am <span className="hint">leer = sofort nach Freigabe</span><input className="in" type="datetime-local" name="scheduledAt" defaultValue={defaultWhen} /></label>
                  <label style={{ flexDirection: "row", alignItems: "center", gap: 10, fontWeight: 500 }}>
                    <input type="checkbox" name="needsClient" defaultChecked={p?.needsClientApproval ?? true} style={{ width: 18, height: 18, accentColor: "var(--mag)" }} />
                    Kunde muss freigeben (über den Freigabe-Link)
                  </label>
                </div>
              </Panel>
            </div>
          </div>
          <div className="acts" style={{ marginTop: 0 }}>
            <button className="btn pri" type="submit" name="intent" value="approve"><Icon n="check" />Speichern und freigeben</button>
            <button className="btn" type="submit" name="intent" value="draft">Als Entwurf speichern</button>
          </div>
        </form>
      )}
    </Shell>
  );
}
