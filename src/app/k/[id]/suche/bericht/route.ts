import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { currentUser } from "@/lib/auth";
import { keywordReportResponse } from "@/lib/keyword-report-response";

export const dynamic = "force-dynamic";

/** PDF-Bericht der Suchbegriffe. ?vorschau=1 zeigt das HTML, ?ansehen=1 öffnet das PDF im Browser. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return new Response("Nicht angemeldet", { status: 401 });
  const [c] = await db.select().from(schema.clients).where(eq(schema.clients.id, Number((await params).id)));
  if (!c) return new Response("Kunde nicht gefunden", { status: 404 });
  const q = new URL(req.url).searchParams;
  return keywordReportResponse(c, { html: q.get("vorschau") === "1", inline: q.get("ansehen") === "1" });
}
