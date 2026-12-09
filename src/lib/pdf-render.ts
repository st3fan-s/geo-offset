/** Nur im Worker verwenden: rendert HTML mit dem Chromium aus dem Docker-Image zu einem A4-PDF. */
export async function renderPdf(html: string, footer = "") {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const page = await browser.newPage();
    // Webfont darf fehlen (z. B. ohne Internet), dann greift DejaVu Sans
    await page.setContent(html, { waitUntil: "networkidle", timeout: 20_000 }).catch(() => page.setContent(html, { waitUntil: "load", timeout: 10_000 }));
    await page.evaluate(() => document.fonts.ready).catch(() => undefined);
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    const pdf = await page.pdf({
      format: "A4", printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;font-size:7pt;color:#6A7076;padding:0 15mm;display:flex;justify-content:space-between;font-family:sans-serif"><span>${esc(footer)}</span><span>Seite <span class="pageNumber"></span> von <span class="totalPages"></span></span></div>`,
    });
    return Buffer.from(pdf).toString("base64");
  } finally {
    await browser.close();
  }
}
