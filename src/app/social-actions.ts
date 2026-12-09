"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { PostStatus } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { deleteSetting, getSetting } from "@/lib/settings";
import { seal, unseal } from "@/lib/seal";
import { metaAccountsFromToken } from "@/lib/social/meta";
import { setSetting } from "@/lib/settings";
import { token as rand } from "@/lib/tokens";
import { redirect as rd } from "next/navigation";
import { enqueue } from "@/lib/queue";
import { geminiConfigured } from "@/lib/gemini";
import { fromLocalInput } from "@/lib/time";
import { EDITABLE, replyTo, saveAccounts, schedulePublish, setHidden, suggestReply, addPublicInstagram, setAgency } from "@/lib/social";
import type { NewAccount } from "@/lib/social/types";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const n = (fd: FormData, k: string) => Number(fd.get(k));
const go = (path: string, msg: string, err = false): never => redirect(`${path}${path.includes("?") ? "&" : "?"}${err ? "err" : "ok"}=${encodeURIComponent(msg)}`);

async function run(path: string, fn: (user: { name: string }) => Promise<string | void>) {
  const user = await requireUser();
  let msg: string | void = undefined;
  try {
    msg = await fn(user);
  } catch (e) {
    go(path, (e as Error).message, true);
  }
  revalidatePath("/", "layout");
  if (msg) go(path, msg);
  redirect(path);
}

/* ---------- Konten ---------- */

export async function metaPick(fd: FormData) {
  const clientId = n(fd, "clientId");
  const key = s(fd, "key");
  await run(`/k/${clientId}/social?tab=konten`, async () => {
    const p = await getSetting<{ clientId: number; at: number; data: string }>(`meta_pending_${key}`);
    if (!p || p.clientId !== clientId || Date.now() - p.at > 30 * 60_000) throw new Error("Die Auswahl ist abgelaufen. Bitte erneut mit Facebook verbinden.");
    const all = unseal<NewAccount[]>(p.data);
    const chosen = new Set(fd.getAll("acc").map(String));
    const list = all.filter((a) => chosen.has(`${a.platform}:${a.externalId}`));
    await deleteSetting(`meta_pending_${key}`);
    if (!list.length) return "Nichts ausgewählt.";
    await saveAccounts(clientId, list);
    return `${list.length} ${list.length === 1 ? "Konto" : "Konten"} verbunden. Kommentare und Nachrichten werden geladen.`;
  });
}

/** Kunden-Instagram nur per Profil-Link (öffentliche Daten über das Agentur-Konto). */
export async function instagramByLink(fd: FormData) {
  const clientId = n(fd, "clientId");
  await run(`/k/${clientId}/social?tab=konten`, async () => {
    const d = await addPublicInstagram(clientId, s(fd, "link"));
    return `@${d.username} hinzugefügt: ${d.followers ?? "?"} Follower, ${d.media.length} Beiträge geladen.`;
  });
}

export async function agencyPick(fd: FormData) {
  await run("/integrationen", async () => {
    const key = s(fd, "key");
    const p = await getSetting<{ clientId: number; at: number; data: string }>(`meta_pending_${key}`);
    if (!p || p.clientId !== 0 || Date.now() - p.at > 30 * 60_000) throw new Error("Die Auswahl ist abgelaufen. Bitte erneut verbinden.");
    const { list, userToken } = unseal<{ list: NewAccount[]; userToken: string }>(p.data);
    const a = list.find((x) => x.externalId === s(fd, "ig"));
    if (!a) throw new Error("Bitte ein Konto wählen.");
    await setAgency({ igId: a.externalId, username: a.handle ?? a.name, pageToken: unseal<{ page_token: string }>(a.auth).page_token, userToken });
    await deleteSetting(`meta_pending_${key}`);
    return `@${a.handle} ist jetzt das Abfragekonto. Kunden-Instagram kannst du jetzt per Link hinzufügen.`;
  });
}

