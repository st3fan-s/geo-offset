import { createHash } from "node:crypto";
import { appUrl } from "../settings";
import { seal, unseal } from "../seal";
import { mediaUrl } from "../media";
import type { Account, Comment, NewAccount, Published, Stats } from "./types";

/** Meta Graph API (Facebook-Seiten und Instagram-Business-Konten über Facebook Login). */
const V = process.env.META_GRAPH_VERSION ?? "v25.0";
const G = `https://graph.facebook.com/${V}`;

export const metaConfigured = () => !!(process.env.META_APP_ID && process.env.META_APP_SECRET);
export const metaRedirect = () => `${appUrl()}/api/meta/callback`;
/** Verify-Token für den Webhook, aus SESSION_SECRET abgeleitet (muss nicht extra gesetzt werden). */
export const metaVerifyToken = () => createHash("sha256").update(`${process.env.SESSION_SECRET ?? ""}:meta-webhook`).digest("hex").slice(0, 32);

export const META_SCOPES = [
  "pages_show_list", "pages_read_engagement", "pages_manage_posts", "pages_manage_engagement", "pages_read_user_content",
  "pages_manage_metadata", "pages_messaging", "read_insights", "business_management",
  "ads_read", "instagram_basic", "instagram_content_publish", "instagram_manage_comments", "instagram_manage_messages", "instagram_manage_insights",
];

export function metaAuthUrl(state: string) {
  const u = new URL(`https://www.facebook.com/${V}/dialog/oauth`);
  const q: Record<string, string> = { client_id: process.env.META_APP_ID!, redirect_uri: metaRedirect(), state, response_type: "code" };
  // Facebook Login for Business nutzt eine Konfigurations-ID statt einzelner Berechtigungen
  if (process.env.META_CONFIG_ID) q.config_id = process.env.META_CONFIG_ID;
  else q.scope = META_SCOPES.join(",");
  u.search = new URLSearchParams(q).toString();
  return u.toString();
}

type GErr = { error?: { message: string; code?: number; error_subcode?: number; error_user_msg?: string } };

async function g<T>(path: string, token: string, opts: { method?: "GET" | "POST"; params?: Record<string, string | undefined>; json?: unknown } = {}): Promise<T> {
  const u = new URL(path.startsWith("http") ? path : `${G}${path}`);
  const params = Object.fromEntries(Object.entries(opts.params ?? {}).filter(([, v]) => v !== undefined)) as Record<string, string>;
  let body: string | undefined;
  const headers: Record<string, string> = {};
  if (opts.method === "POST") {
    if (opts.json) { body = JSON.stringify(opts.json); headers["content-type"] = "application/json"; u.searchParams.set("access_token", token); }
    else { body = new URLSearchParams({ ...params, access_token: token }).toString(); headers["content-type"] = "application/x-www-form-urlencoded"; }
  } else {
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    u.searchParams.set("access_token", token);
  }
  const r = await fetch(u, { method: opts.method ?? "GET", headers, body, signal: AbortSignal.timeout(60_000) })
    .catch((e: Error) => { throw new Error(`Meta ist gerade nicht erreichbar (${e.cause instanceof Error ? e.cause.message : e.message}). Wird beim nächsten Versuch erneut probiert.`); });
  const j = (await r.json().catch(() => ({}))) as T & GErr;
  if (!r.ok || j.error) throw new Error(`Meta: ${j.error?.error_user_msg ?? j.error?.message ?? r.status}`);
  return j;
}

/** Alle Seiten einer Liste abholen (cursor-basiert), höchstens `max` Einträge. */
async function all<T>(path: string, token: string, params: Record<string, string>, max = 200): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined;
  let r = await g<{ data: T[]; paging?: { next?: string } }>(path, token, { params });
  for (;;) {
    out.push(...r.data);
    next = r.paging?.next;
    if (!next || out.length >= max) break;
    r = await g<{ data: T[]; paging?: { next?: string } }>(next, token);
  }
  return out;
}

