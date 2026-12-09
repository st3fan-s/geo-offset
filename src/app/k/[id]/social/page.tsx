import Link from "next/link";
import { and, desc, eq, gte, inArray, lt, ne, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { PostStatus } from "@/db/schema";
import { Shell } from "@/components/shell";
import { Head, Panel, Tabs, Empty, Figs, Bar, fmtDate, fmtNum } from "@/components/ui";
import { Icon } from "@/components/icon";
import { AutoRefresh } from "@/components/client";
import { ReplyBox } from "@/components/social-client";
import { loadClient } from "../data";
import { PLATFORM, POST_STATUS, EDITABLE, accountsFor, getAgency, type Account } from "@/lib/social";
import { metaConfigured } from "@/lib/social/meta";
import { googleConfigured } from "@/lib/gsc";
import { geminiConfigured } from "@/lib/gemini";
import { getSetting } from "@/lib/settings";
import { unseal } from "@/lib/seal";
import { mediaUrl } from "@/lib/media";
import { addDays, dayKey, mondayOf, timeOf } from "@/lib/time";
import { initials } from "@/components/shell";
import type { NewAccount } from "@/lib/social/types";
import * as S from "../../../social-actions";
import * as YI from "../../../yt-invite-actions";
import { CopyButton } from "@/components/client";
import { inviteFor, inviteUrl, inviteValid, INVITE_DAYS } from "@/lib/social/yt-invite";

type Post = typeof schema.posts.$inferSelect;
type Item = typeof schema.inbox.$inferSelect;

function ChTag({ p }: { p: keyof typeof PLATFORM }) {
  return <span className="ch" style={{ background: PLATFORM[p].color }} title={PLATFORM[p].label}>{PLATFORM[p].short}</span>;
}

function Avatar({ a }: { a: Pick<Account, "avatar" | "name" | "platform"> }) {
  // eslint-disable-next-line @next/next/no-img-element
  return a.avatar ? <img src={a.avatar} alt="" /> : <span className="ph0" style={{ background: PLATFORM[a.platform].color }}>{initials(a.name)}</span>;
}

const at = (h: string | null) => (h ? `@${h.replace(/^@/, "")}` : null);

const WAITING: PostStatus[] = ["draft", "review", "client", "changes", "failed", "partial"];
const WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

export default async function Social({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const c = await loadClient(params);
  const sp = await searchParams;
  const base = `/k/${c.id}/social`;
  const accounts = await accountsFor(c.id);
  const accById = new Map(accounts.map((a) => [a.id, a]));
  const tab = sp.tab ?? (accounts.length ? "kalender" : "konten");
  const waiting = await db.$count(schema.posts, and(eq(schema.posts.clientId, c.id), inArray(schema.posts.status, ["review", "client", "changes", "failed", "partial"])));
  const openInbox = await db.$count(schema.inbox, and(eq(schema.inbox.clientId, c.id), eq(schema.inbox.status, "open"), eq(schema.inbox.own, false)));
  const nextPosts = await db.select().from(schema.posts).where(and(eq(schema.posts.clientId, c.id), eq(schema.posts.status, "scheduled"))).orderBy(schema.posts.scheduledAt).limit(1);

  const title = openInbox ? `${openInbox} ${openInbox === 1 ? "Nachricht wartet" : "Nachrichten warten"} auf Antwort${waiting ? `, ${waiting} ${waiting === 1 ? "Beitrag braucht" : "Beiträge brauchen"} eine Freigabe` : ""}`
    : waiting ? `${waiting} ${waiting === 1 ? "Beitrag braucht" : "Beiträge brauchen"} eine Freigabe`
    : accounts.length ? "Alles beantwortet und freigegeben" : "Social-Konten verbinden";
  const text = accounts.length
    ? `${accounts.length} ${accounts.length === 1 ? "Konto" : "Konten"}: ${accounts.map((a) => `${PLATFORM[a.platform].label} ${at(a.handle) ?? a.name}`).join(", ")}.${nextPosts[0]?.scheduledAt ? ` Nächster Beitrag: ${fmtDate(nextPosts[0].scheduledAt, true)}.` : ""}`
    : "YouTube-Kanäle, Instagram-Business-Konten und Facebook-Seiten des Kunden verbinden. Danach landen Kommentare, Nachrichten und Erwähnungen hier im Posteingang.";

  return (
    <Shell clientId={c.id} crumb="Social">
      <Head title={title} text={text}>
        {accounts.some((a) => a.mode === "full") && <Link className="btn pri" href={`${base}/beitrag`}><Icon n="pen" />Neuer Beitrag</Link>}
      </Head>
      <Tabs base={base} current={tab} items={[["kalender", "Kalender"], ["freigaben", "Freigaben", waiting], ["posteingang", "Posteingang", openInbox], ["statistiken", "Statistiken"], ["konten", "Konten", accounts.length]]} />
      <div className="tabBody">
        {tab === "kalender" && await Calendar()}
        {tab === "freigaben" && await Approvals()}
        {tab === "posteingang" && await Inbox()}
        {tab === "statistiken" && await Stats()}
        {tab === "konten" && await Accounts()}
      </div>
    </Shell>
  );

  function Tags({ p }: { p: Post }) {
    const plats = [...new Set(p.accountIds.map((id) => accById.get(id)?.platform).filter(Boolean))] as (keyof typeof PLATFORM)[];
    return <>{plats.map((x) => <ChTag key={x} p={x} />)}</>;
  }
  function St({ s }: { s: PostStatus }) {
    return <span className={`st ${POST_STATUS[s][1]}`}>{POST_STATUS[s][0]}</span>;
  }

  /* ---------- Kalender ---------- */
  async function Calendar() {
    const today = dayKey(new Date());
    const mon = mondayOf(sp.woche && /^\d{4}-\d{2}-\d{2}$/.test(sp.woche) ? sp.woche : today);
    const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
    const from = new Date(`${addDays(mon, -1)}T00:00:00Z`), to = new Date(`${addDays(mon, 8)}T00:00:00Z`);
    const posts = await db.select().from(schema.posts).where(and(eq(schema.posts.clientId, c.id),
      or(and(gte(schema.posts.scheduledAt, from), lt(schema.posts.scheduledAt, to)), and(gte(schema.posts.publishedAt, from), lt(schema.posts.publishedAt, to)))))
      .orderBy(schema.posts.scheduledAt);
    const unscheduled = await db.select().from(schema.posts).where(and(eq(schema.posts.clientId, c.id), sql`${schema.posts.scheduledAt} is null`, ne(schema.posts.status, "published"))).orderBy(desc(schema.posts.updatedAt)).limit(10);
    const when = (p: Post) => p.publishedAt ?? p.scheduledAt;
    const label = (k: string) => new Date(`${k}T12:00:00Z`).toLocaleDateString("de-AT", { day: "numeric", month: "short", timeZone: "UTC" });
    if (!accounts.length) return <Panel><Empty>Zuerst unter <Link href={`${base}?tab=konten`}>Konten</Link> YouTube, Instagram oder Facebook verbinden.</Empty></Panel>;
    return (
      <>
        <div className="weeknav">
          <Link className="btn sm" href={`${base}?tab=kalender&woche=${addDays(mon, -7)}`} scroll={false} aria-label="Vorige Woche">‹</Link>
          <Link className="btn sm" href={`${base}?tab=kalender&woche=${addDays(mon, 7)}`} scroll={false} aria-label="Nächste Woche">›</Link>
          <b>{label(mon)} bis {label(addDays(mon, 6))}</b>
          {mon !== mondayOf(today) && <Link className="btn sm ghost" href={`${base}?tab=kalender`} scroll={false}>Heute</Link>}
          <span style={{ flex: 1 }} />
          {(Object.keys(PLATFORM) as (keyof typeof PLATFORM)[]).filter((p) => accounts.some((a) => a.platform === p)).map((p) => <span key={p} className="chip"><ChTag p={p} /> {PLATFORM[p].label}</span>)}
        </div>
        <div className="tw">
          <div className="cal">
            {days.map((d, i) => {
              const list = posts.filter((p) => when(p) && dayKey(when(p)!) === d);
              return (
                <div key={d} className={`day ${d === today ? "today" : d < today ? "past" : ""}`}>
                  <h3><span>{WD[i]} {label(d)}</span>{d === today && <span>Heute</span>}</h3>
                  {list.map((p) => (
                    <Link key={p.id} className="post" href={`${base}?tab=freigaben&post=${p.id}`}>
                      <span className="m"><span><Tags p={p} /></span><span>{timeOf(when(p)!)}</span></span>
                      <b>{p.title}</b>
                      <span><St s={p.status} /></span>
                    </Link>
                  ))}
                  {d >= today && <Link className="btn sm ghost" style={{ marginTop: "auto", color: "var(--ink3)" }} href={`${base}/beitrag?tag=${d}`}><Icon n="plus" />Neu</Link>}
                </div>
              );
            })}
          </div>
        </div>
        {unscheduled.length > 0 && (
          <Panel title="Ohne Termin" sub="Entwürfe ohne Veröffentlichungszeit">
            <ul className="feed">{unscheduled.map((p) => <li key={p.id} style={{ gridTemplateColumns: "auto minmax(0,1fr) auto" }}><span style={{ display: "flex", gap: 3 }}><Tags p={p} /></span><div><p><Link href={`${base}?tab=freigaben&post=${p.id}`}>{p.title}</Link></p></div><St s={p.status} /></li>)}</ul>
          </Panel>
        )}
        <p className="note">Ohne Kunden-OK geht nichts raus, wenn beim Beitrag „Kunde muss freigeben“ aktiv ist. Veröffentlicht wird automatisch zum geplanten Zeitpunkt.</p>
      </>
    );
  }

  /* ---------- Freigaben ---------- */
  async function Approvals() {
    const list = await db.select().from(schema.posts).where(and(eq(schema.posts.clientId, c.id), or(inArray(schema.posts.status, WAITING), and(eq(schema.posts.status, "scheduled"))))).orderBy(sql`${schema.posts.scheduledAt} asc nulls last`);
    const picked = sp.post ? (await db.select().from(schema.posts).where(and(eq(schema.posts.id, Number(sp.post)), eq(schema.posts.clientId, c.id))))[0] : undefined;
    const p = picked ?? list[0];
    if (!p) return <Panel><Empty>Keine Beiträge in Arbeit. <Link href={`${base}/beitrag`}>Neuen Beitrag anlegen</Link>.</Empty></Panel>;
    if (!list.some((x) => x.id === p.id)) list.unshift(p);
    const media = p.mediaIds.length ? await db.select().from(schema.media).where(inArray(schema.media.id, p.mediaIds)) : [];
    const ordered = p.mediaIds.map((id) => media.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m);
    const notes = await db.select().from(schema.postNotes).where(eq(schema.postNotes.postId, p.id)).orderBy(schema.postNotes.createdAt);
    const targets = await db.select().from(schema.postTargets).where(eq(schema.postTargets.postId, p.id));
    const steps: [string, string, string, "done" | "cur" | ""][] = [
      ["Entwurf", p.author, fmtDate(p.createdAt, true), "done"],
      ["Interne Prüfung", p.proofBy ?? "Agentur", p.proofAt ? fmtDate(p.proofAt, true) : "offen", p.proofAt ? "done" : EDITABLE.includes(p.status) ? "cur" : ""],
      ["Kunden-OK", p.needsClientApproval ? (p.clientBy ?? c.contactName ?? "Kunde") : "nicht nötig", p.clientAt ? fmtDate(p.clientAt, true) : p.status === "client" ? "wartet" : p.status === "changes" ? "Änderung gewünscht" : "", p.clientAt || (!p.needsClientApproval && p.proofAt) ? "done" : p.status === "client" || p.status === "changes" ? "cur" : ""],
      [p.status === "published" ? "Veröffentlicht" : p.status === "failed" ? "Fehlgeschlagen" : p.status === "partial" ? "Teilweise veröffentlicht" : "Geplant", p.publishedAt ? fmtDate(p.publishedAt, true) : p.scheduledAt ? fmtDate(p.scheduledAt, true) : "sofort nach Freigabe", "", p.status === "published" ? "done" : ["scheduled", "failed", "partial", "publishing"].includes(p.status) ? "cur" : ""],
    ];
    const hid = (<><input type="hidden" name="clientId" value={c.id} /><input type="hidden" name="id" value={p.id} /></>);
    const accs = p.accountIds.map((id) => accById.get(id)).filter((a): a is Account => !!a);
    return (
      <div className="appr">
        <div className="qlist" role="list">
          {list.map((x) => (
            <Link key={x.id} role="listitem" className="qitem" href={`${base}?tab=freigaben&post=${x.id}`} aria-current={x.id === p.id} scroll={false}>
              <span style={{ display: "flex", flexDirection: "column", gap: 3 }}><Tags p={x} /></span>
              <span><b>{x.title}</b><small>{x.scheduledAt ? fmtDate(x.scheduledAt, true) : "ohne Termin"}</small><br /><St s={x.status} /></span>
            </Link>
          ))}
        </div>
        <Panel title={p.title} sub={`${accs.map((a) => `${PLATFORM[a.platform].label}${a.handle ? ` ${at(a.handle)}` : ""}`).join(", ") || "kein Konto gewählt"} · von ${p.author}`}>
          <div className="proof">
            <div className="shot">
              {ordered.length ? ordered.map((m) => m.mime.startsWith("video/")
                ? <video key={m.id} src={mediaUrl(m.file)} controls preload="metadata" />
                // eslint-disable-next-line @next/next/no-img-element
                : <img key={m.id} src={mediaUrl(m.file)} alt="" />)
                : <div className="noimg">Kein Bild oder Video</div>}
            </div>
            <div>
              <p className="cap">{p.caption || <span className="note">Noch kein Text.</span>}</p>
              <div className="meta" style={{ gridTemplateColumns: "repeat(2,minmax(0,1fr))" }}>
                {accs.some((a) => a.platform === "instagram") && <div>Instagram<b>{p.igKind === "reel" ? "Reel" : p.igKind === "story" ? "Story" : ordered.length > 1 ? "Karussell" : "Beitrag"}</b></div>}
                {accs.some((a) => a.platform === "youtube") && <div>YouTube<b>{p.ytPrivacy === "public" ? "Öffentlich" : p.ytPrivacy === "unlisted" ? "Nicht gelistet" : "Privat"}</b></div>}
              </div>
              <div className="signwrap">
                <div className="signoff">{steps.map(([k, w, t, cls]) => <div key={k} className={cls}><span className="k">{k}</span><span className="w">{w}</span><span className="note">{t}</span></div>)}</div>
                {p.status === "scheduled" && <div className="stamp" aria-label="Freigegeben">OK<small>{p.clientBy?.replace(/ \(.*\)$/, "") ?? p.proofBy}</small></div>}
              </div>
              {targets.length > 0 && (
                <ul className="feed" style={{ marginBottom: 10 }}>{targets.map((t) => { const a = accById.get(t.accountId); return (
                  <li key={t.id} style={{ gridTemplateColumns: "auto minmax(0,1fr) auto" }}>{a ? <ChTag p={a.platform} /> : <span />}<div><p>{a?.name ?? "Getrenntes Konto"}</p>{t.error && <small style={{ color: "var(--red)" }}>{t.error}</small>}</div>{t.permalink ? <a className="btn sm" href={t.permalink} target="_blank" rel="noreferrer">Ansehen</a> : <span className={`chip ${t.status === "failed" ? "red" : ""}`}>{t.status === "failed" ? "Fehler" : "offen"}</span>}</li>
                ); })}</ul>
              )}
              <div className="thread">
                {notes.length ? notes.map((n) => (
                  <div key={n.id} className="cmt"><span className="me" style={n.fromClient ? { background: "var(--yel)", color: "#15171A" } : undefined}>{initials(n.author)}</span><div><small><b style={{ color: "var(--ink)" }}>{n.author}</b> · {fmtDate(n.createdAt, true)}</small><p>{n.text}</p></div></div>
                )) : <p className="note">Noch keine Kommentare. Anmerkungen des Kunden aus dem Freigabe-Link erscheinen hier.</p>}
              </div>
              <form action={S.postNote} className="compose">{hid}<input className="in" name="text" placeholder="Kommentar hinzufügen" aria-label="Kommentar hinzufügen" required /><button className="btn iconbtn" aria-label="Kommentar senden"><Icon n="send" /></button></form>
              <div className="acts">
                {EDITABLE.includes(p.status) && p.status !== "failed" && <>
                  <form action={S.postApprove}>{hid}<button className="btn pri"><Icon n="check" />{p.needsClientApproval ? "Prüfen und an Kunden senden" : "Freigeben und einplanen"}</button></form>
                  <Link className="btn" href={`${base}/beitrag?id=${p.id}`}><Icon n="pen" />Bearbeiten</Link>
                </>}
                {p.status === "client" && <>
                  <form action={S.postApprove}>{hid}<button className="btn pri"><Icon n="check" />Für den Kunden freigeben</button></form>
                  <Link className="btn" href={`/freigabe/${c.approvalToken}`} target="_blank"><Icon n="link" />Freigabe-Link</Link>
                </>}
                {["failed", "partial", "publishing"].includes(p.status) && <form action={S.postRetry}>{hid}<button className="btn pri"><Icon n="refresh" />Erneut versuchen</button></form>}
                {p.status === "failed" && <Link className="btn" href={`${base}/beitrag?id=${p.id}`}><Icon n="pen" />Bearbeiten</Link>}
                {["client", "scheduled", "changes", "failed"].includes(p.status) && <form action={S.postToDraft}>{hid}<button className="btn">Zurück in Entwurf</button></form>}
                {!["publishing", "published", "partial"].includes(p.status) && <form action={S.postDelete}>{hid}<button className="btn ghost"><Icon n="trash" />Löschen</button></form>}
              </div>
            </div>
          </div>
        </Panel>
      </div>
    );
  }

  /* ---------- Posteingang ---------- */
  async function Inbox() {
    const full = accounts.filter((a) => a.mode === "full");
    if (!full.length) return <Panel><Empty>{accounts.length ? "Für den Posteingang braucht es vollen Zugang (Partner-Zugang im Meta Business Portfolio bzw. YouTube-Login). Konten nur per Link liefern keine Nachrichten." : "Noch kein Konto verbunden."} <Link href={`${base}?tab=konten`}>Konten</Link></Empty></Panel>;
    const status = sp.status === "erledigt" ? "done" : sp.status === "alle" ? null : "open";
    const kind = ({ kommentare: "comment", nachrichten: "dm", erwaehnungen: "mention" } as const)[sp.art as "kommentare"] ?? null;
    const acc = sp.konto ? Number(sp.konto) : null;
    const conds = [eq(schema.inbox.clientId, c.id), eq(schema.inbox.own, false)];
    if (status) conds.push(eq(schema.inbox.status, status));
    if (kind) conds.push(eq(schema.inbox.kind, kind));
    if (acc) conds.push(eq(schema.inbox.accountId, acc));
    const items = await db.select().from(schema.inbox).where(and(...conds)).orderBy(desc(schema.inbox.at)).limit(80);
    const q = new URLSearchParams(Object.entries({ status: sp.status, art: sp.art, konto: sp.konto }).filter(([, v]) => v) as [string, string][]).toString();
    const link = (k: string, v: string | null) => { const u = new URLSearchParams(q); if (v) u.set(k, v); else u.delete(k); return `${base}?tab=posteingang${u.size ? `&${u}` : ""}`; };
    const sel: Item | undefined = sp.item ? (await db.select().from(schema.inbox).where(and(eq(schema.inbox.id, Number(sp.item)), eq(schema.inbox.clientId, c.id))))[0] : items[0];
    const lastSync = full.map((a) => a.lastSync?.getTime() ?? 0).reduce((a, b) => Math.max(a, b), 0);
    return (
      <>
        <div className="filters">
          {[["offen", null], ["erledigt", "erledigt"], ["alle", "alle"]].map(([l, v]) => <Link key={l} href={link("status", v)} aria-current={(sp.status ?? null) === v} scroll={false}>{l === "offen" ? "Offen" : l === "erledigt" ? "Erledigt" : "Alle"}</Link>)}
          <span style={{ width: 8 }} />
          {[["Alle Arten", null], ["Kommentare", "kommentare"], ["Nachrichten", "nachrichten"], ["Erwähnungen", "erwaehnungen"]].map(([l, v]) => <Link key={l} href={link("art", v)} aria-current={(sp.art ?? null) === v} scroll={false}>{l}</Link>)}
          <span style={{ width: 8 }} />
          {full.length > 1 && [<Link key="all" href={link("konto", null)} aria-current={!sp.konto} scroll={false}>Alle Konten</Link>, ...full.map((a) => <Link key={a.id} href={link("konto", String(a.id))} aria-current={sp.konto === String(a.id)} scroll={false}><ChTag p={a.platform} />{at(a.handle) ?? a.name}</Link>)]}
          <span className="note" style={{ marginLeft: "auto" }}>Abgleich alle 10 Minuten{lastSync ? `, zuletzt ${timeOf(new Date(lastSync))}` : ""}</span>
        </div>
        {!items.length && !sel ? <Panel><Empty>{status === "open" ? "Alles beantwortet. Neue Kommentare, Nachrichten und Erwähnungen erscheinen hier." : "Keine Einträge."}</Empty></Panel> : (
          <div className="appr">
            <div className="qlist" role="list">
              {items.map((i) => { const a = accById.get(i.accountId); return (
                <Link key={i.id} role="listitem" className={`qitem ${i.status === "open" ? "unread" : ""}`} href={`${base}?tab=posteingang${q ? `&${q}` : ""}&item=${i.id}`} aria-current={i.id === sel?.id} scroll={false}>
                  {a ? <ChTag p={a.platform} /> : <span />}
                  <span><b>{i.authorName ?? "Unbekannt"}</b><small>{i.kind === "dm" ? "Nachricht" : i.kind === "mention" ? "Erwähnung" : "Kommentar"} · {fmtDate(i.at, true)}{i.hidden ? " · ausgeblendet" : ""}</small><p>{i.text}</p></span>
                </Link>
              ); })}
            </div>
            {sel ? await Detail(sel, q) : <span />}
          </div>
        )}
      </>
    );
  }

  async function Detail(i: Item, q: string) {
    const a = accById.get(i.accountId)!;
    const thread = i.threadId ? await db.select().from(schema.inbox).where(and(eq(schema.inbox.accountId, i.accountId), eq(schema.inbox.threadId, i.threadId), i.kind === "dm" ? eq(schema.inbox.kind, "dm") : or(eq(schema.inbox.externalId, i.parentId ?? i.externalId), eq(schema.inbox.parentId, i.parentId ?? i.externalId)))).orderBy(schema.inbox.at).limit(30) : [];
    const age = Date.now() - i.at.getTime();
    const dmBlocked = i.kind === "dm" && age > 7 * 864e5 ? "Meta erlaubt Antworten auf Nachrichten nur bis 7 Tage danach. Bitte direkt in der App antworten." : undefined;
    const hid = (<><input type="hidden" name="clientId" value={c.id} /><input type="hidden" name="id" value={i.id} /><input type="hidden" name="q" value={q} /></>);
    return (
      <Panel title={i.contextTitle ?? (i.kind === "dm" ? "Nachricht" : "Kommentar")} sub={<>{PLATFORM[a.platform].label} · {at(a.handle) ?? a.name}{i.contextUrl && <> · <a href={i.contextUrl} target="_blank" rel="noreferrer">Im Netzwerk öffnen</a></>}</>}>
        {thread.length > 1 ? (
          <div className="thread" style={{ marginBottom: 14 }}>
            {thread.map((t) => (
              <div key={t.id} className={`cmt ${t.id !== i.id && !t.own ? "own" : ""}`}><span className="me" style={t.own ? { background: "var(--mag)" } : { background: "var(--paper2)", color: "var(--ink)", border: "1px solid var(--line)" }}>{initials(t.own ? a.name : t.authorName ?? "?")}</span><div><small><b style={{ color: "var(--ink)" }}>{t.own ? `${a.name} (wir)` : t.authorName}</b> · {fmtDate(t.at, true)}{t.id === i.id ? " · ausgewählt" : ""}</small><p>{t.text}</p></div></div>
            ))}
          </div>
        ) : (
          <div className="msg" style={{ marginBottom: 14 }}><div className="who"><b style={{ color: "var(--ink)" }}>{i.authorName}</b> · {fmtDate(i.at, true)}{i.hidden && <span className="chip yel">ausgeblendet</span>}</div>{i.text || <span className="note">(ohne Text)</span>}</div>
        )}
        {i.reply && <p className="note" style={{ display: "flex", gap: 6 }}><Icon n="check" />{i.repliedBy} hat am {fmtDate(i.repliedAt, true)} geantwortet: „{i.reply}“</p>}
        {i.kind === "dm" && !dmBlocked && age > 864e5 && <p className="note">Mehr als 24 Stunden alt: Die Antwort geht als persönliche Antwort eines Mitarbeiters raus (bis 7 Tage erlaubt).</p>}
        <form action={S.inboxReply} className="form" style={{ marginTop: 6 }}>{hid}<ReplyBox id={i.id} clientId={c.id} canSuggest={await geminiConfigured()} disabledReason={dmBlocked} /></form>
        <div className="acts">
          <form action={S.inboxStatus}>{hid}<input type="hidden" name="status" value={i.status === "open" ? "done" : "open"} /><button className="btn">{i.status === "open" ? <><Icon n="check" />Ohne Antwort erledigt</> : "Wieder öffnen"}</button></form>
          {i.kind === "comment" && <form action={S.inboxHide}>{hid}<input type="hidden" name="hide" value={i.hidden ? "0" : "1"} /><button className="btn ghost">{i.hidden ? "Wieder einblenden" : "Ausblenden"}</button></form>}
        </div>
      </Panel>
    );
  }

  /* ---------- Statistiken ---------- */
  async function Stats() {
    if (!accounts.length) return <Panel><Empty>Noch kein Konto verbunden.</Empty></Panel>;
    const ids = accounts.map((a) => a.id);
    const since = new Date(Date.now() - 30 * 864e5);
    const hist = await db.select().from(schema.socialDaily).where(and(inArray(schema.socialDaily.accountId, ids), gte(schema.socialDaily.day, dayKey(new Date(Date.now() - 31 * 864e5))))).orderBy(schema.socialDaily.day);
    const firstOf = (id: number) => hist.find((h) => h.accountId === id && h.followers != null)?.followers ?? null;
    const followers = accounts.reduce((s, a) => s + (a.followers ?? 0), 0);
    const startF = accounts.reduce((s, a) => s + (firstOf(a.id) ?? a.followers ?? 0), 0);
    const published = await db.select({ t: schema.postTargets, p: schema.posts }).from(schema.postTargets).innerJoin(schema.posts, eq(schema.posts.id, schema.postTargets.postId))
      .where(and(inArray(schema.postTargets.accountId, ids), eq(schema.postTargets.status, "published"), gte(schema.postTargets.publishedAt, new Date(Date.now() - 90 * 864e5)))).orderBy(desc(schema.postTargets.publishedAt));
    const last30 = published.filter((x) => x.t.publishedAt && x.t.publishedAt >= since);
    const sum = (k: string, list = last30) => list.reduce((s, x) => s + (x.t.stats[k] ?? 0), 0);
    const reach = sum("reach") + sum("views");
    const inter = sum("likes") + sum("comments") + sum("shares") + sum("saved");
    const answered = await db.$count(schema.inbox, and(eq(schema.inbox.clientId, c.id), gte(schema.inbox.repliedAt, since)));
    const sposts = await db.select().from(schema.socialPosts).where(and(inArray(schema.socialPosts.accountId, ids), gte(schema.socialPosts.at, new Date(Date.now() - 90 * 864e5)))).orderBy(desc(schema.socialPosts.at));
    const per = accounts.map((a) => {
      const own = sposts.filter((x) => x.accountId === a.id && x.at >= since);
      if (own.length) return { a, posts: own.length, inter: own.reduce((s, x) => s + (x.likes ?? 0) + (x.comments ?? 0), 0), start: firstOf(a.id) };
      const l = last30.filter((x) => x.t.accountId === a.id);
      return { a, posts: l.length, inter: l.reduce((s, x) => s + (x.t.stats.likes ?? 0) + (x.t.stats.comments ?? 0) + (x.t.stats.shares ?? 0) + (x.t.stats.saved ?? 0), 0), start: firstOf(a.id) };
    });
    const maxI = Math.max(1, ...per.map((x) => x.inter));
    const top = [...published].sort((x, y) => ((y.t.stats.views ?? y.t.stats.reach ?? 0) + (y.t.stats.likes ?? 0)) - ((x.t.stats.views ?? x.t.stats.reach ?? 0) + (x.t.stats.likes ?? 0))).slice(0, 8);
    return (
      <>
        <Figs items={[
          { label: "Follower und Abonnenten", value: fmtNum(followers, 0), delta: <span className={`d ${followers - startF >= 0 ? "up" : "dn"}`}>{followers - startF >= 0 ? "+" : ""}{fmtNum(followers - startF, 0)} <span className="vs">in 30 Tagen</span></span> },
          { label: "Veröffentlicht", value: last30.length, delta: <span className="d flat"><span className="vs">Beiträge, 30 Tage</span></span> },
          { label: "Aufrufe und Reichweite", value: reach ? fmtNum(reach, 0) : "–", delta: <span className="d flat"><span className="vs">aus GEO Offset gepostet</span></span> },
          { label: "Interaktionen", value: inter ? fmtNum(inter, 0) : "–", delta: <span className="d flat"><span className="vs">Likes, Kommentare, Teilen</span></span> },
          { label: "Beantwortet", value: answered, delta: <span className="d flat"><span className="vs">Nachrichten, 30 Tage</span></span> },
        ]} />
        <div className="grid g2">
          <Panel title="Konten" sub="Follower heute, Interaktionen der letzten 30 Tage">
            <div className="rows">{per.map(({ a, posts, inter: n, start }) => (
              <div key={a.id} className="row" style={{ gridTemplateColumns: "minmax(0,1.3fr) minmax(0,1fr) 90px" }}>
                <span className="lbl acc"><Avatar a={a} /><span style={{ minWidth: 0 }}><b style={{ display: "block", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{at(a.handle) ?? a.name}</b><small className="note">{PLATFORM[a.platform].label} · {fmtNum(a.followers ?? 0, 0)}{start != null && a.followers != null && a.followers !== start ? ` (${a.followers - start > 0 ? "+" : ""}${a.followers - start})` : ""}</small></span></span>
                <Bar pct={(n / maxI) * 100} color={PLATFORM[a.platform].color} />
                <span className="v">{fmtNum(n, 0)}<small className="note" style={{ display: "block", fontWeight: 400 }}>{posts} Beiträge</small></span>
              </div>
            ))}</div>
          </Panel>
          <Panel title="Was zählt" sub="So lesen sich die Zahlen">
            <p style={{ margin: "0 0 10px" }}>Gezählt werden Beiträge, die über GEO Offset veröffentlicht wurden. Werte werden täglich um 05:30 aktualisiert.</p>
            <p className="note">Instagram liefert Reichweite, Aufrufe, Speichern und Teilen je Beitrag. Facebook liefert Reaktionen, Kommentare und Teilen. YouTube liefert Aufrufe, Likes und Kommentare.</p>
          </Panel>
        </div>
        {sposts.length > 0 && (
          <Panel title="Letzte Instagram-Beiträge" sub="Alle Beiträge der Konten, auch nicht über GEO Offset gepostete" flush>
            <div className="tw"><table><thead><tr><th>Beitrag</th><th>Konto</th><th className="n">Likes</th><th className="n">Kommentare</th><th className="n">Interaktionsrate</th><th className="n">Datum</th></tr></thead><tbody>
              {sposts.slice(0, 15).map((x) => { const a = accById.get(x.accountId)!; const rate = a.followers ? ((x.likes ?? 0) + (x.comments ?? 0)) / a.followers * 100 : null; return (
                <tr key={x.id}><td className="kw" style={{ maxWidth: 380, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{x.permalink ? <a href={x.permalink} target="_blank" rel="noreferrer">{(x.caption ?? "Beitrag").split("\n")[0].slice(0, 70) || "Beitrag"}</a> : x.caption?.slice(0, 70)}</td><td>{at(a.handle) ?? a.name}</td><td className="n">{x.likes == null ? "verborgen" : fmtNum(x.likes, 0)}</td><td className="n">{fmtNum(x.comments ?? 0, 0)}</td><td className="n">{rate == null || x.likes == null ? "–" : `${fmtNum(rate, 2)} %`}</td><td className="n">{fmtDate(x.at)}</td></tr>
              ); })}
            </tbody></table></div>
          </Panel>
        )}
        <Panel title="Top-Beiträge" sub="Über GEO Offset veröffentlicht, letzte 90 Tage" flush>
          {top.length ? (
            <div className="tw"><table><thead><tr><th>Beitrag</th><th>Konto</th><th className="n">Aufrufe/Reichweite</th><th className="n">Likes</th><th className="n">Kommentare</th><th className="n">Datum</th></tr></thead><tbody>
              {top.map(({ t, p }) => { const a = accById.get(t.accountId)!; return (
                <tr key={t.id}><td className="kw">{t.permalink ? <a href={t.permalink} target="_blank" rel="noreferrer">{p.title}</a> : p.title}</td><td><ChTag p={a.platform} /> {at(a.handle) ?? a.name}</td><td className="n">{fmtNum(t.stats.views ?? t.stats.reach ?? 0, 0)}</td><td className="n">{fmtNum(t.stats.likes ?? 0, 0)}</td><td className="n">{fmtNum(t.stats.comments ?? 0, 0)}</td><td className="n">{fmtDate(t.publishedAt)}</td></tr>
              ); })}
            </tbody></table></div>
          ) : <Empty>Noch keine über GEO Offset veröffentlichten Beiträge.</Empty>}
        </Panel>
      </>
    );
  }

  /* ---------- Konten ---------- */
  async function Accounts() {
    const agency = await getAgency();
    const invite = await inviteFor(c.id);
    const pending = sp.pick ? await getSetting<{ clientId: number; at: number; data: string }>(`meta_pending_${sp.pick}`) : null;
    const cands = pending && pending.clientId === c.id ? unseal<NewAccount[]>(pending.data) : [];
    const taken = new Set(accounts.map((a) => `${a.platform}:${a.externalId}`));
    const syncing = accounts.some((a) => !a.lastSync);
    return (
      <>
        {syncing && <AutoRefresh every={6000} />}
        {cands.length > 0 && (
          <Panel title="Welche Konten gehören zu diesem Kunden?" sub="Aus deinem Facebook-Login">
            <form action={S.metaPick} className="form">
              <input type="hidden" name="clientId" value={c.id} /><input type="hidden" name="key" value={sp.pick} />
              <div className="pick">{cands.map((a) => { const k = `${a.platform}:${a.externalId}`; return (
                <label key={k}><input type="checkbox" name="acc" value={k} defaultChecked={taken.has(k)} /><span className="acc"><Avatar a={a} /><span><b style={{ fontWeight: 600 }}>{at(a.handle) ?? a.name}</b><small className="note" style={{ display: "block" }}>{PLATFORM[a.platform].label}{a.followers != null ? ` · ${fmtNum(a.followers, 0)} Follower` : ""}{taken.has(k) ? " · schon verbunden" : ""}</small></span></span></label>
              ); })}</div>
              <div><button className="btn pri" type="submit"><Icon n="check" />Ausgewählte verbinden</button></div>
            </form>
          </Panel>
        )}
        <div className="grid g2">
          <Panel title="Verbundene Konten" flush>
            {accounts.length ? (
              <ul className="feed" style={{ padding: "6px 18px 12px" }}>{accounts.map((a) => (
                <li key={a.id} style={{ gridTemplateColumns: "auto minmax(0,1fr) auto" }}>
                  <span className="acc"><Avatar a={a} /></span>
                  <div><p><b>{at(a.handle) ?? a.name}</b> <ChTag p={a.platform} />{a.mode === "public" && <> <span className="chip yel">Nur öffentliche Daten</span></>}</p><small>{a.status === "error" ? <span style={{ color: "var(--red)" }}>{a.lastError}</span> : a.lastSync ? `Zuletzt abgeglichen ${fmtDate(a.lastSync, true)}` : "Wird gerade abgeglichen…"}{a.followers != null ? ` · ${fmtNum(a.followers, 0)} Follower` : ""}</small></div>
                  <form action={S.accountRemove}><input type="hidden" name="clientId" value={c.id} /><input type="hidden" name="id" value={a.id} /><button className="btn sm ghost">Trennen</button></form>
                </li>
              ))}</ul>
            ) : <Empty>Noch kein Konto verbunden.</Empty>}
            {accounts.length > 0 && <form action={S.accountSync} style={{ padding: "0 18px 16px" }}><input type="hidden" name="clientId" value={c.id} /><button className="btn sm"><Icon n="refresh" />Jetzt abgleichen</button></form>}
          </Panel>
          <Panel title="Konto verbinden">
            <div className="conn">
              <div className="cn">
                <b><ChTag p="instagram" /> <ChTag p="facebook" /> Instagram und Facebook</b>
                <p>Mit deinem Facebook-Konto anmelden, das die Seite des Kunden im Business Portfolio verwaltet. Instagram muss ein Business- oder Creator-Konto sein, verknüpft mit der Facebook-Seite.</p>
                {metaConfigured() ? <a className="btn sm pri" style={{ alignSelf: "flex-start" }} href={`/api/meta/start?client=${c.id}`}>Mit Facebook verbinden</a> : <span className="note">META_APP_ID und META_APP_SECRET fehlen. Anleitung unter <Link href="/integrationen">Integrationen</Link>.</span>}
                {metaConfigured() && (
                  <details className="note">
                    <summary style={{ cursor: "pointer" }}>Login klappt nicht? Zugangstoken einfügen</summary>
                    <p>Im <a href="https://developers.facebook.com/tools/explorer/" target="_blank" rel="noreferrer">Graph API Explorer</a> deine App wählen, Benutzer-Token erzeugen und die Seite des Kunden freigeben. Den Token hier einfügen.</p>
                    <form action={S.metaTokenConnect} className="compose" style={{ marginTop: 2 }}>
                      <input type="hidden" name="clientId" value={c.id} />
                      <input className="in" name="token" type="password" autoComplete="off" placeholder="EAA…" aria-label="Zugangstoken" required />
                      <button className="btn sm" type="submit" style={{ height: 40 }}>Verbinden</button>
                    </form>
                  </details>
                )}
              </div>
              <div className="cn">
                <b><ChTag p="instagram" /> Instagram nur per Link</b>
                <p>Ohne Zugang des Kunden: Follower, Beiträge, Likes und Kommentare aus dem öffentlichen Profil. Nur für Business- und Creator-Konten.</p>
                {agency ? (
                  <form action={S.instagramByLink} className="compose" style={{ marginTop: 2 }}>
                    <input type="hidden" name="clientId" value={c.id} />
                    <input className="in" name="link" placeholder="instagram.com/kundenname" aria-label="Instagram-Profil-Link" required />
                    <button className="btn sm pri" type="submit" style={{ height: 40 }}>Hinzufügen</button>
                  </form>
                ) : <span className="note">Zuerst unter <Link href="/integrationen">Integrationen</Link> dein Agentur-Instagram als Abfragekonto verbinden.</span>}
                <p className="note">Für Reichweite, DMs, Antworten auf Kommentare und Posten braucht es den vollen Zugang oben. Dafür fügt der Kunde deine Agentur im Meta Business Portfolio als Partner hinzu, ohne Passwort.</p>
              </div>
              <div className="cn">
                <b><ChTag p="youtube" /> YouTube</b>
                <p>Mit dem Google-Konto anmelden, das den Kanal verwaltet. Bei Brand-Konten im Login den richtigen Kanal auswählen. Pro Kanal einmal verbinden.</p>
                {googleConfigured() ? <a className="btn sm pri" style={{ alignSelf: "flex-start" }} href={`/api/social/youtube?client=${c.id}`}>Mit YouTube verbinden</a> : <span className="note">Google-Zugangsdaten fehlen in der .env.</span>}
              </div>
              <div className="cn">
                <b><ChTag p="youtube" /> YouTube per Einladungslink</b>
                <p>Der Kunde öffnet den Link, meldet sich mit seinem Google-Konto an und bestätigt. Sein Kanal landet dann automatisch hier, ohne Passwort und ohne Login in GEO Offset.</p>
                {!googleConfigured() ? <span className="note">Google-Zugangsdaten fehlen in der .env.</span> : inviteValid(invite) ? (
                  <>
                    <span style={{ display: "flex", gap: 6 }}><input className="in" readOnly value={inviteUrl(invite.token)} aria-label="Einladungslink" style={{ height: 34, fontSize: 13, flex: 1, minWidth: 0 }} /><CopyButton text={inviteUrl(invite.token)} className="btn sm pri" /></span>
                    <p className="note">Gültig bis {fmtDate(new Date(invite.expiresAt))}{invite.channels.length ? ` · verbunden: ${invite.channels.map((x) => `„${x.name}“`).join(", ")}` : " · noch nicht benutzt"} · mehrere Kanäle möglich</p>
                    <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <form action={YI.ytInviteCreate}><input type="hidden" name="clientId" value={c.id} /><button className="btn sm"><Icon n="refresh" />Neuer Link</button></form>
                      <form action={YI.ytInviteRevoke}><input type="hidden" name="clientId" value={c.id} /><button className="btn sm ghost">Widerrufen</button></form>
                    </span>
                  </>
                ) : (
                  <>
                    <form action={YI.ytInviteCreate}><input type="hidden" name="clientId" value={c.id} /><button className="btn sm pri"><Icon n="link" />Einladungslink erstellen</button></form>
                    {invite && <p className="note">Der letzte Link ist abgelaufen.</p>}
                  </>
                )}
                {!inviteValid(invite) && <p className="note">Gültig {INVITE_DAYS} Tage. Google zeigt dem Kunden „App nicht überprüft“, die Seite erklärt ihm, wie er trotzdem weiterkommt.</p>}
              </div>
            </div>
            <p className="note" style={{ marginTop: 12 }}>Zugangsdaten liegen verschlüsselt auf deinem Server. Passwörter werden nie gespeichert.</p>
          </Panel>
        </div>
      </>
    );
  }
}
