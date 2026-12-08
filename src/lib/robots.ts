/** Kleiner robots.txt-Parser (RFC 9309: längste passende Regel gewinnt, Allow bei Gleichstand). */

export type Group = { agents: string[]; rules: { allow: boolean; path: string }[] };

export function parseRobots(txt: string): { groups: Group[]; sitemaps: string[] } {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let cur: Group | null = null;
  let lastWasAgent = false;
  for (const line of txt.split(/\r?\n/)) {
    const l = line.replace(/#.*/, "").trim();
    const m = l.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(v.toLowerCase());
      lastWasAgent = true;
    } else if (k === "allow" || k === "disallow") {
      lastWasAgent = false;
      if (cur && (v || k === "allow")) cur.rules.push({ allow: k === "allow", path: v });
    } else if (k === "sitemap") {
      sitemaps.push(v);
    } else {
      lastWasAgent = false;
    }
  }
  return { groups, sitemaps };
}

function groupFor(groups: Group[], agent: string) {
  const a = agent.toLowerCase();
  const own = groups.filter((g) => g.agents.includes(a));
  if (own.length) return { rules: own.flatMap((g) => g.rules), explicit: true };
  return { rules: groups.filter((g) => g.agents.includes("*")).flatMap((g) => g.rules), explicit: false };
}

function matches(rule: string, path: string) {
  const re = new RegExp("^" + rule.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*").replace(/\\\$$/, "$"));
  return re.test(path);
}

export function isAllowed(groups: Group[], agent: string, path: string) {
  const { rules } = groupFor(groups, agent);
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) {
    if (!r.path || !matches(r.path, path)) continue;
    const len = r.path.length;
    if (!best || len > best.len || (len === best.len && r.allow)) best = { allow: r.allow, len };
  }
  return best ? best.allow : true;
}

/** KI-Crawler, deren Zugriff geprüft wird. */
export const AI_BOTS = [
  { agent: "GPTBot", owner: "OpenAI (Training)" },
  { agent: "OAI-SearchBot", owner: "ChatGPT-Suche" },
  { agent: "ChatGPT-User", owner: "ChatGPT beim Antworten" },
  { agent: "ClaudeBot", owner: "Anthropic" },
  { agent: "Claude-SearchBot", owner: "Claude-Suche" },
  { agent: "PerplexityBot", owner: "Perplexity" },
  { agent: "Google-Extended", owner: "Gemini (Training)" },
  { agent: "Googlebot", owner: "Google-Suche, AI Overviews" },
  { agent: "Bingbot", owner: "Bing, Copilot" },
  { agent: "Applebot-Extended", owner: "Apple Intelligence" },
];

export function botAccess(groups: Group[]) {
  const out: Record<string, "allowed" | "blocked" | "partial"> = {};
  for (const { agent } of AI_BOTS) {
    if (!isAllowed(groups, agent, "/")) out[agent] = "blocked";
    else {
      // "Teilweise" nur, wenn es für diesen Bot eigene Sperren gibt (Standard-Sperren wie /wp-admin/ zählen nicht).
      const g = groupFor(groups, agent);
      out[agent] = g.explicit && g.rules.some((r) => !r.allow && r.path && r.path !== "/") ? "partial" : "allowed";
    }
  }
  return out;
}

/**
 * Erzeugt eine robots.txt, in der die genannten Bots die Website lesen dürfen.
 * Bestehende Regeln bleiben erhalten; blockierende Gruppen nur für diese Bots werden ersetzt.
 * Geschützte Pfade (z. B. /buchung/) bleiben für alle gesperrt.
 */
export function allowBots(original: string, bots: string[], keepBlocked: string[] = []) {
  const lc = new Set(bots.map((b) => b.toLowerCase()));
  // In Blöcke zerlegen: eine Folge von User-agent-Zeilen plus die Regeln dahinter.
  type Block = { agents: string[]; body: string[] };
  const blocks: (Block | string)[] = [];
  let cur: Block | null = null, lastAgent = false;
  for (const line of original.split(/\r?\n/)) {
    const clean = line.replace(/#.*/, "").trim();
    const ua = clean.match(/^user-agent\s*:\s*(.+)$/i);
    const rule = /^(allow|disallow|crawl-delay)\s*:/i.test(clean);
    if (ua) {
      if (!cur || !lastAgent) { cur = { agents: [], body: [] }; blocks.push(cur); }
      cur.agents.push(ua[1].trim()); lastAgent = true;
    } else if (rule && cur) {
      cur.body.push(line); lastAgent = false;
    } else {
      cur = null; lastAgent = false; blocks.push(line);
    }
  }
  const out: string[] = [];
  for (const b of blocks) {
    if (typeof b === "string") { out.push(b); continue; }
    const keep = b.agents.filter((a) => !lc.has(a.toLowerCase()));
    if (!keep.length) continue;
    out.push(...keep.map((a) => `User-agent: ${a}`), ...b.body, "");
  }
  const body = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const add = bots.map((b) => [`User-agent: ${b}`, "Allow: /", ...keepBlocked.map((p) => `Disallow: ${p}`)].join("\n")).join("\n\n");
  return `${body}\n\n# GEO Offset: KI-Crawler zulassen\n${add}\n`;
}
