import { takeQuota } from "./quota";

type Block = { type?: string; snippet?: string; title?: string; list?: Block[]; reference_indexes?: number[] };
type Ref = { link?: string; index?: number };

export const serpapiConfigured = () => !!process.env.SERPAPI_KEY;

function blocksToText(blocks: Block[] = [], depth = 0): string {
  return blocks.map((b) => {
    const own = [b.title, b.snippet].filter(Boolean).join(" ");
    const pre = b.type === "list" || depth > 0 ? "- " : "";
    return (own ? pre + own : "") + (b.list ? "\n" + blocksToText(b.list, depth + 1) : "");
  }).filter(Boolean).join("\n");
}

async function call(params: Record<string, string>) {
  const key = process.env.SERPAPI_KEY;
  if (!key) throw new Error("SERPAPI_KEY fehlt (kostenloses Konto auf serpapi.com).");
  await takeQuota("serpapi");
  const u = new URL("https://serpapi.com/search.json");
  for (const [k, v] of Object.entries({ ...params, api_key: key })) u.searchParams.set(k, v);
  const r = await fetch(u, { signal: AbortSignal.timeout(60000) });
  const j = await r.json();
  if (j.error) throw new Error(`SerpApi: ${j.error}`);
  return j;
}

const geo = (market: string, lang: string) => ({ gl: market.toLowerCase(), hl: lang });

export type SerpAnswer = { text: string; citedUrls: string[] } | null;

/** Google AI Mode. */
export async function askAiMode(q: string, market: string, lang: string): Promise<SerpAnswer> {
  const j = await call({ engine: "google_ai_mode", q, ...geo(market, lang) });
  const text = j.reconstructed_markdown ?? blocksToText(j.text_blocks);
  if (!text) return null;
  return { text, citedUrls: ((j.references ?? []) as Ref[]).map((r) => r.link!).filter(Boolean) };
}

/** AI Overview in der normalen Google-Suche. null = Google zeigt keine AI Overview. */
export async function askAiOverview(q: string, market: string, lang: string): Promise<SerpAnswer> {
  const j = await call({ engine: "google", q, ...geo(market, lang) });
  let ao = j.ai_overview;
  if (ao?.page_token && !ao.text_blocks) {
    const k = await call({ engine: "google_ai_overview", page_token: ao.page_token });
    ao = k.ai_overview;
  }
  if (!ao?.text_blocks) return null;
  return { text: blocksToText(ao.text_blocks), citedUrls: ((ao.references ?? []) as Ref[]).map((r) => r.link!).filter(Boolean) };
}
