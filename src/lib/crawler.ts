import * as cheerio from "cheerio";
import { parseRobots, botAccess, isAllowed } from "./robots";

export type PageResult = {
  url: string;
  status: number | null;
  title: string | null;
  metaDescription: string | null;
  canonical: string | null;
  h1: string | null;
  wordCount: number;
  jsonldTypes: string[];
  jsonld: unknown[];
  imagesMissingAlt: string[];
  links: string[];
  noindex: boolean;
  loadMs: number;
  text: string;
  redirectedTo?: string;
};

export type CrawlResult = {
  origin: string;
  robotsTxt: string | null;
  llmsTxt: string | null;
  botAccess: Record<string, "allowed" | "blocked" | "partial">;
  firewallBlocked: string[];
  pages: PageResult[];
  brokenLinks: Map<string, string[]>; // Ziel-URL -> verweisende Seiten
  jsOnly: Map<string, number>;
};

const UA = "Mozilla/5.0 (compatible; GEO-Offset-Audit/1.0; +https://geo.eatto100.de)";
const SKIP_EXT = /\.(jpe?g|png|gif|webp|avif|svg|pdf|zip|mp4|mp3|webm|docx?|xlsx?|pptx?|ics|xml|json|css|js)(\?|$)/i;

export function normalize(href: string, base: string, host: string): string | null {
  try {
    const u = new URL(href, base);
    if (!/^https?:$/.test(u.protocol)) return null;
    if (u.host.replace(/^www\./, "") !== host) return null;
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|replytocom)/.test(k)) u.searchParams.delete(k);
    if (SKIP_EXT.test(u.pathname)) return null;
    if (/\/(wp-admin|wp-json|wp-login\.php|feed)\b/.test(u.pathname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export async function get(url: string, ua = UA, timeout = 15000) {
  const t0 = Date.now();
  const r = await fetch(url, { headers: { "user-agent": ua, accept: "text/html,*/*" }, redirect: "follow", signal: AbortSignal.timeout(timeout) });
  const text = (r.headers.get("content-type") ?? "").includes("text") ? await r.text() : "";
  return { status: r.status, text, url: r.url, ms: Date.now() - t0, type: r.headers.get("content-type") ?? "" };
}

function jsonldTypes(blocks: unknown[]): string[] {
  const out = new Set<string>();
  const walk = (o: unknown) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (o && typeof o === "object") {
      const t = (o as Record<string, unknown>)["@type"];
      if (typeof t === "string") out.add(t);
      if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && out.add(x));
      for (const v of Object.values(o)) if (typeof v === "object") walk(v);
    }
  };
  blocks.forEach(walk);
  return [...out];
}

export function parsePage(html: string, url: string, host: string) {
  const $ = cheerio.load(html);
  const jsonld: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try { jsonld.push(JSON.parse($(el).text())); } catch { /* ungültiges JSON-LD */ }
  });
  const links = new Set<string>();
  $("a[href]").each((_, el) => { const n = normalize($(el).attr("href")!, url, host); if (n) links.add(n); });
  const imagesMissingAlt: string[] = [];
  $("img").each((_, el) => {
    const alt = $(el).attr("alt");
    const src = $(el).attr("src") ?? $(el).attr("data-src");
    if (src && (alt === undefined || alt.trim() === "") && $(el).attr("role") !== "presentation" && $(el).attr("aria-hidden") !== "true") {
      try { imagesMissingAlt.push(new URL(src, url).toString()); } catch { /* */ }
    }
  });
  $("script,style,noscript,template,svg").remove();
  const text = $("body").text().replace(/\s+/g, " ").trim();
  const robots = ($('meta[name="robots"]').attr("content") ?? "").toLowerCase();
  return {
    title: $("title").first().text().trim() || null,
    metaDescription: $('meta[name="description"]').attr("content")?.trim() || null,
    canonical: $('link[rel="canonical"]').attr("href") ?? null,
    h1: $("h1").first().text().replace(/\s+/g, " ").trim() || null,
    wordCount: text ? text.split(" ").length : 0,
    jsonld,
    jsonldTypes: jsonldTypes(jsonld),
    imagesMissingAlt: [...new Set(imagesMissingAlt)],
    links: [...links],
    noindex: robots.includes("noindex"),
    text,
  };
}

export async function sitemapUrls(origin: string, fromRobots: string[], host: string, limit: number) {
  const queue = fromRobots.length ? [...fromRobots] : [`${origin}/sitemap.xml`, `${origin}/wp-sitemap.xml`, `${origin}/sitemap_index.xml`];
  const urls = new Set<string>();
  const seen = new Set<string>();
  while (queue.length && urls.size < limit && seen.size < 30) {
    const sm = queue.shift()!;
    if (seen.has(sm)) continue;
    seen.add(sm);
    try {
      const r = await fetch(sm, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) continue;
      const xml = await r.text();
      const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
      if (/<sitemapindex/i.test(xml)) queue.push(...locs);
      else for (const l of locs) { const n = normalize(l, origin, host); if (n) urls.add(n); }
    } catch { /* weiter */ }
  }
  return [...urls].slice(0, limit);
}

