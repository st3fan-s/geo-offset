import { Worker, type Job } from "bullmq";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { connection, enqueue, queue, type Jobs } from "@/lib/queue";
import { crawlSite, parsePage } from "@/lib/crawler";
import { evaluate, proposeAuditFixes } from "@/lib/audit";
import { askAuto, analyze, autoEnginesFor } from "@/lib/visibility";
import { verifyFix, techCheck } from "@/lib/verify";
import { listProperties, matchProperty, syncClient, googleConfigured, gscStatusKey, type GscStatus } from "@/lib/gsc";
import { getSetting, setSetting } from "@/lib/settings";
import { logEvent } from "@/lib/fixes";
import { QuotaError } from "@/lib/quota";
import type { EngineId } from "@/lib/engines";
import { publishPost, syncInbox, syncStats } from "@/lib/social";
import { renderPdf } from "@/lib/pdf-render";
import { runFactScan } from "@/lib/facts/scan";

/** Rendert eine Stichprobe mit Headless-Chrome und misst, wie viel Text nur mit JavaScript erscheint. */
async function renderSample(urls: string[]) {
  const out = new Map<string, number>();
  if (process.env.DISABLE_BROWSER === "1") return out;
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const ctx = await browser.newContext({ userAgent: "Mozilla/5.0 (compatible; GEO-Offset-Audit/1.0)" });
    for (const u of urls) {
      const page = await ctx.newPage();
      try {
        const raw = await (await fetch(u, { signal: AbortSignal.timeout(15000) })).text();
        const rawWords = parsePage(raw, u, new URL(u).host.replace(/^www\./, "")).wordCount;
        await page.goto(u, { waitUntil: "networkidle", timeout: 30000 });
        const rendered = await page.evaluate(() => document.body.innerText.split(/\s+/).filter(Boolean).length);
        out.set(u, rendered > 0 ? Math.max(0, 1 - rawWords / rendered) : 0);
      } catch { /* Seite überspringen */ } finally { await page.close(); }
    }
  } finally {
    await browser.close();
  }
  return out;
}

async function runCrawl({ clientId, crawlId }: Jobs["crawl"]) {
  const [client] = await db.select().from(schema.clients).where(eq(schema.clients.id, clientId));
  await db.update(schema.crawls).set({ status: "running", startedAt: new Date() }).where(eq(schema.crawls.id, crawlId));
  try {
    let last = 0;
    const res = await crawlSite(client.domain, {
      renderSample,
      onProgress: (n) => { if (n - last >= 10) { last = n; void db.update(schema.crawls).set({ pagesCrawled: n }).where(eq(schema.crawls.id, crawlId)); } },
    });
    const { issues, health } = evaluate(res);
    for (let i = 0; i < res.pages.length; i += 200) {
      await db.insert(schema.pages).values(res.pages.slice(i, i + 200).map((p) => ({
        crawlId, url: p.url, status: p.status, title: p.title, metaDescription: p.metaDescription, canonical: p.canonical, h1: p.h1,
        wordCount: p.wordCount, jsonldTypes: p.jsonldTypes, imagesMissingAlt: p.imagesMissingAlt, noindex: p.noindex, loadMs: p.loadMs,
        brokenLinks: p.links.filter((l) => res.brokenLinks.has(l)), jsOnlyRatio: res.jsOnly.get(p.url) ?? null,
      })));
    }
    const ids = new Map<string, number>();
    for (const i of issues) {
      const [row] = await db.insert(schema.issues).values({ ...i, crawlId, clientId }).returning({ id: schema.issues.id });
      ids.set(i.code, row.id);
    }
    await db.update(schema.crawls).set({
      status: "done", finishedAt: new Date(), pagesCrawled: res.pages.length, health, robotsTxt: res.robotsTxt, llmsTxt: res.llmsTxt, botAccess: res.botAccess,
    }).where(eq(schema.crawls.id, crawlId));
    await proposeAuditFixes(client, crawlId, res, ids);
  } catch (e) {
    await db.update(schema.crawls).set({ status: "failed", error: (e as Error).message, finishedAt: new Date() }).where(eq(schema.crawls.id, crawlId));
    throw e;
  }
}

/** Wöchentlicher Lauf: alle aktiven Prompts automatisch abfragen, alle Kunden crawlen. */
async function weekly() {
  const clients = await db.select().from(schema.clients).where(eq(schema.clients.archived, false));
  for (const c of clients) {
    const ps = await db.select().from(schema.prompts).where(and(eq(schema.prompts.clientId, c.id), eq(schema.prompts.active, true)));
    for (const p of ps) for (const e of await autoEnginesFor(p)) await enqueue("ask", { promptId: p.id, engine: e });
    const [cr] = await db.insert(schema.crawls).values({ clientId: c.id }).returning({ id: schema.crawls.id });
    await enqueue("crawl", { clientId: c.id, crawlId: cr.id });
  }
}