/** Ausweg, wenn der Facebook-Login hängt: Zugangstoken aus dem Graph API Explorer oder von einem Systembenutzer einfügen. */
export async function metaTokenConnect(fd: FormData) {
  await requireUser();
  const clientId = n(fd, "clientId");
  const agency = !clientId;
  const back = agency ? "/integrationen" : `/k/${clientId}/social?tab=konten`;
  const tok = s(fd, "token").replace(/\s+/g, "");
  if (tok.length < 50) go(back, "Bitte den vollständigen Zugangstoken einfügen.", true);
  let key = "";
  try {
    const { accounts: list, userToken } = await metaAccountsFromToken(tok);
    if (agency) {
      const igs = list.filter((a) => a.platform === "instagram");
      if (!igs.length) throw new Error("Mit diesem Token ist kein Instagram-Business-Konto sichtbar. Beim Erzeugen die Facebook-Seite auswählen, mit der dein Instagram verknüpft ist, und die Berechtigungen pages_show_list, pages_read_engagement, instagram_basic, business_management anhaken.");
      key = rand(12);
      await setSetting(`meta_pending_${key}`, { clientId: 0, at: Date.now(), data: seal({ list: igs, userToken }) });
    } else {
      if (!list.length) throw new Error("Mit diesem Token sind keine Facebook-Seiten sichtbar.");
      key = rand(12);
      await setSetting(`meta_pending_${key}`, { clientId, at: Date.now(), data: seal(list) });
    }
  } catch (e) {
    go(back, (e as Error).message, true);
  }
  rd(`${back}${agency ? "?agency=" : "&pick="}${key}`);
}

export async function accountRemove(fd: FormData) {
  const clientId = n(fd, "clientId");
  await run(`/k/${clientId}/social?tab=konten`, async () => {
    await db.delete(schema.socialAccounts).where(and(eq(schema.socialAccounts.id, n(fd, "id")), eq(schema.socialAccounts.clientId, clientId)));
    return "Konto getrennt. Bereits veröffentlichte Beiträge bleiben online.";
  });
}

export async function accountSync(fd: FormData) {
  const clientId = n(fd, "clientId");
  await run(`/k/${clientId}/social?tab=konten`, async () => {
    const accs = await db.select({ id: schema.socialAccounts.id }).from(schema.socialAccounts).where(eq(schema.socialAccounts.clientId, clientId));
    for (const a of accs) { await enqueue("socialSync", { accountId: a.id }); await enqueue("socialStats", { accountId: a.id }); }
    return "Abgleich gestartet.";
  });
}

/* ---------- Beiträge ---------- */

async function loadPost(id: number, clientId: number) {
  const [p] = await db.select().from(schema.posts).where(and(eq(schema.posts.id, id), eq(schema.posts.clientId, clientId)));
  if (!p) throw new Error("Beitrag nicht gefunden.");
  return p;
}

async function note(postId: number, author: string, text: string, fromClient = false) {
  await db.insert(schema.postNotes).values({ postId, author, text, fromClient });
}

/** Prüft, ob Medien zu den gewählten Netzwerken passen. */
async function validate(accountIds: number[], mediaIds: number[], igKind: string) {
  const accs = accountIds.length ? await db.select().from(schema.socialAccounts).where(inArray(schema.socialAccounts.id, accountIds)) : [];
  const media = mediaIds.length ? await db.select().from(schema.media).where(inArray(schema.media.id, mediaIds)) : [];
  const videos = media.filter((m) => m.mime.startsWith("video/"));
  const problems: string[] = [];
  if (!accs.length) problems.push("Mindestens ein Konto auswählen.");
  if (accs.some((a) => a.platform === "youtube") && !videos.length) problems.push("YouTube braucht ein Video.");
  if (accs.some((a) => a.platform === "instagram")) {
    if (!media.length) problems.push("Instagram braucht ein Bild oder Video.");
    if (media.some((m) => m.mime.startsWith("image/") && m.mime !== "image/jpeg")) problems.push("Instagram nimmt nur JPG-Bilder (kein PNG/WebP).");
    if (media.length > 10) problems.push("Instagram: höchstens 10 Dateien im Karussell.");
    if (igKind === "story" && media.length > 1) problems.push("Eine Story hat genau ein Bild oder Video.");
  }
  if (accs.some((a) => a.platform === "facebook") && videos.length && media.length > 1) problems.push("Facebook: Video und Bilder nicht mischen, nur ein Video pro Beitrag.");
  return problems;
}

