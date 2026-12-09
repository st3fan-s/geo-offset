import { and, eq, inArray, lt, desc, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Platform, PostStatus } from "@/db/schema";
import { enqueue } from "../queue";
import { draftJson, Type } from "../gemini";
import { ytComments, ytHide, ytPublish, ytReply, ytStats } from "./youtube";
import { fbInbox, fbPublish, igInbox, igPublish, metaHide, metaReply, metaStats, metaSubscribe, igDiscover, igUsername, igRecentMedia, type Agency, type Discovered } from "./meta";
import { getSetting, setSetting } from "../settings";
import { seal, unseal } from "../seal";
import type { Account, Comment, NewAccount } from "./types";

export type { Account } from "./types";

export const PLATFORM: Record<Platform, { label: string; short: string; color: string }> = {
  instagram: { label: "Instagram", short: "Ig", color: "#C0185A" },
  facebook: { label: "Facebook", short: "Fb", color: "#2F5BD3" },
  youtube: { label: "YouTube", short: "Yt", color: "#D32F2F" },
};

export const POST_STATUS: Record<PostStatus, [string, string]> = {
  draft: ["Entwurf", "Draft"], review: ["Interne Prüfung", "Review"], client: ["Beim Kunden", "Client"], changes: ["Änderung gewünscht", "Client"],
  scheduled: ["Geplant", "Scheduled"], publishing: ["Wird veröffentlicht", "Scheduled"], published: ["Veröffentlicht", "Published"],
  partial: ["Teilweise veröffentlicht", "Client"], failed: ["Fehlgeschlagen", "Failed"],
};

export const EDITABLE: PostStatus[] = ["draft", "review", "changes", "failed"];

/* ---------- Konten ---------- */

export async function saveAccounts(clientId: number, list: NewAccount[]) {
  for (const a of list) {
    const [row] = await db.insert(schema.socialAccounts).values({ clientId, ...a })
      .onConflictDoUpdate({ target: [schema.socialAccounts.clientId, schema.socialAccounts.platform, schema.socialAccounts.externalId], set: { name: a.name, handle: a.handle, avatar: a.avatar, auth: a.auth, followers: a.followers, pageId: a.pageId, status: "ok", lastError: null } })
      .returning();
    if (row.platform === "facebook") await metaSubscribe(row).catch((e) => console.warn("Webhook-Abo:", (e as Error).message));
    await enqueue("socialSync", { accountId: row.id, first: true });
    await enqueue("socialStats", { accountId: row.id });
  }
}

export const accountsFor = (clientId: number) => db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.clientId, clientId)).orderBy(schema.socialAccounts.platform, schema.socialAccounts.name);

async function account(id: number) {
  const [a] = await db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.id, id));
  if (!a) throw new Error("Konto nicht gefunden.");
  return a;
}

async function markError(a: Account, e: unknown) {
  const msg = (e as Error).message;
  await db.update(schema.socialAccounts).set({ status: "error", lastError: msg }).where(eq(schema.socialAccounts.id, a.id));
  return msg;
}

/* ---------- Instagram per Link (nur öffentliche Daten) ---------- */

export async function getAgency(): Promise<Agency | null> {
  const s = await getSetting<{ data: string }>("meta_agency");
  return s ? unseal<Agency>(s.data) : null;
}
export const setAgency = (a: Agency) => setSetting("meta_agency", { data: seal(a), username: a.username });

async function storeDiscovered(accountId: number, d: Discovered) {
  for (const m of d.media) {
    await db.insert(schema.socialPosts).values({ accountId, externalId: m.id, caption: m.caption, permalink: m.permalink, mediaType: m.mediaType, thumb: m.thumb, at: m.at, likes: m.likes, comments: m.comments, views: m.views })
      .onConflictDoUpdate({ target: [schema.socialPosts.accountId, schema.socialPosts.externalId], set: { caption: m.caption, thumb: m.thumb, likes: m.likes, comments: m.comments, views: m.views, updatedAt: new Date() } });
  }
  const day = new Date().toISOString().slice(0, 10);
  await db.insert(schema.socialDaily).values({ accountId, day, followers: d.followers, metrics: { posts: d.mediaCount ?? 0 } })
    .onConflictDoUpdate({ target: [schema.socialDaily.accountId, schema.socialDaily.day], set: { followers: d.followers, metrics: { posts: d.mediaCount ?? 0 } } });
}