async function gsc({ clientId, days }: Jobs["gsc"]) {
  if (!googleConfigured() || !(await getSetting("google"))) return;
  const props = await listProperties();
  const clients = await db.select().from(schema.clients).where(clientId ? eq(schema.clients.id, clientId) : eq(schema.clients.archived, false));
  for (const c of clients) {
    let prop = c.gscProperty;
    if (!prop) {
      prop = matchProperty(props, c.domain);
      if (prop) await db.update(schema.clients).set({ gscProperty: prop }).where(eq(schema.clients.id, c.id));
    }
    let rows = 0, error: string | undefined;
    try {
      if (prop) rows = await syncClient(c.id, prop, days ?? 5);
    } catch (e) {
      error = (e as Error).message;
      console.error(`[gsc] ${c.domain}: ${error}`);
    }
    await setSetting(gscStatusKey(c.id), { at: new Date().toISOString(), property: prop, rows, error, available: props.length } satisfies GscStatus);
  }
}

async function handle(job: Job) {
  const d = job.data;
  switch (job.name as keyof Jobs) {
    case "crawl": return runCrawl(d);
    case "ask": {
      const id = await askAuto(d.promptId, d.engine as EngineId);
      if (id) await enqueue("analyze", { answerId: id });
      return;
    }
    case "analyze": return analyze(d.answerId);
    case "verify": return verifyFix(d.fixId);
    case "techcheck": {
      const [f] = await db.select().from(schema.fixes).where(eq(schema.fixes.id, d.fixId));
      const [s] = await db.select().from(schema.wpSites).where(eq(schema.wpSites.clientId, f.clientId));
      if (!f || !s?.siteUrl) return;
      const r = await techCheck(f, new URL(s.siteUrl).origin);
      await logEvent(f.id, r.ok ? "tech_ok" : "tech_warn", "GEO Offset", r.note);
      return;
    }
    case "gsc": return gsc(d);
    case "weekly": return weekly();
    case "publish": return publishPost(d.postId);
    case "pdf": return renderPdf(d.html, d.footer);
    case "factscan": return runFactScan(d.clientId);
    case "socialSync": {
      if (d.accountId) return syncInbox(d.accountId, d.first);
      const accs = await db.select({ id: schema.socialAccounts.id }).from(schema.socialAccounts);
      for (const a of accs) await enqueue("socialSync", { accountId: a.id }, { jobId: `sync-${a.id}-${Math.floor(Date.now() / 300_000)}` });
      return;
    }
    case "socialStats": {
      if (d.accountId) return syncStats(d.accountId);
      const accs = await db.select({ id: schema.socialAccounts.id }).from(schema.socialAccounts);
      for (const a of accs) await enqueue("socialStats", { accountId: a.id });
      return;
    }
  }
}

const opts = (concurrency: number, limiter?: { max: number; duration: number }) => ({ connection: connection(), concurrency, limiter });

const workers = [
  // Gemini Free-Tier: max. ~10 Anfragen/Minute, daher gedrosselt
  new Worker("ai", handle, opts(1, { max: Number(process.env.AI_PER_MINUTE ?? 8), duration: 60_000 })),
  new Worker("crawl", handle, opts(1)),
  new Worker("fixes", handle, opts(2)),
  new Worker("sync", handle, opts(1)),
  new Worker("social", handle, opts(2)),
  // Veröffentlichen getrennt, damit große Video-Uploads den Posteingang nicht aufhalten
  new Worker("publish", handle, { ...opts(1), lockDuration: 15 * 60_000 }),
  // PDF-Berichte: eigener Strang, damit ein laufender Crawl den Download nicht blockiert
  new Worker("pdf", handle, opts(1)),
];
for (const w of workers) {
  w.on("failed", (job, err) => {
    if (err instanceof QuotaError) console.warn(`[${job?.name}] ${err.message}`);
    else console.error(`[${job?.name}] fehlgeschlagen:`, err.message);
  });
}

// Zeitpläne (Serverzeit Europe/Vienna über TZ)
await queue("sync").upsertJobScheduler("weekly-run", { pattern: process.env.WEEKLY_CRON ?? "0 3 * * 1" }, { name: "weekly", data: {} });
await queue("social").upsertJobScheduler("social-inbox", { every: Number(process.env.SOCIAL_SYNC_MINUTES ?? 10) * 60_000 }, { name: "socialSync", data: {} });
await queue("social").upsertJobScheduler("social-stats", { pattern: "30 5 * * *" }, { name: "socialStats", data: {} });
await queue("sync").upsertJobScheduler("gsc-daily", { pattern: "0 6 * * *" }, { name: "gsc", data: {} });

console.log("GEO Offset Worker läuft.");
const stop = async () => { await Promise.all(workers.map((w) => w.close())); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