export async function postSave(fd: FormData) {
  const clientId = n(fd, "clientId");
  const id = n(fd, "id") || null;
  const user = await requireUser();
  const accountIds = fd.getAll("accounts").map(Number).filter(Boolean);
  const mediaIds = s(fd, "media").split(",").map(Number).filter(Boolean);
  const when = s(fd, "scheduledAt");
  const scheduledAt = when ? fromLocalInput(when) : null;
  const igKind = (["feed", "reel", "story"].includes(s(fd, "igKind")) ? s(fd, "igKind") : "feed") as "feed" | "reel" | "story";
  const ytPrivacy = (["public", "unlisted", "private"].includes(s(fd, "ytPrivacy")) ? s(fd, "ytPrivacy") : "public") as "public" | "unlisted" | "private";
  const values = {
    title: s(fd, "title") || "Ohne Titel", caption: s(fd, "caption"), accountIds, mediaIds, scheduledAt, igKind, ytPrivacy,
    needsClientApproval: fd.get("needsClient") === "on", updatedAt: new Date(),
  };
  const intent = s(fd, "intent");
  const editPath = (pid: number | null) => `/k/${clientId}/social/beitrag${pid ? `?id=${pid}` : ""}`;
  let postId = id;
  try {
    if (when && !scheduledAt) throw new Error("Ungültiger Zeitpunkt.");
    if (id) {
      const p = await loadPost(id, clientId);
      if (!EDITABLE.includes(p.status)) throw new Error("Geplante oder veröffentlichte Beiträge zuerst „Zurück in Entwurf“ setzen.");
      await db.update(schema.posts).set({ ...values, status: p.status === "changes" || p.status === "failed" ? "draft" : p.status }).where(eq(schema.posts.id, id));
    } else {
      const [p] = await db.insert(schema.posts).values({ clientId, ...values, author: user.name }).returning({ id: schema.posts.id });
      postId = p.id;
    }
    if (intent === "approve") {
      const problems = await validate(accountIds, mediaIds, igKind);
      if (problems.length) throw new Error(problems.join(" "));
      await approveProof(postId!, clientId, user.name);
    }
  } catch (e) {
    go(editPath(postId), (e as Error).message, true);
  }
  revalidatePath("/", "layout");
  go(`/k/${clientId}/social?tab=freigaben&post=${postId}`, intent === "approve" ? (values.needsClientApproval ? "Freigegeben und an den Kunden geschickt." : "Freigegeben und eingeplant.") : "Entwurf gespeichert.");
}

/** Interne Prüfung abschließen: weiter zum Kunden oder direkt einplanen. */
async function approveProof(postId: number, clientId: number, by: string) {
  const p = await loadPost(postId, clientId);
  const problems = await validate(p.accountIds, p.mediaIds, p.igKind);
  if (problems.length) throw new Error(problems.join(" "));
  const next: PostStatus = p.needsClientApproval ? "client" : "scheduled";
  await db.update(schema.posts).set({ status: next, proofBy: by, proofAt: new Date(), updatedAt: new Date() }).where(eq(schema.posts.id, p.id));
  if (next === "scheduled") await schedulePublish(p.id, p.scheduledAt);
}

export async function postApprove(fd: FormData) {
  const clientId = n(fd, "clientId"), id = n(fd, "id");
  await run(`/k/${clientId}/social?tab=freigaben&post=${id}`, async (u) => {
    const p = await loadPost(id, clientId);
    if (p.status === "client") {
      // Agentur gibt im Namen des Kunden frei (z. B. nach Telefonat)
      await db.update(schema.posts).set({ status: "scheduled", clientBy: `${u.name} (für den Kunden)`, clientAt: new Date(), updatedAt: new Date() }).where(eq(schema.posts.id, id));
      await note(id, u.name, "Im Namen des Kunden freigegeben.");
      await schedulePublish(id, p.scheduledAt);
      return "Freigegeben und eingeplant.";
    }
    if (!EDITABLE.includes(p.status)) throw new Error("Dieser Beitrag ist schon freigegeben.");
    await approveProof(id, clientId, u.name);
    return p.needsClientApproval ? "Geprüft. Der Kunde sieht den Beitrag jetzt in seinem Freigabe-Link." : "Freigegeben und eingeplant.";
  });
}

export async function postToDraft(fd: FormData) {
  const clientId = n(fd, "clientId"), id = n(fd, "id");
  await run(`/k/${clientId}/social?tab=freigaben&post=${id}`, async (u) => {
    const p = await loadPost(id, clientId);
    if (["publishing", "published"].includes(p.status)) throw new Error("Bereits veröffentlicht.");
    await db.update(schema.posts).set({ status: "draft", proofBy: null, proofAt: null, clientBy: null, clientAt: null, updatedAt: new Date() }).where(eq(schema.posts.id, id));
    await note(id, u.name, "Zurück in Entwurf gesetzt.");
    return "Zurück im Entwurf. Nach Änderungen erneut freigeben.";
  });
}

export async function postRetry(fd: FormData) {
  const clientId = n(fd, "clientId"), id = n(fd, "id");
  await run(`/k/${clientId}/social?tab=freigaben&post=${id}`, async () => {
    const p = await loadPost(id, clientId);
    if (!["failed", "partial", "publishing"].includes(p.status)) throw new Error("Nur fehlgeschlagene Beiträge lassen sich erneut senden.");
    await db.update(schema.posts).set({ status: "scheduled", scheduledAt: new Date(), updatedAt: new Date() }).where(eq(schema.posts.id, id));
    await schedulePublish(id, null);
    return "Wird erneut veröffentlicht (nur die fehlgeschlagenen Konten).";
  });
}

