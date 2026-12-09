import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { keywordReportResponse } from "@/lib/keyword-report-response";

export const dynamic = "force-dynamic";

/** Suchbegriff-PDF über den Monitoring-Link des Kunden (ohne Login). */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [c] = token ? await db.select().from(schema.clients).where(eq(schema.clients.monitorToken, token)) : [];
  if (!c || c.archived) return new Response("Nicht gefunden", { status: 404 });
  return keywordReportResponse(c);
}