type Page = { id: string; name: string; access_token: string; picture?: { data?: { url: string } }; followers_count?: number; fan_count?: number; instagram_business_account?: { id: string; username: string; name?: string; profile_picture_url?: string; followers_count?: number } };

/** Agentur-Konto für öffentliche Abfragen (Business Discovery): eigenes Instagram-Business-Konto der Agentur. */
export type Agency = { igId: string; username: string; pageToken: string; userToken?: string };

/** Code → langlebiges Nutzer-Token → alle Seiten (mit dauerhaften Seiten-Tokens) und verknüpfte Instagram-Konten. */
export async function metaConnect(code: string): Promise<NewAccount[]> {
  return (await metaConnectFull(code)).accounts;
}

export async function metaConnectFull(code: string): Promise<{ accounts: NewAccount[]; userToken: string }> {
  const app = { client_id: process.env.META_APP_ID!, client_secret: process.env.META_APP_SECRET! };
  const short = await g<{ access_token: string }>("/oauth/access_token", "", { params: { ...app, redirect_uri: metaRedirect(), code } });
  return metaAccountsFromToken(short.access_token);
}

/** Aus einem Benutzer- oder Systembenutzer-Token alle Seiten und Instagram-Konten lesen. */
export async function metaAccountsFromToken(token: string): Promise<{ accounts: NewAccount[]; userToken: string }> {
  const app = { client_id: process.env.META_APP_ID!, client_secret: process.env.META_APP_SECRET! };
  // kurzlebige Benutzer-Tokens verlängern; Systembenutzer-Tokens laufen nicht ab und lassen sich nicht tauschen
  const long = await g<{ access_token: string }>("/oauth/access_token", "", { params: { ...app, grant_type: "fb_exchange_token", fb_exchange_token: token } })
    .catch(() => ({ access_token: token }));
  const pages = await all<Page>("/me/accounts", long.access_token, {
    fields: "id,name,access_token,picture{url},followers_count,fan_count,instagram_business_account{id,username,name,profile_picture_url,followers_count}", limit: "100",
  });
  const out: NewAccount[] = [];
  for (const p of pages) {
    const auth = seal({ page_token: p.access_token });
    out.push({ platform: "facebook", externalId: p.id, name: p.name, handle: null, avatar: p.picture?.data?.url ?? null, auth, followers: p.followers_count ?? p.fan_count ?? null, pageId: p.id });
    const ig = p.instagram_business_account;
    if (ig) out.push({ platform: "instagram", externalId: ig.id, name: ig.name || ig.username, handle: ig.username, avatar: ig.profile_picture_url ?? null, auth, followers: ig.followers_count ?? null, pageId: p.id });
  }
  return { accounts: out, userToken: long.access_token };
}

/** "https://www.instagram.com/hotel.xy/?hl=de", "@hotel.xy" oder "hotel.xy" → "hotel.xy" */
export function igUsername(input: string) {
  const t = input.trim();
  const m = t.match(/instagram\.com\/(?!p\/|reel\/|stories\/|explore\/)([A-Za-z0-9._]{1,30})/i) ?? t.match(/^@?([A-Za-z0-9._]{1,30})$/);
  return m ? m[1].toLowerCase() : null;
}

export type Discovered = {
  id: string; username: string; name: string | null; avatar: string | null; followers: number | null; mediaCount: number | null;
  media: { id: string; caption: string | null; permalink: string | null; mediaType: string | null; thumb: string | null; at: Date; likes: number | null; comments: number | null; views: number | null }[];
};