/** Kunden-Instagram nur über den Profil-Link beobachten (Follower, Beiträge, Likes, Kommentare). */
export async function addPublicInstagram(clientId: number, input: string) {
  const username = igUsername(input);
  if (!username) throw new Error("Das sieht nicht nach einem Instagram-Profil aus. Beispiel: https://www.instagram.com/hotelname/");
  const agency = await getAgency();
  if (!agency) throw new Error("Zuerst unter Integrationen das eigene Instagram-Business-Konto der Agentur als Abfragekonto verbinden.");
  const d = await igDiscover(agency, username);
  const [existing] = await db.select().from(schema.socialAccounts).where(and(eq(schema.socialAccounts.clientId, clientId), eq(schema.socialAccounts.platform, "instagram"), eq(schema.socialAccounts.externalId, d.id)));
  if (existing?.mode === "full") throw new Error(`@${d.username} ist schon mit vollem Zugang verbunden.`);
  const [row] = await db.insert(schema.socialAccounts).values({ clientId, platform: "instagram", mode: "public", externalId: d.id, name: d.name || d.username, handle: d.username, avatar: d.avatar, auth: seal({ username: d.username }), followers: d.followers, lastSync: new Date() })
    .onConflictDoUpdate({ target: [schema.socialAccounts.clientId, schema.socialAccounts.platform, schema.socialAccounts.externalId], set: { name: d.name || d.username, handle: d.username, avatar: d.avatar, followers: d.followers, lastSync: new Date(), status: "ok", lastError: null } })
    .returning();
  await storeDiscovered(row.id, d);
  return d;
}

async function refreshPublic(a: Account) {
  const agency = await getAgency();
  if (!agency) throw new Error("Agentur-Instagram als Abfragekonto fehlt (Integrationen).");
  const { username } = unseal<{ username: string }>(a.auth);
  const d = await igDiscover(agency, username);
  await storeDiscovered(a.id, d);
  await db.update(schema.socialAccounts).set({ followers: d.followers, avatar: d.avatar, name: d.name || d.username, lastSync: new Date(), status: "ok", lastError: null }).where(eq(schema.socialAccounts.id, a.id));
}

/* ---------- Posteingang ---------- */

/** Holt Kommentare, Nachrichten und Erwähnungen eines Kontos und legt neue im Posteingang ab. */
export async function syncInbox(accountId: number, first = false) {
  const a = await account(accountId);
  if (a.mode === "public") {
    // Öffentliche Daten höchstens stündlich (Abfragelimit des Agentur-Kontos schonen)
    if (!first && a.lastSync && Date.now() - a.lastSync.getTime() < 55 * 60_000) return 0;
    try { await refreshPublic(a); } catch (e) { await markError(a, e); throw e; }
    return 0;
  }
  let items: Comment[];
  try {
    items = a.platform === "youtube" ? await ytComments(a) : a.platform === "instagram" ? await igInbox(a) : await fbInbox(a);
  } catch (e) {
    await markError(a, e);
    throw e;
  }
  const old = Date.now() - 14 * 864e5;
  let fresh = 0;
  for (const i of items) {
    const done = i.own || first || i.at.getTime() < old;
    const r = await db.insert(schema.inbox).values({
      clientId: a.clientId, accountId: a.id, kind: i.kind, externalId: i.externalId, threadId: i.threadId, parentId: i.parentId, replyTo: i.replyTo,
      contextTitle: i.contextTitle, contextUrl: i.contextUrl, authorName: i.authorName, authorId: i.authorId, own: i.own, text: i.text, at: i.at,
      hidden: i.hidden ?? false, status: done ? "done" : "open",
    }).onConflictDoUpdate({ target: [schema.inbox.accountId, schema.inbox.kind, schema.inbox.externalId], set: { text: i.text, hidden: i.hidden ?? false, contextTitle: i.contextTitle } })
      .returning({ inserted: sql<boolean>`(xmax = 0)` });
    if (r[0]?.inserted && !done) fresh++;
  }
  // Erledigt, wenn schon geantwortet wurde (auch direkt in der App)
  const ownReplies = items.filter((i) => i.own && i.kind === "comment" && i.parentId).map((i) => i.parentId!) ;
  if (ownReplies.length) await db.update(schema.inbox).set({ status: "done" }).where(and(eq(schema.inbox.accountId, a.id), inArray(schema.inbox.externalId, ownReplies)));
  const lastOwn = new Map<string, number>();
  for (const i of items) if (i.kind === "dm" && i.own && i.threadId) lastOwn.set(i.threadId, Math.max(lastOwn.get(i.threadId) ?? 0, i.at.getTime()));
  for (const [thread, t] of lastOwn) await db.update(schema.inbox).set({ status: "done" }).where(and(eq(schema.inbox.accountId, a.id), eq(schema.inbox.threadId, thread), eq(schema.inbox.kind, "dm"), lt(schema.inbox.at, new Date(t + 1000))));
  await db.update(schema.socialAccounts).set({ lastSync: new Date(), status: "ok", lastError: null }).where(eq(schema.socialAccounts.id, a.id));
  return fresh;
}

