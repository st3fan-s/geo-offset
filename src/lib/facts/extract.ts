/**
 * Reine Hilfsfunktionen für das automatische Faktenblatt (ohne Datenbank, ohne KI):
 * Seitenauswahl, Fakten aus Schema.org und Impressum, Belegprüfung, Zusammenführen.
 */
import * as cheerio from "cheerio";

export type FactGroup = "Unternehmen" | "Kontakt" | "Standort" | "Angebot" | "Produkte" | "Preise" | "Öffnungszeiten" | "Referenzen" | "Social" | "Sonstiges";
export const GROUPS: FactGroup[] = ["Unternehmen", "Kontakt", "Standort", "Angebot", "Produkte", "Preise", "Öffnungszeiten", "Referenzen", "Social", "Sonstiges"];

export type RawFact = {
  group: FactGroup;
  label: string;
  value: string;
  url: string;
  quote: string;
  /** schema = aus JSON-LD, text = Muster im Seitentext, ai = von Gemini gelesen (Zitat geprüft) */
  via: "schema" | "text" | "ai";
};

export type PageKind = "impressum" | "about" | "contact" | "products" | "product" | "prices" | "faq" | "hours" | "home" | "other";

const RULES: [PageKind, RegExp, number][] = [
  ["impressum", /impressum|imprint|legal-notice|offenlegung|mentions-legales|colophon/, 10],
  ["contact", /kontakt|contact|anfahrt|standort|location|so-finden-sie-uns/, 8],
  ["about", /ueber-uns|uber-uns|über-uns|about|unternehmen|company|firma|team|geschichte|history|wir-sind|philosophie/, 8],
  ["hours", /oeffnungszeiten|öffnungszeiten|opening-hours|zeiten/, 7],
  ["prices", /preise|prices|pricing|tarife|kosten|preisliste/, 7],
  ["products", /produkte|products|leistungen|services|maschinen|machines|angebot|sortiment|portfolio|zimmer|rooms|speisekarte|menu/, 6],
  ["faq", /faq|haeufige-fragen|häufige-fragen|fragen/, 5],
];
const SKIP = /datenschutz|privacy|cookie|agb|terms|login|warenkorb|cart|checkout|newsletter|tag\/|category\/|author\/|page\/\d|\/feed|\?s=|wp-content|jobs?\b|karriere/;
const LANGS = ["de", "en", "fr", "it", "es", "nl", "pl", "cs", "hu", "sl", "hr", "ru", "zh"];

/** Sprache aus dem ersten Pfadsegment (/en/…), sonst null = Hauptsprache. */
export function pathLang(url: string) {
  const seg = new URL(url).pathname.split("/")[1]?.toLowerCase() ?? "";
  return LANGS.includes(seg) ? seg : null;
}

export function classify(url: string, anchor = ""): { kind: PageKind; score: number } {
  const u = new URL(url);
  if (u.pathname === "/" || /^\/[a-z]{2}\/?$/.test(u.pathname)) return { kind: "home", score: 9 };
  const hay = `${decodeURIComponent(u.pathname).toLowerCase()} ${anchor.toLowerCase()}`;
  if (SKIP.test(hay)) return { kind: "other", score: -10 };
  for (const [kind, re, score] of RULES) {
    if (re.test(hay)) {
      // Unterseiten von Produkt-/Leistungsbereichen sind einzelne Produkte (z. B. /produkte/cr15)
      const depth = u.pathname.split("/").filter(Boolean).length;
      if (kind === "products" && depth >= 2 && !re.test(u.pathname.split("/").filter(Boolean).at(-1) ?? "")) return { kind: "product", score: 5 };
      return { kind, score };
    }
  }
  return { kind: "other", score: 0 };
}

/**
 * Wählt die Seiten, auf denen Unternehmensfakten typischerweise stehen.
 * Hauptsprache zuerst; Sprachversionen nur wenige, damit Widersprüche zwischen Sprachen auffallen.
 */