/** Crawlt eine Website (nur HTML, ohne JavaScript) und prüft zusätzlich KI-Crawler-Zugriff. */
export async function crawlSite(domain: string, opts: { maxPages?: number; concurrency?: number; onProgress?: (n: number) => void; renderSample?: (urls: string[]) => Promise<Map<string, number>> } = {}): Promise<CrawlResult> {
  const max = opts.maxPages ?? Number(process.env.CRAWL_MAX_PAGES ?? 300);
  const conc = opts.concurrency ?? 4;
  const host = domain.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
  const bare = domain.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const home = await get(`https://${bare}/`).catch(() => get(`http://${bare}/`));
  const origin = new URL(home.url).origin;

  const robots = await get(`${origin}/robots.txt`).catch(() => null);
  const robotsTxt = robots && robots.status === 200 && !/<html/i.test(robots.text) ? robots.text : null;
  const parsed = parseRobots(robotsTxt ?? "");
  const llms = await get(`${origin}/llms.txt`).catch(() => null);
  const llmsTxt = llms && llms.status === 200 && !/<html/i.test(llms.text.slice(0, 500)) ? llms.text : null;

  // Blockiert eine Firewall KI-Crawler, obwohl robots.txt sie erlaubt?
  const firewallBlocked: string[] = [];
  for (const [bot, ua] of [["GPTBot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)"], ["ClaudeBot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)"], ["PerplexityBot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)"]]) {
    try {
      const r = await fetch(origin + "/", { headers: { "user-agent": ua }, signal: AbortSignal.timeout(10000) });
      if (r.status === 403 || r.status === 401 || r.status === 429 || r.status === 503) firewallBlocked.push(bot);
    } catch { /* */ }
  }

  const seeds = await sitemapUrls(origin, parsed.sitemaps, host, max);
  const queue: string[] = [origin + "/", ...seeds];
  const queued = new Set(queue);
  const pages: PageResult[] = [];
  const inbound = new Map<string, Set<string>>();
  const statusOf = new Map<string, number | null>();

  async function worker() {
    while (queue.length && pages.length < max) {
      const url = queue.shift()!;
      if (!isAllowed(parsed.groups, "GEO-Offset-Audit", new URL(url).pathname)) continue;
      let res: PageResult;
      try {
        const r = await get(url);
        statusOf.set(url, r.status);
        const isHtml = r.type.includes("html");
        const p = isHtml ? parsePage(r.text, r.url, host) : null;
        res = {
          url, status: r.status, loadMs: r.ms, redirectedTo: r.url !== url ? r.url : undefined,
          title: p?.title ?? null, metaDescription: p?.metaDescription ?? null, canonical: p?.canonical ?? null, h1: p?.h1 ?? null,
          wordCount: p?.wordCount ?? 0, jsonld: p?.jsonld ?? [], jsonldTypes: p?.jsonldTypes ?? [], imagesMissingAlt: p?.imagesMissingAlt ?? [],
          links: p?.links ?? [], noindex: p?.noindex ?? false, text: p?.text.slice(0, 8000) ?? "",
        };
      } catch {
        statusOf.set(url, null);
        res = { url, status: null, loadMs: 0, title: null, metaDescription: null, canonical: null, h1: null, wordCount: 0, jsonld: [], jsonldTypes: [], imagesMissingAlt: [], links: [], noindex: false, text: "" };
      }
      pages.push(res);
      opts.onProgress?.(pages.length);
      for (const l of res.links) {
        if (!inbound.has(l)) inbound.set(l, new Set());
        inbound.get(l)!.add(url);
        if (!queued.has(l) && queued.size < max * 3) { queued.add(l); queue.push(l); }
      }
    }
  }
  await Promise.all(Array.from({ length: conc }, worker));

  const brokenLinks = new Map<string, string[]>();
  for (const [target, from] of inbound) {
    const s = statusOf.get(target);
    if (s !== undefined && (s === null || s >= 400)) brokenLinks.set(target, [...from]);
  }

  // Stichprobe: Wie viel Text erscheint erst mit JavaScript?
  let jsOnly = new Map<string, number>();
  if (opts.renderSample) {
    const sample = pages.filter((p) => p.status === 200).sort((a, b) => b.links.length - a.links.length).slice(0, 5).map((p) => p.url);
    try { jsOnly = await opts.renderSample(sample); } catch { /* Browser nicht verfügbar */ }
  }

  return { origin, robotsTxt, llmsTxt, botAccess: botAccess(parsed.groups), firewallBlocked, pages, brokenLinks, jsOnly };
}
