import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { authUrl, tokenRequest } from "../gsc";
import { seal, unseal } from "../seal";
import { mediaPath } from "../media";
import type { Account, Comment, Published, Stats } from "./types";

export const YT_SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl https://www.googleapis.com/auth/youtube.upload openid email";
export const ytAuthUrl = (state: string) => authUrl(state, YT_SCOPE);

type Auth = { refresh_token: string };
const cache = new Map<number, { token: string; exp: number }>();

async function access(a: Account) {
  const c = cache.get(a.id);
  if (c && c.exp > Date.now() + 60_000) return c.token;
  const { refresh_token } = unseal<Auth>(a.auth);
  const j = await tokenRequest({ refresh_token, grant_type: "refresh_token" });
  cache.set(a.id, { token: j.access_token, exp: Date.now() + j.expires_in * 1000 });
  return j.access_token;
}

async function api<T>(token: string, path: string, init: RequestInit & { query?: Record<string, string> } = {}): Promise<T> {
  const u = new URL(`https://www.googleapis.com/youtube/v3${path}`);
  if (init.query) for (const [k, v] of Object.entries(init.query)) u.searchParams.set(k, v);
  const r = await fetch(u, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers } })
    .catch((e: Error) => { throw new Error(`YouTube ist gerade nicht erreichbar (${e.cause instanceof Error ? e.cause.message : e.message}).`); });
  if (r.status === 204) return {} as T;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`YouTube: ${j.error?.message ?? r.status}`);
  return j as T;
}

type Channel = { id: string; snippet: { title: string; customUrl?: string; thumbnails?: { default?: { url: string } } }; statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string } };

/** Nach dem Google-Login: Kanal ermitteln, Zugang versiegeln. */
export async function ytConnect(code: string) {
  const { exchangeCodeRaw } = await import("./google-code");
  const j = await exchangeCodeRaw(code);
  if (!j.refresh_token) throw new Error("Google hat kein Refresh-Token geliefert. Bitte unter myaccount.google.com den Zugriff entfernen und erneut verbinden.");
  const r = await api<{ items?: Channel[] }>(j.access_token, "/channels", { query: { part: "snippet,statistics", mine: "true" } });
  const ch = r.items?.[0];
  if (!ch) throw new Error("Zu diesem Google-Konto gibt es keinen YouTube-Kanal. Beim Login den richtigen Kanal (Brand-Konto) auswählen.");
  return [{
    platform: "youtube" as const, externalId: ch.id, name: ch.snippet.title, handle: ch.snippet.customUrl?.replace(/^@/, "") ?? null,
    avatar: ch.snippet.thumbnails?.default?.url ?? null, auth: seal({ refresh_token: j.refresh_token } satisfies Auth),
    followers: Number(ch.statistics?.subscriberCount ?? 0) || null, pageId: null,
  }];
}

/** Video hochladen (Resumable Upload, Datei wird gestreamt). */
export async function ytPublish(a: Account, p: { title: string; caption: string; privacy: string; media: { file: string; mime: string; size: number }[] }): Promise<Published> {
  const v = p.media.find((m) => m.mime.startsWith("video/"));
  if (!v) throw new Error("YouTube braucht ein Video.");
  const t = await access(a);
  const tags = [...p.caption.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]).slice(0, 15);
  const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: { authorization: `Bearer ${t}`, "content-type": "application/json", "x-upload-content-type": v.mime, "x-upload-content-length": String(v.size) },
    body: JSON.stringify({ snippet: { title: p.title.slice(0, 100), description: p.caption.slice(0, 5000), tags }, status: { privacyStatus: p.privacy, selfDeclaredMadeForKids: false } }),
  });
  if (!init.ok) throw new Error(`YouTube: ${(await init.json().catch(() => ({}))).error?.message ?? init.status}`);
  const loc = init.headers.get("location");
  if (!loc) throw new Error("YouTube: keine Upload-Adresse erhalten.");
  const up = await fetch(loc, {
    method: "PUT",
    headers: { "content-type": v.mime, "content-length": String(v.size) },
    body: Readable.toWeb(createReadStream(mediaPath(v.file))) as ReadableStream,
    duplex: "half",
  } as RequestInit);
  const j = await up.json().catch(() => ({}));
  if (!up.ok || !j.id) throw new Error(`YouTube-Upload: ${j.error?.message ?? up.status}`);
  return { externalId: j.id, permalink: `https://www.youtube.com/watch?v=${j.id}` };
}

