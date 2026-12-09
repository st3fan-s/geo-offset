import { sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { appUrl, getSetting, setSetting } from "./settings";

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
type Tokens = { refresh_token: string; access_token?: string; expires_at?: number; email?: string };

export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
const redirectUri = () => `${appUrl()}/api/google/callback`;

export function authUrl(state: string, scope = `${SCOPE} openid email`) {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(), response_type: "code",
    scope, access_type: "offline", prompt: "consent", state,
  }).toString();
  return u.toString();
}

export async function tokenRequest(body: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, ...body }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google: ${j.error_description ?? j.error ?? r.status}`);
  return j as { access_token: string; refresh_token?: string; expires_in: number; id_token?: string };
}

export async function exchangeCode(code: string) {
  const j = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirectUri() });
  if (!j.refresh_token) throw new Error("Google hat kein Refresh-Token geliefert. Bitte Zugriff unter myaccount.google.com entfernen und erneut verbinden.");
  let email: string | undefined;
  if (j.id_token) email = JSON.parse(Buffer.from(j.id_token.split(".")[1], "base64url").toString()).email;
  await setSetting("google", { refresh_token: j.refresh_token, access_token: j.access_token, expires_at: Date.now() + j.expires_in * 1000, email } satisfies Tokens);
}

async function accessToken() {
  const t = await getSetting<Tokens>("google");
  if (!t) throw new Error("Search Console ist nicht verbunden.");
  if (t.access_token && t.expires_at && t.expires_at > Date.now() + 60_000) return t.access_token;
  const j = await tokenRequest({ refresh_token: t.refresh_token, grant_type: "refresh_token" });
  await setSetting("google", { ...t, access_token: j.access_token, expires_at: Date.now() + j.expires_in * 1000 });
  return j.access_token;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`https://www.googleapis.com/webmasters/v3${path}`, {
    ...init,
    headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json", ...init?.headers },
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Search Console: ${j.error?.message ?? r.status}`);
  return j as T;
}

export async function listProperties() {
  const j = await api<{ siteEntry?: { siteUrl: string; permissionLevel: string }[] }>("/sites");
  return (j.siteEntry ?? []).filter((s) => s.permissionLevel !== "siteUnverifiedUser").map((s) => s.siteUrl).sort();
}

/** Passende Property zur Domain eines Kunden finden: Domain-Property, dann Startseite (mit/ohne www, http/https), dann Unterverzeichnis-Property derselben Domain. */
export function matchProperty(props: string[], domain: string) {
  const d = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
  const host = (p: string) => p.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
  const urlProps = props.filter((p) => /^https?:\/\//.test(p) && host(p) === d);
  return props.find((p) => p.toLowerCase() === `sc-domain:${d}`)
    ?? urlProps.find((p) => /^https?:\/\/[^/]+\/?$/.test(p) && p.startsWith("https://"))
    ?? urlProps.find((p) => /^https?:\/\/[^/]+\/?$/.test(p))
    ?? urlProps.sort((a, b) => a.length - b.length)[0]
    ?? null;
}

export type GscStatus = { at: string; property: string | null; rows: number; error?: string; available?: number };
export const gscStatusKey = (clientId: number) => `gsc_status_${clientId}`;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Lädt Suchanfragen x Seite x Tag der letzten `days` Tage (GSC hat ~2–3 Tage Verzug). */
export async function syncClient(clientId: number, property: string, days = 5) {
  const end = new Date(Date.now() - 2 * 864e5), start = new Date(end.getTime() - (days - 1) * 864e5);
  let startRow = 0, total = 0;
  for (;;) {
    const j = await api<{ rows?: { keys: string[]; clicks: number; impressions: number; position: number }[] }>(
      `/sites/${encodeURIComponent(property)}/searchAnalytics/query`,
      { method: "POST", body: JSON.stringify({ startDate: iso(start), endDate: iso(end), dimensions: ["date", "query", "page"], rowLimit: 25000, startRow }) },
    );
    const rows = j.rows ?? [];
    if (!rows.length) break;
    for (let i = 0; i < rows.length; i += 1000) {
      await db.insert(schema.gscRows).values(rows.slice(i, i + 1000).map((r) => ({
        clientId, day: r.keys[0], query: r.keys[1], page: r.keys[2], clicks: r.clicks, impressions: r.impressions, position: r.position,
      }))).onConflictDoUpdate({
        target: [schema.gscRows.clientId, schema.gscRows.day, schema.gscRows.query, schema.gscRows.page],
        set: { clicks: sql`excluded.clicks`, impressions: sql`excluded.impressions`, position: sql`excluded.position` },
      });
    }
    total += rows.length;
    if (rows.length < 25000) break;
    startRow += rows.length;
  }
  return total;
}