export async function postDelete(fd: FormData) {
  const clientId = n(fd, "clientId"), id = n(fd, "id");
  await run(`/k/${clientId}/social?tab=kalender`, async () => {
    const p = await loadPost(id, clientId);
    if (["publishing", "published", "partial"].includes(p.status)) throw new Error("Veröffentlichte Beiträge bitte direkt im Netzwerk löschen.");
    await db.delete(schema.posts).where(eq(schema.posts.id, id));
    return "Beitrag gelöscht.";
  });
}

export async function postNote(fd: FormData) {
  const clientId = n(fd, "clientId"), id = n(fd, "id");
  await run(`/k/${clientId}/social?tab=freigaben&post=${id}`, async (u) => {
    await loadPost(id, clientId);
    if (s(fd, "text")) await note(id, u.name, s(fd, "text"));
  });
}

/* ---------- Öffentlich: Kundenfreigabe ---------- */

export async function clientPostDecide(fd: FormData) {
  const t = s(fd, "token");
  const [c] = await db.select().from(schema.clients).where(eq(schema.clients.approvalToken, t));
  if (!c) redirect("/");
  const path = `/freigabe/${t}`;
  const id = n(fd, "postId");
  const [p] = await db.select().from(schema.posts).where(and(eq(schema.posts.id, id), eq(schema.posts.clientId, c.id)));
  if (!p || p.status !== "client") go(path, "Dieser Beitrag wartet nicht mehr auf Freigabe.", true);
  const who = c.contactName ? `${c.contactName} (Kunde)` : "Kunde";
  const ok = s(fd, "decision") === "approved";
  if (s(fd, "comment")) await note(id, who, s(fd, "comment"), true);
  if (ok) {
    await db.update(schema.posts).set({ status: "scheduled", clientBy: who, clientAt: new Date(), updatedAt: new Date() }).where(eq(schema.posts.id, id));
    await schedulePublish(id, p!.scheduledAt);
  } else {
    await db.update(schema.posts).set({ status: "changes", updatedAt: new Date() }).where(eq(schema.posts.id, id));
  }
  revalidatePath(path);
  go(path, ok ? "Danke! Der Beitrag ist freigegeben und wird zum geplanten Zeitpunkt veröffentlicht." : "Danke, wir überarbeiten den Beitrag.");
}

/* ---------- Posteingang ---------- */

const inboxPath = (fd: FormData) => `/k/${n(fd, "clientId")}/social?tab=posteingang${s(fd, "q") ? `&${s(fd, "q")}` : ""}&item=${n(fd, "id")}`;

async function ownItem(fd: FormData) {
  const [i] = await db.select().from(schema.inbox).where(and(eq(schema.inbox.id, n(fd, "id")), eq(schema.inbox.clientId, n(fd, "clientId"))));
  if (!i) throw new Error("Nachricht nicht gefunden.");
  return i;
}

export async function inboxReply(fd: FormData) {
  await run(inboxPath(fd), async (u) => {
    const i = await ownItem(fd);
    const text = s(fd, "text");
    if (!text) throw new Error("Antwort ist leer.");
    await replyTo(i.id, text, u.name);
    return "Antwort gesendet.";
  });
}

export async function inboxStatus(fd: FormData) {
  await run(inboxPath(fd), async () => {
    const i = await ownItem(fd);
    const status = s(fd, "status") === "open" ? "open" : "done";
    await db.update(schema.inbox).set({ status }).where(eq(schema.inbox.id, i.id));
  });
}

export async function inboxHide(fd: FormData) {
  await run(inboxPath(fd), async () => {
    const i = await ownItem(fd);
    const hide = s(fd, "hide") === "1";
    await setHidden(i.id, hide);
    return hide ? "Kommentar ausgeblendet. Nur der Verfasser und seine Freunde sehen ihn noch." : "Kommentar wieder sichtbar.";
  });
}

/** Antwortvorschlag für das Textfeld (ohne Seitenwechsel). */
export async function inboxSuggest(id: number, clientId: number): Promise<{ text?: string; error?: string }> {
  await requireUser();
  if (!(await geminiConfigured())) return { error: "Gemini ist nicht eingerichtet (Integrationen)." };
  const [i] = await db.select({ id: schema.inbox.id }).from(schema.inbox).where(and(eq(schema.inbox.id, id), eq(schema.inbox.clientId, clientId)));
  if (!i) return { error: "Nachricht nicht gefunden." };
  try {
    return { text: await suggestReply(id) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