type Thread = { id: string; snippet: { videoId?: string; topLevelComment: { id: string; snippet: CommentSnippet }; totalReplyCount: number }; replies?: { comments: { id: string; snippet: CommentSnippet }[] } };
type CommentSnippet = { textOriginal: string; authorDisplayName: string; authorChannelId?: { value: string }; publishedAt: string; parentId?: string; moderationStatus?: string };

/** Neueste Kommentare auf allen Videos des Kanals (1 Einheit pro Abruf). */
export async function ytComments(a: Account): Promise<Comment[]> {
  const t = await access(a);
  const r = await api<{ items?: Thread[] }>(t, "/commentThreads", { query: { part: "snippet,replies", allThreadsRelatedToChannelId: a.externalId, maxResults: "50", order: "time", textFormat: "plainText" } });
  const items = r.items ?? [];
  const vids = [...new Set(items.map((i) => i.snippet.videoId).filter(Boolean))] as string[];
  const titles = new Map<string, string>();
  if (vids.length) {
    const v = await api<{ items?: { id: string; snippet: { title: string } }[] }>(t, "/videos", { query: { part: "snippet", id: vids.join(",") } });
    for (const x of v.items ?? []) titles.set(x.id, x.snippet.title);
  }
  const out: Comment[] = [];
  const add = (id: string, s: CommentSnippet, videoId: string | undefined, parentId: string | null) => out.push({
    kind: "comment", externalId: id, threadId: videoId ?? null, parentId, replyTo: parentId ?? id,
    contextTitle: videoId ? titles.get(videoId) ?? "Video" : "Kanal", contextUrl: videoId ? `https://www.youtube.com/watch?v=${videoId}&lc=${id}` : null,
    authorName: s.authorDisplayName, authorId: s.authorChannelId?.value ?? null, own: s.authorChannelId?.value === a.externalId,
    text: s.textOriginal, at: new Date(s.publishedAt),
  });
  for (const th of items) {
    add(th.snippet.topLevelComment.id, th.snippet.topLevelComment.snippet, th.snippet.videoId, null);
    for (const rep of th.replies?.comments ?? []) add(rep.id, rep.snippet, th.snippet.videoId, th.snippet.topLevelComment.id);
  }
  return out;
}

export async function ytReply(a: Account, parentId: string, text: string) {
  const t = await access(a);
  await api(t, "/comments", { method: "POST", query: { part: "snippet" }, body: JSON.stringify({ snippet: { parentId, textOriginal: text } }) });
}

/** Kommentar ausblenden (zur Prüfung zurückhalten) oder wieder freigeben. */
export async function ytHide(a: Account, id: string, hide: boolean) {
  const t = await access(a);
  await api(t, "/comments/setModerationStatus", { method: "POST", query: { id, moderationStatus: hide ? "heldForReview" : "published" } });
}

export async function ytStats(a: Account, videoIds: string[]): Promise<Stats> {
  const t = await access(a);
  const ch = await api<{ items?: Channel[] }>(t, "/channels", { query: { part: "statistics", id: a.externalId } });
  const s = ch.items?.[0]?.statistics;
  const posts: Stats["posts"] = {};
  for (let i = 0; i < videoIds.length; i += 50) {
    const v = await api<{ items?: { id: string; statistics: Record<string, string> }[] }>(t, "/videos", { query: { part: "statistics", id: videoIds.slice(i, i + 50).join(",") } });
    for (const x of v.items ?? []) posts[x.id] = { views: Number(x.statistics.viewCount ?? 0), likes: Number(x.statistics.likeCount ?? 0), comments: Number(x.statistics.commentCount ?? 0) };
  }
  return { followers: Number(s?.subscriberCount ?? 0) || null, account: { views: Number(s?.viewCount ?? 0), videos: Number(s?.videoCount ?? 0) }, posts };
}
