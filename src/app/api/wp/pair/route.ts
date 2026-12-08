import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { token } from "@/lib/tokens";

const Body = z.object({
  code: z.string().min(4).max(20),
  site_url: z.string().url(),
  plugin_version: z.string().max(20).optional(),
  wp_version: z.string().max(20).optional(),
  seo_plugin: z.string().max(40).nullable().optional(),
});

const host = (u: string) => new URL(u.startsWith("http") ? u : `https://${u}`).hostname.replace(/^www\./, "").toLowerCase();

/** Das Plugin koppelt sich mit einem einmaligen Code. Antwort: Site-ID und gemeinsames Geheimnis. */
export async function POST(req: Request) {
  let b: z.infer<typeof Body>;
  try { b = Body.parse(await req.json()); } catch { return Response.json({ message: "Ungültige Anfrage." }, { status: 400 }); }
  const code = b.code.trim().toUpperCase();
  const [site] = await db.select().from(schema.wpSites).where(and(eq(schema.wpSites.pairingCode, code), gt(schema.wpSites.pairingExpires, new Date())));
  if (!site) return Response.json({ message: "Kopplungscode ungültig oder abgelaufen. Bitte in GEO Offset einen neuen erzeugen." }, { status: 404 });
  const [client] = await db.select().from(schema.clients).where(eq(schema.clients.id, site.clientId));
  if (host(b.site_url) !== host(client.domain) && process.env.ALLOW_DOMAIN_MISMATCH !== "1") {
    return Response.json({ message: `Diese WordPress-Seite (${host(b.site_url)}) passt nicht zur Kunden-Domain ${client.domain}.` }, { status: 409 });
  }
  const secret = token(32), previewToken = token(18);
  await db.update(schema.wpSites).set({
    siteUrl: b.site_url.replace(/\/$/, ""), secret, previewToken, pairingCode: null, pairingExpires: null,
    pluginVersion: b.plugin_version ?? null, wpVersion: b.wp_version ?? null, seoPlugin: b.seo_plugin ?? null,
    connectedAt: new Date(), lastSeen: new Date(), lastError: null,
  }).where(eq(schema.wpSites.id, site.id));
  return Response.json({ site_id: site.id, secret, preview_token: previewToken, client_name: client.name, permissions: site.permissions });
}
