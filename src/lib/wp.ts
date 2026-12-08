import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { hmac } from "./tokens";

export const PLUGIN_VERSION = "0.1.0";

/** Fix-Typen, die das Plugin ausspielen kann, mit Standard-Berechtigung. */
export const PERMISSIONS: { key: string; label: string; hint?: string; default: boolean }[] = [
  { key: "jsonld", label: "Strukturierte Daten (JSON-LD)", hint: "Organization, LocalBusiness, Hotel, FAQPage, Product", default: true },
  { key: "robots", label: "robots.txt", default: true },
  { key: "llms_txt", label: "llms.txt", default: true },
  { key: "meta", label: "Meta-Titel und -Beschreibungen", default: true },
  { key: "redirect", label: "Weiterleitungen", default: true },
  { key: "alt_text", label: "Alt-Texte für Bilder", default: true },
  { key: "faq", label: "FAQ-Blöcke (sichtbarer Text)", hint: "Sichtbarer Text, wird immer vorher geprüft", default: true },
  { key: "draft", label: "Neue Inhalte als WordPress-Entwurf", default: true },
];
export const defaultPermissions = () => Object.fromEntries(PERMISSIONS.map((p) => [p.key, p.default]));

export type WpSite = typeof schema.wpSites.$inferSelect;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Signierte Anfrage an das Plugin. Route z. B. "/geo-offset/v1/fixes/12". */
export async function wpRequest<T = unknown>(site: WpSite, method: "GET" | "PUT" | "DELETE" | "POST", route: string, body?: unknown): Promise<T> {
  if (!site.siteUrl || !site.secret) throw new Error("WordPress-Website ist nicht verbunden.");
  const raw = body === undefined ? "" : JSON.stringify(body);
  const time = Math.floor(Date.now() / 1000).toString();
  const sig = hmac(site.secret, `${time}\n${method}\n${route}\n${sha256(raw)}`);
  const u = new URL(site.siteUrl.replace(/\/$/, "") + "/");
  u.searchParams.set("rest_route", route);
  let r: Response;
  try {
    r = await fetch(u, {
      method,
      headers: { "content-type": "application/json", "x-geooffset-site": String(site.id), "x-geooffset-time": time, "x-geooffset-sig": sig, "user-agent": "GEO-Offset/1.0" },
      body: raw || undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    await markError(site.id, `Website nicht erreichbar: ${(e as Error).message}`);
    throw new Error(`Die Website ${site.siteUrl} ist nicht erreichbar.`);
  }
  const text = await r.text();
  let j: { message?: string; code?: string } & Record<string, unknown> = {};
  try { j = JSON.parse(text); } catch { /* HTML-Fehlerseite */ }
  if (!r.ok) {
    const msg = j.message ?? `HTTP ${r.status}`;
    await markError(site.id, msg);
    throw new Error(`WordPress-Plugin meldet: ${msg}`);
  }
  await db.update(schema.wpSites).set({ lastSeen: new Date(), lastError: null }).where(eq(schema.wpSites.id, site.id));
  return j as T;
}

async function markError(id: number, msg: string) {
  await db.update(schema.wpSites).set({ lastError: msg }).where(eq(schema.wpSites.id, id));
}

export type PluginStatus = {
  plugin_version: string; wp_version: string; seo_plugin: string | null; robots_physical: boolean; llms_physical: boolean;
  permissions: Record<string, boolean>; protected_paths: string[]; fixes: { id: number; state: string }[];
};

export const pluginStatus = (site: WpSite) => wpRequest<PluginStatus>(site, "GET", "/geo-offset/v1/status");

export function pushFix(site: WpSite, fix: { id: number; type: string; payload: unknown; targets: string[] }, state: "staging" | "live" | "off") {
  return wpRequest(site, "PUT", `/geo-offset/v1/fixes/${fix.id}`, { type: fix.type, payload: fix.payload, targets: fix.targets, state });
}

export const removeFix = (site: WpSite, id: number) => wpRequest(site, "DELETE", `/geo-offset/v1/fixes/${id}`);

export const createDraft = (site: WpSite, d: { title: string; content: string; slug?: string }) =>
  wpRequest<{ post_id: number; edit_url: string }>(site, "POST", "/geo-offset/v1/drafts", d);

export function previewUrl(site: WpSite, path: string) {
  const u = new URL(path || "/", site.siteUrl ?? "https://example.invalid");
  u.searchParams.set("geo_offset_preview", site.previewToken ?? "");
  return u.toString();
}

export async function siteFor(clientId: number) {
  const [s] = await db.select().from(schema.wpSites).where(eq(schema.wpSites.clientId, clientId));
  return s ?? null;
}
