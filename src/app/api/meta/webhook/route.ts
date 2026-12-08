import { createHmac } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { enqueue } from "@/lib/queue";
import { metaVerifyToken } from "@/lib/social/meta";
import { safeEqual } from "@/lib/tokens";

/** Bestätigung beim Einrichten des Webhooks im Meta-Entwicklerbereich. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  if (q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === metaVerifyToken()) return new Response(q.get("hub.challenge") ?? "");
  return new Response("Forbidden", { status: 403 });
}

/** Meta meldet neue Kommentare, Nachrichten, Erwähnungen: betroffenes Konto sofort abgleichen. */
export async function POST(req: Request) {
  const raw = await req.text();
  const sig = req.headers.get("x-hub-signature-256") ?? "";
  const secret = process.env.META_APP_SECRET;
  if (!secret || !safeEqual(sig, `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`)) return new Response("Bad signature", { status: 401 });
  let body: { entry?: { id: string }[] };
  try { body = JSON.parse(raw); } catch { return new Response("ok"); }
  const ids = [...new Set((body.entry ?? []).map((e) => String(e.id)))];
  if (ids.length) {
    const accs = await db.select({ id: schema.socialAccounts.id }).from(schema.socialAccounts).where(inArray(schema.socialAccounts.externalId, ids));
    // pro Konto höchstens ein Abgleich je 30 Sekunden
    for (const a of accs) await enqueue("socialSync", { accountId: a.id }, { delay: 5000, jobId: `hook-${a.id}-${Math.floor(Date.now() / 30_000)}` });
  }
  return new Response("ok");
}