export async function replyTo(inboxId: number, text: string, by: string) {
  const [i] = await db.select().from(schema.inbox).where(eq(schema.inbox.id, inboxId));
  if (!i) throw new Error("Nachricht nicht gefunden.");
  const a = await account(i.accountId);
  if (a.platform === "youtube") await ytReply(a, i.parentId ?? i.externalId, text);
  else await metaReply(a, i, text);
  await db.update(schema.inbox).set({ status: "done", reply: text, repliedAt: new Date(), repliedBy: by }).where(eq(schema.inbox.id, i.id));
  await enqueue("socialSync", { accountId: a.id }, { delay: 15_000 });
}

export async function setHidden(inboxId: number, hide: boolean) {
  const [i] = await db.select().from(schema.inbox).where(eq(schema.inbox.id, inboxId));
  if (!i || i.kind !== "comment") throw new Error("Nur Kommentare lassen sich ausblenden.");
  const a = await account(i.accountId);
  if (a.platform === "youtube") await ytHide(a, i.externalId, hide);
  else await metaHide(a, i.externalId, hide);
  await db.update(schema.inbox).set({ hidden: hide, status: hide ? "done" : i.status }).where(eq(schema.inbox.id, i.id));
}

/** Antwortvorschlag mit Gemini, auf Basis des Faktenblatts. */
export async function suggestReply(inboxId: number) {
  const [i] = await db.select().from(schema.inbox).where(eq(schema.inbox.id, inboxId));
  if (!i) throw new Error("Nachricht nicht gefunden.");
  const [c] = await db.select().from(schema.clients).where(eq(schema.clients.id, i.clientId));
  const facts = await db.select().from(schema.facts).where(and(eq(schema.facts.clientId, i.clientId), eq(schema.facts.status, "confirmed")));
  const thread = i.threadId ? await db.select().from(schema.inbox).where(and(eq(schema.inbox.accountId, i.accountId), eq(schema.inbox.threadId, i.threadId))).orderBy(desc(schema.inbox.at)).limit(8) : [];
  const r = await draftJson<{ reply: string }>(
    `Du betreust die Social-Media-Kanäle von „${c.name}“ (${c.domain}). Schreibe eine kurze, freundliche Antwort auf diese ${i.kind === "dm" ? "Direktnachricht" : "Nachricht"}.
Sprache: dieselbe wie die Nachricht. Höchstens 3 Sätze, kein Hashtag, keine Floskel wie „Vielen Dank für Ihre Nachricht“. Erfinde keine Fakten: nutze nur das Faktenblatt. Wenn du etwas nicht weißt, biete an, per Nachricht oder Telefon weiterzuhelfen. Preise, Buchungen und Beschwerden nicht verbindlich zusagen.
Faktenblatt:\n${facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "(leer)"}
Zusammenhang: ${i.contextTitle ?? ""}
${thread.length > 1 ? `Bisheriger Verlauf (neueste zuerst):\n${thread.map((t) => `${t.own ? "Wir" : t.authorName ?? "Kunde"}: ${t.text}`).join("\n")}\n` : ""}Nachricht von ${i.authorName ?? "Nutzer"}: „${i.text}“`,
    { type: Type.OBJECT, properties: { reply: { type: Type.STRING } }, required: ["reply"] },
  );
  return r.reply.trim();
}

export const openInboxCount = (clientId: number) => db.$count(schema.inbox, and(eq(schema.inbox.clientId, clientId), eq(schema.inbox.status, "open"), eq(schema.inbox.own, false)));

/* ---------- Veröffentlichen ---------- */

/** Plant den Veröffentlichungs-Job. Mehrfaches Planen ist unschädlich: der Job prüft Status und Zeit. */
export async function schedulePublish(postId: number, at: Date | null) {
  const delay = Math.max(0, (at?.getTime() ?? Date.now()) - Date.now());
  await enqueue("publish", { postId }, { delay, jobId: `publish-${postId}-${at?.getTime() ?? Date.now()}` });
}

