import { QueueEvents } from "bullmq";
import { connection, enqueue } from "@/lib/queue";

const g = globalThis as unknown as { __offsetPdfEvents?: QueueEvents };

/**
 * Lässt den Worker aus HTML ein PDF rendern und wartet auf das Ergebnis.
 * Chromium läuft im Worker-Container (mehr Speicher, /dev/shm), nicht in der Web-App.
 */
export async function htmlToPdf(html: string, footer?: string): Promise<Buffer> {
  const events = (g.__offsetPdfEvents ??= new QueueEvents("pdf", { connection: connection() }));
  await events.waitUntilReady();
  const job = await enqueue("pdf", { html, footer }, { attempts: 1, removeOnComplete: 20, removeOnFail: 20 });
  try {
    const b64 = (await job.waitUntilFinished(events, 90_000)) as string;
    return Buffer.from(b64, "base64");
  } catch (e) {
    const msg = (e as Error).message;
    throw new Error(/timed out|timeout/i.test(msg) ? "Der Worker hat das PDF nicht rechtzeitig erstellt. Läuft der Worker-Container?" : `PDF konnte nicht erstellt werden: ${msg}`);
  }
}
