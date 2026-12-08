import { createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { currentUser } from "@/lib/auth";
import { token } from "@/lib/tokens";
import { ALLOWED, MAX_UPLOAD, ensureMediaDir, mediaPath, mediaUrl } from "@/lib/media";

/** Upload als roher Datenstrom (kein Formular), damit auch große Videos ohne viel Arbeitsspeicher durchgehen. */
export async function POST(req: Request) {
  if (!(await currentUser())) return Response.json({ error: "Nicht angemeldet." }, { status: 401 });
  const u = new URL(req.url);
  const clientId = Number(u.searchParams.get("client"));
  const [c] = await db.select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.id, clientId));
  if (!c) return Response.json({ error: "Kunde nicht gefunden." }, { status: 404 });
  const mime = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const ext = ALLOWED[mime];
  if (!ext) return Response.json({ error: "Nur JPG, PNG, WebP, MP4 oder MOV." }, { status: 415 });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_UPLOAD) return Response.json({ error: "Datei ist zu groß." }, { status: 413 });
  if (!req.body) return Response.json({ error: "Leere Datei." }, { status: 400 });
  const name = decodeURIComponent(req.headers.get("x-filename") ?? `upload.${ext}`).slice(0, 200);
  const file = `${token(18)}.${ext}`;
  await ensureMediaDir();
  let size = 0;
  const limit = new Transform({
    transform(chunk, _e, cb) {
      size += chunk.length;
      if (size > MAX_UPLOAD) cb(new Error("Datei ist zu groß."));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(req.body as import("node:stream/web").ReadableStream), limit, createWriteStream(mediaPath(file)));
  } catch (e) {
    await unlink(mediaPath(file)).catch(() => {});
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
  const [m] = await db.insert(schema.media).values({ clientId, file, originalName: name, mime, size }).returning();
  return Response.json({ id: m.id, file, url: mediaUrl(file), mime, name, size });
}
