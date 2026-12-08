import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { mediaStream } from "@/lib/media";

/** Öffentliche Auslieferung hochgeladener Medien (zufällige Dateinamen). Meta lädt Bilder und Videos von hier. */
export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const [m] = await db.select().from(schema.media).where(eq(schema.media.file, file));
  if (!m) return new Response("Nicht gefunden", { status: 404 });
  let s;
  try { s = await mediaStream(m.file); } catch { return new Response("Nicht gefunden", { status: 404 }); }
  const head = { "content-type": m.mime, "accept-ranges": "bytes", "cache-control": "public, max-age=86400", "x-robots-tag": "noindex" };
  const range = req.headers.get("range")?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, s.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), s.size - 1) : s.size - 1;
    if (start >= s.size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${s.size}` } });
    return new Response(Readable.toWeb(s.stream(start, end)) as ReadableStream, { status: 206, headers: { ...head, "content-length": String(end - start + 1), "content-range": `bytes ${start}-${end}/${s.size}` } });
  }
  return new Response(Readable.toWeb(s.stream()) as ReadableStream, { headers: { ...head, "content-length": String(s.size) } });
}
