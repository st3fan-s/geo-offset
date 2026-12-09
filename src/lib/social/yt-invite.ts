import "server-only";
import { cookies } from "next/headers";
import { eq, like } from "drizzle-orm";
import { db, schema } from "@/db";
import { deleteSetting, getSetting, setSetting, appUrl } from "../settings";
import { token as rand } from "../tokens";
import { ytAuthUrl, ytConnect } from "./youtube";
import { saveAccounts } from "./index";

/**
 * YouTube per Einladungslink: Der Kunde öffnet /verbinden/<token>, meldet sich mit seinem
 * Google-Konto an und gibt den Kanal frei. Kein Login in GEO Offset nötig.
 * Gespeichert in settings unter "ytinvite:<token>", damit keine Migration nötig ist.
 */
export type Invite = { token: string; clientId: number; createdAt: number; expiresAt: number; channels: { name: string; at: number }[] };

const PREFIX = "ytinvite:";
export const INVITE_DAYS = 14;
const COOKIE = "yti_state";

export const inviteUrl = (t: string) => `${appUrl()}/verbinden/${t}`;

export async function getInvite(t: string): Promise<Invite | null> {
  if (!/^[\w-]{16,64}$/.test(t)) return null;
  return getSetting<Invite>(PREFIX + t);
}

export const inviteValid = (i: Invite | null): i is Invite => !!i && i.expiresAt > Date.now();

/** Aktuelle Einladung eines Kunden (neueste zuerst), abgelaufene werden mitgeliefert, damit die Oberfläche es sagen kann. */
export async function inviteFor(clientId: number) {
  const rows = await db.select().from(schema.settings).where(like(schema.settings.key, `${PREFIX}%`));
  return rows.map((r) => r.value as Invite).filter((i) => i.clientId === clientId).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

/** Neue Einladung, alte Einladungen dieses Kunden werden ungültig. */
export async function createInvite(clientId: number) {
  await revokeInvites(clientId);
  const now = Date.now();
  const inv: Invite = { token: rand(18), clientId, createdAt: now, expiresAt: now + INVITE_DAYS * 864e5, channels: [] };
  await setSetting(PREFIX + inv.token, inv);
  return inv;
}

export async function revokeInvites(clientId: number) {
  const rows = await db.select().from(schema.settings).where(like(schema.settings.key, `${PREFIX}%`));
  for (const r of rows) if ((r.value as Invite).clientId === clientId) await deleteSetting(r.key);
}

/** Start der Google-Anmeldung für den Kunden. state = "yti.<einladung>.<zufall>". */
export async function inviteStart(t: string) {
  const inv = await getInvite(t);
  if (!inviteValid(inv)) return null;
  const state = `yti.${inv.token}.${rand(12)}`;
  (await cookies()).set(COOKIE, state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 900, path: "/" });
  const u = new URL(ytAuthUrl(state));
  // Kontoauswahl immer zeigen, damit der Kunde das richtige Konto bzw. den richtigen Kanal nimmt.
  u.searchParams.set("prompt", "select_account consent");
  return u.toString();
}

/** Rückkehr von Google (über /api/google/callback, erkannt am state-Präfix "yti."). */
export async function inviteCallback(req: Request) {
  const u = new URL(req.url);
  const state = u.searchParams.get("state") ?? "";
  const t = state.split(".")[1] ?? "";
  const page = (q: string) => Response.redirect(`${inviteUrl(t)}?${q}`);
  const jar = await cookies();
  const expected = jar.get(COOKIE)?.value;
  jar.delete(COOKIE);
  const inv = await getInvite(t);
  if (!inviteValid(inv)) return page("err=abgelaufen");
  if (u.searchParams.get("error")) return page("err=abgebrochen");
  if (!expected || expected !== state) return page("err=sicherheit");
  try {
    const list = await ytConnect(u.searchParams.get("code") ?? "");
    await saveAccounts(inv.clientId, list);
    const fresh = (await getInvite(t)) ?? inv;
    await setSetting(PREFIX + t, { ...fresh, channels: [...fresh.channels, { name: list[0].name, at: Date.now() }] } satisfies Invite);
    return page(`ok=${encodeURIComponent(list[0].name)}`);
  } catch (e) {
    console.warn("YouTube-Einladung:", (e as Error).message);
    return page(`err=google&m=${encodeURIComponent((e as Error).message.slice(0, 300))}`);
  }
}

export async function clientForInvite(inv: Invite) {
  const [c] = await db.select({ id: schema.clients.id, name: schema.clients.name, domain: schema.clients.domain, archived: schema.clients.archived })
    .from(schema.clients).where(eq(schema.clients.id, inv.clientId));
  return c && !c.archived ? c : null;
}
