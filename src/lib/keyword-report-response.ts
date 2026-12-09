import { htmlToPdf } from "@/lib/pdf";
import { getBrand, keywordReport, keywordReportHtml, reportFilename } from "@/lib/keyword-report";

/** Gemeinsame Antwort für den PDF-Bericht (Agentur-Ansicht und Kunden-Link). */
export async function keywordReportResponse(client: { id: number; name: string; domain: string }, opts: { html?: boolean; inline?: boolean } = {}) {
  const [r, brand] = await Promise.all([keywordReport(client.id), getBrand()]);
  if (!r.count) return new Response("Für diesen Kunden liegen noch keine Search-Console-Daten vor.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const html = keywordReportHtml(r, client, brand);
  if (opts.html) return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  try {
    const pdf = await htmlToPdf(html, `${client.name} · Suchbegriff-Bericht · ${r.period}`);
    const name = reportFilename(client.domain, r.to);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `${opts.inline ? "inline" : "attachment"}; filename="${name}"`,
        "cache-control": "private, no-store",
        "x-robots-tag": "noindex",
      },
    });
  } catch (e) {
    return new Response((e as Error).message, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
}