export async function publishPost(postId: number) {
  const [p] = await db.select().from(schema.posts).where(eq(schema.posts.id, postId));
  if (!p || p.status !== "scheduled") return;
  if (p.scheduledAt && p.scheduledAt.getTime() > Date.now() + 60_000) return; // wurde verschoben
  await db.update(schema.posts).set({ status: "publishing", updatedAt: new Date() }).where(eq(schema.posts.id, p.id));
  const media = p.mediaIds.length ? await db.select().from(schema.media).where(inArray(schema.media.id, p.mediaIds)) : [];
  const ordered = p.mediaIds.map((id) => media.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m);
  const accounts = p.accountIds.length ? await db.select().from(schema.socialAccounts).where(inArray(schema.socialAccounts.id, p.accountIds)) : [];
  let ok = 0, fail = 0;
  for (const a of accounts) {
    const [existing] = await db.select().from(schema.postTargets).where(and(eq(schema.postTargets.postId, p.id), eq(schema.postTargets.accountId, a.id)));
    if (existing?.status === "published") { ok++; continue; }
    try {
      const r = a.platform === "youtube" ? await ytPublish(a, { title: p.title, caption: p.caption, privacy: p.ytPrivacy, media: ordered })
        : a.platform === "instagram" ? await igPublish(a, { caption: p.caption, kind: p.igKind, media: ordered })
        : await fbPublish(a, { title: p.title, caption: p.caption, media: ordered });
      await db.insert(schema.postTargets).values({ postId: p.id, accountId: a.id, status: "published", externalId: r.externalId, permalink: r.permalink, publishedAt: new Date() })
        .onConflictDoUpdate({ target: [schema.postTargets.postId, schema.postTargets.accountId], set: { status: "published", externalId: r.externalId, permalink: r.permalink, error: null, publishedAt: new Date() } });
      ok++;
    } catch (e) {
      const msg = (e as Error).message;
      await db.insert(schema.postTargets).values({ postId: p.id, accountId: a.id, status: "failed", error: msg })
        .onConflictDoUpdate({ target: [schema.postTargets.postId, schema.postTargets.accountId], set: { status: "failed", error: msg } });
      fail++;
    }
  }
  const status: PostStatus = fail === 0 ? "published" : ok === 0 ? "failed" : "partial";
  await db.update(schema.posts).set({ status, publishedAt: ok ? new Date() : null, updatedAt: new Date() }).where(eq(schema.posts.id, p.id));
  if (fail) await db.insert(schema.postNotes).values({ postId: p.id, author: "GEO Offset", text: `${fail} von ${accounts.length} Konten fehlgeschlagen. Details beim Beitrag, „Erneut versuchen“ veröffentlicht nur die fehlgeschlagenen.` });
}

/* ---------- Statistiken ---------- */

export async function syncStats(accountId: number) {
  const a = await account(accountId);
  if (a.mode === "public") {
    try { await refreshPublic(a); } catch (e) { await markError(a, e); throw e; }
    return;
  }
  if (a.platform === "instagram") {
    const recent = await igRecentMedia(a).catch(() => []);
    for (const m of recent) await db.insert(schema.socialPosts).values({ accountId: a.id, externalId: m.id, caption: m.caption, permalink: m.permalink, mediaType: m.mediaType, thumb: m.thumb, at: m.at, likes: m.likes, comments: m.comments, views: m.views })
      .onConflictDoUpdate({ target: [schema.socialPosts.accountId, schema.socialPosts.externalId], set: { caption: m.caption, thumb: m.thumb, likes: m.likes, comments: m.comments, updatedAt: new Date() } });
  }
  const targets = await db.select().from(schema.postTargets).where(and(eq(schema.postTargets.accountId, a.id), eq(schema.postTargets.status, "published"), sql`${schema.postTargets.publishedAt} > now() - interval '90 days'`));
  const ids = targets.map((t) => t.externalId).filter((x): x is string => !!x);
  let s;
  try {
    s = a.platform === "youtube" ? await ytStats(a, ids) : await metaStats(a, ids);
  } catch (e) {
    await markError(a, e);
    throw e;
  }
  const day = new Date().toISOString().slice(0, 10);
  await db.insert(schema.socialDaily).values({ accountId: a.id, day, followers: s.followers, metrics: s.account })
    .onConflictDoUpdate({ target: [schema.socialDaily.accountId, schema.socialDaily.day], set: { followers: s.followers, metrics: s.account } });
  if (s.followers != null) await db.update(schema.socialAccounts).set({ followers: s.followers }).where(eq(schema.socialAccounts.id, a.id));
  for (const t of targets) if (t.externalId && s.posts[t.externalId]) await db.update(schema.postTargets).set({ stats: s.posts[t.externalId], statsAt: new Date() }).where(eq(schema.postTargets.id, t.id));
}