export function pickPages(cands: { url: string; anchor?: string }[], mainLang: string, max = 24) {
  const seen = new Map<string, { url: string; kind: PageKind; score: number }>();
  for (const c of cands) {
    const key = c.url.replace(/\/$/, "");
    const { kind, score } = classify(c.url, c.anchor);
    const lang = pathLang(c.url);
    const foreign = lang !== null && lang !== mainLang;
    const s = score - (foreign ? 4 : 0) - Math.max(0, new URL(c.url).pathname.split("/").filter(Boolean).length - 3);
    const prev = seen.get(key);
    if (!prev || prev.score < s) seen.set(key, { url: c.url, kind, score: s });
  }
  const list = [...seen.values()].filter((p) => p.score > 0).sort((a, b) => b.score - a.score);
  const out: typeof list = [];
  const perKind = new Map<PageKind, number>();
  const cap: Partial<Record<PageKind, number>> = { home: 2, impressum: 2, contact: 2, about: 4, products: 4, product: 10, prices: 2, faq: 2, hours: 2 };
  let foreign = 0;
  for (const p of list) {
    if (out.length >= max) break;
    const n = perKind.get(p.kind) ?? 0;
    if (n >= (cap[p.kind] ?? 2)) continue;
    const lang = pathLang(p.url);
    if (lang && lang !== mainLang) { if (foreign >= 4) continue; foreign++; }
    perKind.set(p.kind, n + 1);
    out.push(p);
  }
  return out;
}