/** Öffentliche Daten eines anderen Business- oder Creator-Kontos über das eigene Agentur-Konto. */
export async function igDiscover(agency: Agency, username: string): Promise<Discovered> {
  const fields = `business_discovery.username(${username}){id,username,name,profile_picture_url,followers_count,media_count,media.limit(25){id,caption,permalink,media_type,media_url,thumbnail_url,timestamp,like_count,comments_count,view_count}}`;
  type BD = { business_discovery?: { id: string; username: string; name?: string; profile_picture_url?: string; followers_count?: number; media_count?: number; media?: { data: { id: string; caption?: string; permalink?: string; media_type?: string; media_url?: string; thumbnail_url?: string; timestamp: string; like_count?: number; comments_count?: number; view_count?: number }[] } } };
  const ask = async (token: string, f: string) => g<BD>(`/${agency.igId}`, token, { params: { fields: f } });
  let r: BD;
  try {
    r = await ask(agency.pageToken, fields).catch((e) => (agency.userToken ? ask(agency.userToken, fields) : Promise.reject(e)));
  } catch (e) {
    const msg = (e as Error).message;
    // view_count gibt es nicht überall: ohne erneut versuchen
    if (/view_count/i.test(msg)) r = await ask(agency.pageToken, fields.replace(",view_count", ""));
    else if (/Invalid user id|cannot be found|does not exist|\(#110\)/i.test(msg)) throw new Error(`@${username} wurde nicht gefunden oder ist kein Business-/Creator-Konto. Privat-Konten lassen sich nicht abrufen.`);
    else throw e;
  }
  const b = r.business_discovery;
  if (!b) throw new Error(`@${username}: keine öffentlichen Daten. Nur Business- und Creator-Konten sind abrufbar.`);
  return {
    id: b.id, username: b.username, name: b.name ?? null, avatar: b.profile_picture_url ?? null, followers: b.followers_count ?? null, mediaCount: b.media_count ?? null,
    media: (b.media?.data ?? []).map((m) => ({ id: m.id, caption: m.caption ?? null, permalink: m.permalink ?? null, mediaType: m.media_type ?? null, thumb: m.thumbnail_url ?? m.media_url ?? null, at: new Date(m.timestamp), likes: m.like_count ?? null, comments: m.comments_count ?? null, views: m.view_count ?? null })),
  };
}

const tok = (a: Account) => unseal<{ page_token: string }>(a.auth).page_token;

/** Webhooks für die Seite abonnieren (Kommentare, Nachrichten). Ohne Webhook wird regelmäßig abgefragt. */
export async function metaSubscribe(a: Account) {
  if (a.platform !== "facebook") return;
  await g(`/${a.externalId}/subscribed_apps`, tok(a), { method: "POST", params: { subscribed_fields: "feed,messages" } });
}

type M = { file: string; mime: string };

async function igWait(id: string, token: string) {
  for (let i = 0; i < 90; i++) {
    const s = await g<{ status_code?: string; status?: string }>(`/${id}`, token, { params: { fields: "status_code,status" } });
    if (s.status_code === "FINISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`Instagram konnte die Datei nicht verarbeiten (${s.status ?? s.status_code}). Video: MP4/H.264, max. 15 Min.; Bilder: JPG.`);
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error("Instagram verarbeitet das Video zu lange. Bitte später erneut versuchen.");
}

export async function igPublish(a: Account, p: { caption: string; kind: "feed" | "reel" | "story"; media: M[] }): Promise<Published> {
  const t = tok(a);
  if (!p.media.length) throw new Error("Instagram braucht mindestens ein Bild oder Video.");
  const item = (m: M, extra: Record<string, string> = {}) => m.mime.startsWith("video/")
    ? { media_type: extra.media_type ?? "VIDEO", video_url: mediaUrl(m.file), ...extra }
    : { image_url: mediaUrl(m.file), ...extra };
  let creation: string;
  if (p.kind === "story") {
    const m = p.media[0];
    creation = (await g<{ id: string }>(`/${a.externalId}/media`, t, { method: "POST", params: { ...item(m), media_type: "STORIES" } })).id;
  } else if (p.media.length > 1) {
    const children: string[] = [];
    for (const m of p.media.slice(0, 10)) {
      const c = (await g<{ id: string }>(`/${a.externalId}/media`, t, { method: "POST", params: { ...item(m), is_carousel_item: "true" } })).id;
      if (m.mime.startsWith("video/")) await igWait(c, t);
      children.push(c);
    }
    creation = (await g<{ id: string }>(`/${a.externalId}/media`, t, { method: "POST", params: { media_type: "CAROUSEL", children: children.join(","), caption: p.caption } })).id;
  } else {
    const m = p.media[0];
    const video = m.mime.startsWith("video/");
    creation = (await g<{ id: string }>(`/${a.externalId}/media`, t, { method: "POST", params: video ? { media_type: "REELS", video_url: mediaUrl(m.file), caption: p.caption, share_to_feed: "true" } : { image_url: mediaUrl(m.file), caption: p.caption } })).id;
  }
  await igWait(creation, t);
  const pub = await g<{ id: string }>(`/${a.externalId}/media_publish`, t, { method: "POST", params: { creation_id: creation } });
  const info = await g<{ permalink?: string }>(`/${pub.id}`, t, { params: { fields: "permalink" } }).catch(() => ({ permalink: undefined }));
  return { externalId: pub.id, permalink: info.permalink ?? null };
}

export async function fbPublish(a: Account, p: { title: string; caption: string; media: M[] }): Promise<Published> {
  const t = tok(a);
  let id: string;
  const video = p.media.find((m) => m.mime.startsWith("video/"));
  if (video) {
    id = (await g<{ id: string }>(`/${a.externalId}/videos`, t, { method: "POST", params: { file_url: mediaUrl(video.file), description: p.caption, title: p.title } })).id;
  } else if (p.media.length === 1) {
    const r = await g<{ id: string; post_id?: string }>(`/${a.externalId}/photos`, t, { method: "POST", params: { url: mediaUrl(p.media[0].file), caption: p.caption } });
    id = r.post_id ?? r.id;
  } else if (p.media.length > 1) {
    const ids: string[] = [];
    for (const m of p.media.slice(0, 10)) ids.push((await g<{ id: string }>(`/${a.externalId}/photos`, t, { method: "POST", params: { url: mediaUrl(m.file), published: "false" } })).id);
    const params: Record<string, string> = { message: p.caption };
    ids.forEach((x, i) => { params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: x }); });
    id = (await g<{ id: string }>(`/${a.externalId}/feed`, t, { method: "POST", params })).id;
  } else {
    id = (await g<{ id: string }>(`/${a.externalId}/feed`, t, { method: "POST", params: { message: p.caption } })).id;
  }
  const info = await g<{ permalink_url?: string }>(`/${id}`, t, { params: { fields: "permalink_url" } }).catch(() => ({ permalink_url: undefined }));
  return { externalId: id, permalink: info.permalink_url ?? null };
}

/* ---------- Posteingang ---------- */

type IgC = { id: string; text: string; username?: string; timestamp: string; hidden?: boolean; from?: { id: string; username: string } };
type Msg = { id: string; message?: string; created_time: string; from?: { id: string; name?: string; username?: string } };
type Conv = { id: string; updated_time: string; participants?: { data: { id: string; name?: string; username?: string }[] }; messages?: { data: Msg[] } };

export async function igInbox(a: Account): Promise<Comment[]> {
  const t = tok(a);
  const out: Comment[] = [];
  const media = await g<{ data: { id: string; caption?: string; permalink: string; timestamp: string; comments_count?: number }[] }>(`/${a.externalId}/media`, t, { params: { fields: "id,caption,permalink,timestamp,comments_count", limit: "15" } });
  for (const m of media.data) {
    if (!m.comments_count) continue;
    const title = (m.caption ?? "Beitrag").split("\n")[0].slice(0, 80);
    const cs = await g<{ data: (IgC & { replies?: { data: IgC[] } })[] }>(`/${m.id}/comments`, t, { params: { fields: "id,text,username,timestamp,hidden,from{id,username},replies{id,text,username,timestamp,from{id,username}}", limit: "50" } });
    for (const c of cs.data) {
      const push = (x: IgC, parent: string | null) => out.push({
        kind: "comment", externalId: x.id, threadId: m.id, parentId: parent, replyTo: parent ?? x.id, contextTitle: title, contextUrl: m.permalink,
        authorName: x.username ?? x.from?.username ?? null, authorId: x.from?.id ?? null, own: x.from?.id === a.externalId || x.username === a.handle,
        text: x.text, at: new Date(x.timestamp), hidden: x.hidden,
      });
      push(c, null);
      for (const r of c.replies?.data ?? []) push(r, c.id);
    }
  }
  // Beiträge anderer, in denen das Konto markiert wurde
  const tags = await g<{ data: { id: string; caption?: string; permalink?: string; username?: string; timestamp: string }[] }>(`/${a.externalId}/tags`, t, { params: { fields: "id,caption,permalink,username,timestamp", limit: "25" } }).catch(() => ({ data: [] }));
  for (const m of tags.data) out.push({ kind: "mention", externalId: m.id, threadId: m.id, parentId: null, replyTo: m.id, contextTitle: `Markierung von @${m.username ?? "?"}`, contextUrl: m.permalink ?? null, authorName: m.username ?? null, authorId: null, own: false, text: m.caption ?? "", at: new Date(m.timestamp) });
  if (a.pageId) out.push(...(await dms(a, t, "instagram")));
  return out;
}

export async function fbInbox(a: Account): Promise<Comment[]> {
  const t = tok(a);
  const out: Comment[] = [];
  type FbC = { id: string; message: string; created_time: string; from?: { id: string; name: string }; is_hidden?: boolean };
  const posts = await g<{ data: { id: string; message?: string; permalink_url?: string; comments?: { data: (FbC & { comments?: { data: FbC[] } })[] } }[] }>(`/${a.externalId}/published_posts`, t, {
    params: { fields: "id,message,permalink_url,comments.limit(50).order(reverse_chronological){id,message,created_time,from{id,name},is_hidden,comments{id,message,created_time,from{id,name}}}", limit: "15" },
  });
  for (const p of posts.data) {
    const title = (p.message ?? "Beitrag").split("\n")[0].slice(0, 80);
    for (const c of p.comments?.data ?? []) {
      const push = (x: FbC, parent: string | null) => out.push({
        kind: "comment", externalId: x.id, threadId: p.id, parentId: parent, replyTo: x.id, contextTitle: title, contextUrl: p.permalink_url ?? null,
        authorName: x.from?.name ?? "Facebook-Nutzer", authorId: x.from?.id ?? null, own: x.from?.id === a.externalId, text: x.message, at: new Date(x.created_time), hidden: x.is_hidden,
      });
      push(c, null);
      for (const r of c.comments?.data ?? []) push(r, c.id);
    }
  }
  out.push(...(await dms(a, t, "messenger")));
  return out;
}

async function dms(a: Account, t: string, platform: "instagram" | "messenger"): Promise<Comment[]> {
  const out: Comment[] = [];
  const convs = await g<{ data: Conv[] }>(`/${a.pageId}/conversations`, t, {
    params: { platform, fields: "id,updated_time,participants,messages.limit(10){id,message,created_time,from{id,name,username}}", limit: "20" },
  }).catch((e) => { if (/permission|capability|\(#3\)|\(#10\)|\(#200\)/i.test((e as Error).message)) return { data: [] as Conv[] }; throw e; });
  const ownIds = new Set([a.externalId, a.pageId]);
  for (const c of convs.data) {
    const other = c.participants?.data.find((p) => !ownIds.has(p.id));
    for (const m of c.messages?.data ?? []) {
      if (!m.message) continue;
      const own = !!m.from && ownIds.has(m.from.id);
      out.push({
        kind: "dm", externalId: m.id, threadId: c.id, parentId: null, replyTo: other?.id ?? null,
        contextTitle: `Nachricht${other ? ` mit ${other.username ? `@${other.username}` : other.name ?? ""}` : ""}`, contextUrl: null,
        authorName: own ? a.name : (m.from?.username ? `@${m.from.username}` : m.from?.name ?? other?.name ?? null), authorId: m.from?.id ?? null, own, text: m.message, at: new Date(m.created_time),
      });
    }
  }
  return out;
}

export async function metaReply(a: Account, item: { kind: string; replyTo: string | null; threadId: string | null; at: Date }, text: string) {
  const t = tok(a);
  if (!item.replyTo) throw new Error("Auf diese Nachricht kann nicht geantwortet werden.");
  if (item.kind === "dm") {
    const age = Date.now() - item.at.getTime();
    if (age > 7 * 864e5) throw new Error("Meta erlaubt Antworten auf Direktnachrichten nur bis 7 Tage nach der letzten Nachricht.");
    const tag = age > 864e5 ? { messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT" } : { messaging_type: "RESPONSE" };
    await g(`/${a.pageId}/messages`, t, { method: "POST", json: { recipient: { id: item.replyTo }, message: { text }, ...tag } });
  } else if (item.kind === "mention") {
    await g(`/${a.externalId}/mentions`, t, { method: "POST", params: { media_id: item.replyTo, message: text } });
  } else if (a.platform === "instagram") {
    await g(`/${item.replyTo}/replies`, t, { method: "POST", params: { message: text } });
  } else {
    await g(`/${item.replyTo}/comments`, t, { method: "POST", params: { message: text } });
  }
}

export async function metaHide(a: Account, commentId: string, hide: boolean) {
  await g(`/${commentId}`, tok(a), { method: "POST", params: a.platform === "instagram" ? { hide: String(hide) } : { is_hidden: String(hide) } });
}

/* ---------- Statistiken ---------- */

export async function metaStats(a: Account, postIds: string[]): Promise<Stats> {
  const t = tok(a);
  const posts: Stats["posts"] = {};
  if (a.platform === "instagram") {
    const me = await g<{ followers_count?: number; media_count?: number }>(`/${a.externalId}`, t, { params: { fields: "followers_count,media_count" } });
    for (const id of postIds.slice(0, 40)) {
      const base = await g<{ like_count?: number; comments_count?: number }>(`/${id}`, t, { params: { fields: "like_count,comments_count" } }).catch(() => ({} as { like_count?: number; comments_count?: number }));
      const s: Record<string, number> = { likes: base.like_count ?? 0, comments: base.comments_count ?? 0 };
      const ins = await g<{ data: { name: string; values?: { value: number }[]; total_value?: { value: number } }[] }>(`/${id}/insights`, t, { params: { metric: "reach,views,saved,shares" } }).catch(() => ({ data: [] }));
      for (const m of ins.data) s[m.name] = m.total_value?.value ?? m.values?.[0]?.value ?? 0;
      posts[id] = s;
    }
    return { followers: me.followers_count ?? null, account: { posts: me.media_count ?? 0 }, posts };
  }
  const me = await g<{ followers_count?: number; fan_count?: number }>(`/${a.externalId}`, t, { params: { fields: "followers_count,fan_count" } });
  for (const id of postIds.slice(0, 40)) {
    const p = await g<{ reactions?: { summary?: { total_count: number } }; comments?: { summary?: { total_count: number } }; shares?: { count: number } }>(`/${id}`, t, { params: { fields: "reactions.summary(true).limit(0),comments.summary(true).limit(0),shares" } }).catch(() => null);
    if (p) posts[id] = { likes: p.reactions?.summary?.total_count ?? 0, comments: p.comments?.summary?.total_count ?? 0, shares: p.shares?.count ?? 0 };
  }
  return { followers: me.followers_count ?? me.fan_count ?? null, account: {}, posts };
}

/** Letzte Beiträge eines voll verbundenen Instagram-Kontos mit Likes und Kommentaren. */
export async function igRecentMedia(a: Account): Promise<Discovered["media"]> {
  const r = await g<{ data: { id: string; caption?: string; permalink?: string; media_type?: string; media_url?: string; thumbnail_url?: string; timestamp: string; like_count?: number; comments_count?: number }[] }>(`/${a.externalId}/media`, tok(a), { params: { fields: "id,caption,permalink,media_type,media_url,thumbnail_url,timestamp,like_count,comments_count", limit: "25" } });
  return r.data.map((m) => ({ id: m.id, caption: m.caption ?? null, permalink: m.permalink ?? null, mediaType: m.media_type ?? null, thumb: m.thumbnail_url ?? m.media_url ?? null, at: new Date(m.timestamp), likes: m.like_count ?? null, comments: m.comments_count ?? null, views: null }));
}
