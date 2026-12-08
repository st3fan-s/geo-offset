import { createReadStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { appUrl } from "./settings";

export const MEDIA_DIR = process.env.MEDIA_DIR ?? path.join(process.cwd(), "data", "media");
export const MAX_UPLOAD = Number(process.env.MAX_UPLOAD_MB ?? 1024) * 1024 * 1024;

export const ALLOWED: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "video/mp4": "mp4", "video/quicktime": "mov",
};

export const isVideo = (mime: string) => mime.startsWith("video/");
export const mediaPath = (file: string) => path.join(MEDIA_DIR, path.basename(file));
export const mediaUrl = (file: string) => `${appUrl()}/media/${file}`;

export async function ensureMediaDir() {
  await mkdir(MEDIA_DIR, { recursive: true });
}

export async function mediaStream(file: string) {
  const p = mediaPath(file);
  const s = await stat(p);
  return { size: s.size, stream: (start?: number, end?: number) => createReadStream(p, { start, end }) };
}