/** Links mit Ankertext (für die Seitenauswahl). */
export function anchors(html: string, base: string, host: string) {
  const $ = cheerio.load(html);
  const out: { url: string; anchor: string }[] = [];
  $("a[href]").each((_, el) => {
    try {
      const u = new URL($(el).attr("href")!, base);
      if (u.host.replace(/^www\./, "") !== host || !/^https?:$/.test(u.protocol)) return;
      u.hash = "";
      out.push({ url: u.toString(), anchor: $(el).text().replace(/\s+/g, " ").trim().slice(0, 80) });
    } catch { /* */ }
  });
  return out;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[ \s]+/g, " ").replace(/[„“”"'’‚‘]/g, "").trim();

/** Prüft, ob das Zitat wirklich auf der Seite steht (gegen erfundene Fakten). */
export function quoteFound(quote: string, pageText: string) {
  const q = norm(quote).replace(/[.…]+$/, "");
  if (q.length < 3) return false;
  const t = norm(pageText);
  if (t.includes(q)) return true;
  // Toleranz: Zitat in Teilen (KI kürzt mit "…")
  const parts = q.split(/\s*(?:…|\.\.\.)\s*/).filter((p) => p.length >= 8);
  return parts.length > 0 && parts.every((p) => t.includes(p));
}

/** Kurzer Textausschnitt rund um eine Fundstelle. */
export function snippet(text: string, needle: string, around = 70) {
  const i = text.toLowerCase().indexOf(needle.toLowerCase());
  if (i < 0) return needle;
  const a = Math.max(0, i - around), b = Math.min(text.length, i + needle.length + around);
  return `${a > 0 ? "…" : ""}${text.slice(a, b).trim()}${b < text.length ? "…" : ""}`;
}

/* ---------- Schema.org ---------- */

const ORG = /Organization|Corporation|LocalBusiness|Store|Hotel|Restaurant|Service|Company|Manufacturer|Dealer|Agency|Clinic|Dentist|Physician|Attorney|Accommodation|LodgingBusiness|FoodEstablishment|AutomotiveBusiness|HomeAndConstructionBusiness/;

function flat(o: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (x: unknown) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (x && typeof x === "object") {
      const r = x as Record<string, unknown>;
      if (r["@type"]) out.push(r);
      if (Array.isArray(r["@graph"])) walk(r["@graph"]);
      for (const [k, v] of Object.entries(r)) if (k !== "@graph" && typeof v === "object") walk(v);
    }
  };
  walk(o);
  return out;
}
const types = (r: Record<string, unknown>) => ([] as unknown[]).concat(r["@type"]).filter((t): t is string => typeof t === "string");
const str = (v: unknown): string | null => typeof v === "string" ? v.trim() || null : typeof v === "number" ? String(v) : null;

export function address(a: unknown): string | null {
  if (typeof a === "string") return a.trim() || null;
  if (!a || typeof a !== "object") return null;
  const r = a as Record<string, unknown>;
  const country = typeof r.addressCountry === "object" ? str((r.addressCountry as Record<string, unknown>)?.name) : str(r.addressCountry);
  const parts = [str(r.streetAddress), [str(r.postalCode), str(r.addressLocality)].filter(Boolean).join(" "), country].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function hours(r: Record<string, unknown>): string | null {
  const oh = r.openingHours;
  if (typeof oh === "string") return oh;
  if (Array.isArray(oh)) return oh.filter((x) => typeof x === "string").join("; ") || null;
  const spec = ([] as unknown[]).concat(r.openingHoursSpecification ?? []) as Record<string, unknown>[];
  const s = spec.map((x) => {
    const d = ([] as unknown[]).concat(x.dayOfWeek ?? []).map((v) => String(v).replace(/^https?:\/\/schema\.org\//, "")).join(", ");
    return d && x.opens ? `${d} ${x.opens}–${x.closes}` : null;
  }).filter(Boolean);
  return s.length ? s.join("; ") : null;
}

/** Fakten direkt aus JSON-LD (Organisation, Standort, Produkte, Angebote). */
export function schemaFacts(blocks: unknown[], url: string): RawFact[] {
  const out: RawFact[] = [];
  const add = (group: FactGroup, label: string, value: string | null, field: string) => {
    if (value) out.push({ group, label, value: value.slice(0, 300), url, quote: `Schema.org ${field}: ${value.slice(0, 160)}`, via: "schema" });
  };
  for (const r of blocks.flatMap(flat)) {
    const t = types(r);
    if (t.some((x) => ORG.test(x)) && !t.includes("WebSite") && !t.includes("WebPage")) {
      add("Unternehmen", "Firmenname", str(r.legalName) ?? str(r.name), "name");
      add("Unternehmen", "Gründungsjahr", str(r.foundingDate)?.slice(0, 4) ?? null, "foundingDate");
      add("Unternehmen", "UID-Nummer", str(r.vatID), "vatID");
      add("Unternehmen", "Beschreibung", str(r.description), "description");
      add("Kontakt", "Telefon", str(r.telephone), "telephone");
      add("Kontakt", "E-Mail", str(r.email)?.replace(/^mailto:/, "") ?? null, "email");
      add("Standort", "Adresse", address(r.address), "address");
      add("Öffnungszeiten", "Öffnungszeiten", hours(r), "openingHours");
      add("Preise", "Preisniveau", str(r.priceRange), "priceRange");
      const same = ([] as unknown[]).concat(r.sameAs ?? []).filter((x): x is string => typeof x === "string");
      if (same.length) add("Social", "Profile (sameAs)", same.join(", "), "sameAs");
    }
    if (t.includes("Product")) {
      const name = str(r.name);
      const offers = ([] as unknown[]).concat(r.offers ?? []) as Record<string, unknown>[];
      const price = offers.map((o) => str(o.price) ?? str(o.lowPrice)).find(Boolean);
      const cur = offers.map((o) => str(o.priceCurrency)).find(Boolean) ?? "";
      if (name && price) add("Preise", `${name} – Preis`, `${price} ${cur}`.trim(), "offers.price");
    }
  }
  return out;
}

/* ---------- Impressum und Kontakt (Muster im Text und in Links) ---------- */

const SOCIAL: [string, RegExp][] = [
  ["Facebook", /facebook\.com\/(?!sharer|share|dialog|plugins|tr\b)[^/?#\s]+/i],
  ["Instagram", /instagram\.com\/(?!p\/|share)[^/?#\s]+/i],
  ["LinkedIn", /linkedin\.com\/(company|in)\/[^/?#\s]+/i],
  ["YouTube", /youtube\.com\/(@|channel\/|c\/|user\/)[^/?#\s]+/i],
  ["TikTok", /tiktok\.com\/@[^/?#\s]+/i],
  ["X/Twitter", /(?:twitter|x)\.com\/(?!intent|share)[^/?#\s]+/i],
  ["Pinterest", /pinterest\.[a-z.]+\/(?!pin\/create)[^/?#\s]+/i],
];

export function textFacts(html: string, text: string, url: string): RawFact[] {
  const out: RawFact[] = [];
  const add = (group: FactGroup, label: string, value: string, quote: string) => out.push({ group, label, value, url, quote, via: "text" });
  const m = (re: RegExp) => text.match(re);
  let x: RegExpMatchArray | null;
  if ((x = m(/\bATU\s?\d{8}\b/))) add("Unternehmen", "UID-Nummer", x[0].replace(/\s/g, ""), snippet(text, x[0], 30));
  if ((x = m(/\bDE\s?\d{9}\b/)) && /ust|umsatzsteuer|vat/i.test(text)) add("Unternehmen", "USt-IdNr.", x[0].replace(/\s/g, ""), snippet(text, x[0], 30));
  if ((x = m(/\bFN\s?\d{1,6}\s?[a-z]\b/i))) add("Unternehmen", "Firmenbuchnummer", x[0].replace(/\s+/g, " ").toUpperCase().replace(/^FN ?/, "FN "), snippet(text, x[0], 40));
  if ((x = m(/\bHR[AB]\s?\d{2,7}\s?[A-Z]?\b/))) add("Unternehmen", "Handelsregister", x[0], snippet(text, x[0], 40));
  if ((x = m(/Firmenbuchgericht:?\s*((?:Landes|Handels)gericht\s+[A-ZÄÖÜ][\wäöüß.\- ]{2,30}?)(?=[,;.]|\s{2}|\s(?:UID|FN|Firmenbuch|Kammer|Behörde|Tel|E-Mail)|$)/))) add("Unternehmen", "Firmenbuchgericht", x[1].trim(), snippet(text, x[0], 20));
  const $ = cheerio.load(html);
  const mails = new Set<string>(), tels = new Set<string>();
  $('a[href^="mailto:"]').each((_, el) => { const v = ($(el).attr("href") ?? "").slice(7).split("?")[0].trim(); if (v.includes("@")) mails.add(decodeURIComponent(v).toLowerCase()); });
  $('a[href^="tel:"]').each((_, el) => { const v = ($(el).attr("href") ?? "").slice(4).trim(); if (v.replace(/\D/g, "").length >= 6) tels.add(decodeURIComponent(v)); });
  for (const v of [...mails].slice(0, 2)) add("Kontakt", "E-Mail", v, `Link mailto:${v}`);
  for (const v of [...tels].slice(0, 2)) add("Kontakt", "Telefon", v, `Link tel:${v}`);
  const social = new Map<string, string>();
  $("a[href]").each((_, el) => {
    const h = $(el).attr("href") ?? "";
    for (const [name, re] of SOCIAL) if (!social.has(name)) { const mm = h.match(re); if (mm) social.set(name, `https://${mm[0].replace(/^(www\.)?/, "")}`.replace(/^https:\/\/https?:\/\//, "https://")); }
  });
  for (const [name, link] of social) add("Social", name, link, `Link ${link}`);
  return out;
}

/* ---------- Zusammenführen ---------- */

export const normLabel = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[–—-]/g, " ").replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();
/** Werte vergleichen, ohne Leerzeichen, Satzzeichen und Groß/klein. Telefonnummern nur Ziffern. */
export function normValue(v: string, label = "") {
  if (/telefon|phone|fax|mobil/i.test(label)) return v.replace(/\D/g, "").replace(/^0043|^43/, "0").replace(/^00/, "");
  return v.toLowerCase().normalize("NFKC").replace(/[\s.,;:·•'"„“”()\-–—/]+/g, "").replace(/^https?:\/\/(www\.)?/, "");
}

export type Canon = {
  group: FactGroup;
  label: string;
  value: string;
  quote: string;
  sources: string[];
  alternatives: { value: string; sources: string[]; quote?: string }[];
};

/**
 * Fasst Rohfakten mit gleicher Bezeichnung zusammen. Gleiche Werte werden zu einem Fakt mit mehreren Quellen,
 * unterschiedliche Werte bleiben als Widerspruch erhalten. Mehrfachwerte (E-Mail, Telefon, Social) werden nicht als Widerspruch gewertet.
 */
export function mergeFacts(raw: RawFact[]): Canon[] {
  const multi = /^(e mail|telefon|fax|social|profile)|facebook|instagram|linkedin|youtube|tiktok|twitter|pinterest/;
  const byLabel = new Map<string, RawFact[]>();
  for (const f of raw) {
    const k = normLabel(f.label);
    byLabel.set(k, [...(byLabel.get(k) ?? []), f]);
  }
  const out: Canon[] = [];
  for (const [k, list] of byLabel) {
    const vals = new Map<string, RawFact[]>();
    for (const f of list) { const v = normValue(f.value, f.label); vals.set(v, [...(vals.get(v) ?? []), f]); }
    // Häufigster Wert zuerst; bei Gleichstand gewinnt der Fakt aus Hauptseiten (Schema vor Text vor KI)
    const rank = (fs: RawFact[]) => fs.length * 10 + (fs.some((f) => f.via === "schema") ? 2 : fs.some((f) => f.via === "text") ? 1 : 0);
    const sorted = [...vals.values()].sort((a, b) => rank(b) - rank(a));
    const uniq = (fs: RawFact[]) => [...new Set(fs.map((f) => f.url))];
    const pick = (fs: RawFact[]) => fs.find((f) => f.via === "ai") ?? fs[0];
    const isMulti = multi.test(k);
    const groups = isMulti ? sorted : [sorted[0]];
    for (const g of groups) {
      const best = pick(g);
      out.push({
        group: best.group, label: best.label, value: best.value, quote: best.quote, sources: uniq(g),
        alternatives: isMulti ? [] : sorted.slice(1).map((a) => ({ value: pick(a).value, sources: uniq(a), quote: pick(a).quote })),
      });
    }
  }
  return out;
}
