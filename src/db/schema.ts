import {
  pgTable, serial, text, integer, boolean, timestamp, jsonb, real, date, uniqueIndex, index, primaryKey,
} from "drizzle-orm/pg-core";

/* ---------- Zugang ---------- */

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Schlüssel/Wert-Speicher für Integrationen (Google-Token usw.). */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/* ---------- Kunden ---------- */

export const clients = pgTable("clients", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  domain: text("domain").notNull(),
  /** z. B. "sc-domain:example.at" oder "https://example.at/" */
  gscProperty: text("gsc_property"),
  language: text("language").default("de").notNull(),
  market: text("market").default("AT").notNull(),
  /** Token für Freigabe-Link und Monitoring-Link (ohne Login). */
  approvalToken: text("approval_token").notNull().unique(),
  monitorToken: text("monitor_token").notNull().unique(),
  contactName: text("contact_name"),
  archived: boolean("archived").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Faktenblatt: Wahrheit, gegen die KI-Antworten geprüft werden. */
export const facts = pgTable("facts", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  value: text("value").notNull(),
  sourceUrl: text("source_url"),
  /** confirmed = gilt als Wahrheit; suggested = von der Website gelesen, wartet auf Stefans Bestätigung; rejected = verworfen. */
  status: text("status").$type<FactStatus>().default("confirmed").notNull(),
  /** manual = von Hand eingetragen, scan = von der Website gelesen. */
  origin: text("origin").$type<"manual" | "scan">().default("manual").notNull(),
  /** Gruppe im Faktenblatt, z. B. Unternehmen, Kontakt, Produkte. */
  grp: text("grp"),
  /** Wörtliches Zitat von der Quellseite (Beleg). */
  quote: text("quote"),
  /** Alle Seiten, auf denen der Wert steht. */
  sources: jsonb("sources").$type<string[]>().default([]).notNull(),
  /** Abweichende Werte auf anderen Seiten (Widerspruch auf der Website). */
  alternatives: jsonb("alternatives").$type<FactAlternative[]>().default([]).notNull(),
  /** Vorschlag ersetzt beim Übernehmen diesen bestätigten Fakt (Website sagt inzwischen etwas anderes). */
  replacesId: integer("replaces_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("facts_client_idx").on(t.clientId, t.status)]);

export type FactStatus = "confirmed" | "suggested" | "rejected";
export type FactAlternative = { value: string; sources: string[]; quote?: string };

export const competitors = pgTable("competitors", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  domain: text("domain"),
});

/* ---------- KI-Sichtbarkeit ---------- */

export const prompts = pgTable("prompts", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  language: text("language").default("de").notNull(),
  active: boolean("active").default(true).notNull(),
  /** Kern-Prompts gehen auch an SerpApi (AI Overviews / AI Mode), weil das Kontingent klein ist. */
  core: boolean("core").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type Analysis = {
  mentioned: boolean;
  rank: number | null;
  brandsInOrder: string[];
  competitorsMentioned: string[];
  sentiment: number; // -1..1
  descriptors: string[];
  citedUrls: string[];
  claims: { claim: string; factLabel: string | null; verdict: "ok" | "wrong" | "unknown"; expected?: string }[];
};

export const answers = pgTable("answers", {
  id: serial("id").primaryKey(),
  promptId: integer("prompt_id").notNull().references(() => prompts.id, { onDelete: "cascade" }),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  engine: text("engine").notNull(),
  /** auto = API/SerpApi, manual = von Stefan eingefügt */
  via: text("via").notNull(),
  text: text("text").notNull(),
  citedUrls: jsonb("cited_urls").$type<string[]>().default([]).notNull(),
  analysis: jsonb("analysis").$type<Analysis>(),
  analysisError: text("analysis_error"),
  mentioned: boolean("mentioned"),
  rank: integer("rank"),
  sentiment: real("sentiment"),
  askedAt: timestamp("asked_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("answers_client_idx").on(t.clientId, t.askedAt), index("answers_prompt_idx").on(t.promptId, t.engine)]);

/* ---------- Site-Audit ---------- */

export const crawls = pgTable("crawls", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  status: text("status").default("queued").notNull(), // queued | running | done | failed
  error: text("error"),
  pagesCrawled: integer("pages_crawled").default(0).notNull(),
  health: integer("health"),
  robotsTxt: text("robots_txt"),
  llmsTxt: text("llms_txt"),
  botAccess: jsonb("bot_access").$type<Record<string, "allowed" | "blocked" | "partial">>(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const pages = pgTable("pages", {
  id: serial("id").primaryKey(),
  crawlId: integer("crawl_id").notNull().references(() => crawls.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  status: integer("status"),
  title: text("title"),
  metaDescription: text("meta_description"),
  canonical: text("canonical"),
  h1: text("h1"),
  wordCount: integer("word_count"),
  jsonldTypes: jsonb("jsonld_types").$type<string[]>().default([]).notNull(),
  imagesMissingAlt: jsonb("images_missing_alt").$type<string[]>().default([]).notNull(),
  brokenLinks: jsonb("broken_links").$type<string[]>().default([]).notNull(),
  noindex: boolean("noindex").default(false).notNull(),
  /** Anteil Text, der erst mit JavaScript sichtbar wird (0..1), nur bei Stichprobe gesetzt. */
  jsOnlyRatio: real("js_only_ratio"),
  loadMs: integer("load_ms"),
}, (t) => [index("pages_crawl_idx").on(t.crawlId)]);

export const issues = pgTable("issues", {
  id: serial("id").primaryKey(),
  crawlId: integer("crawl_id").notNull().references(() => crawls.id, { onDelete: "cascade" }),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  severity: text("severity").notNull(), // error | warning | ai | notice
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  urls: jsonb("urls").$type<string[]>().default([]).notNull(),
  fixId: integer("fix_id"),
});

/* ---------- Fixes ---------- */

export type FixType = "jsonld" | "robots" | "llms_txt" | "meta" | "redirect" | "alt_text" | "faq" | "draft";
export type FixStatus =
  | "proposed" | "staging" | "awaiting_client" | "approved" | "live" | "verifying" | "verified" | "reopened" | "rolled_back" | "rejected" | "manual";

export const fixes = pgTable("fixes", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  type: text("type").$type<FixType>().notNull(),
  category: text("category").notNull(),
  title: text("title").notNull(),
  why: text("why").notNull(),
  evidence: jsonb("evidence").$type<{ tone: "red" | "yel" | "grn" | "cyan"; text: string }[]>().default([]).notNull(),
  /** Inhalt des Fixes, Struktur je Typ, siehe src/lib/fixes.ts */
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  /** Seiten, auf die der Fix wirkt (Pfade); "*" = ganze Website */
  targets: jsonb("targets").$type<string[]>().default([]).notNull(),
  impact: text("impact").default("medium").notNull(), // high | medium | low
  helps: text("helps"),
  status: text("status").$type<FixStatus>().default("proposed").notNull(),
  needsClientApproval: boolean("needs_client_approval").default(false).notNull(),
  clientDecision: text("client_decision"), // approved | rejected
  clientComment: text("client_comment"),
  /** Prompts, die nach 7 Tagen erneut gestellt werden. */
  promptIds: jsonb("prompt_ids").$type<number[]>().default([]).notNull(),
  /** Falsche Aussage, die nach der Nachmessung verschwunden sein soll. */
  wrongClaim: text("wrong_claim"),
  source: text("source"), // audit | ai | manual
  dedupeKey: text("dedupe_key"),
  liveAt: timestamp("live_at", { withTimezone: true }),
  verifyAt: timestamp("verify_at", { withTimezone: true }),
  verifyResult: text("verify_result"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("fixes_dedupe_idx").on(t.clientId, t.dedupeKey)]);

export const fixEvents = pgTable("fix_events", {
  id: serial("id").primaryKey(),
  fixId: integer("fix_id").notNull().references(() => fixes.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  actor: text("actor").notNull(),
  note: text("note"),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
});

/* ---------- WordPress-Verbindung ---------- */

export const wpSites = pgTable("wp_sites", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().unique().references(() => clients.id, { onDelete: "cascade" }),
  pairingCode: text("pairing_code"),
  pairingExpires: timestamp("pairing_expires", { withTimezone: true }),
  siteUrl: text("site_url"),
  secret: text("secret"),
  previewToken: text("preview_token"),
  pluginVersion: text("plugin_version"),
  wpVersion: text("wp_version"),
  seoPlugin: text("seo_plugin"),
  permissions: jsonb("permissions").$type<Record<string, boolean>>().default({}).notNull(),
  connectedAt: timestamp("connected_at", { withTimezone: true }),
  lastSeen: timestamp("last_seen", { withTimezone: true }),
  lastError: text("last_error"),
});

/* ---------- Google Search Console ---------- */

export const gscRows = pgTable("gsc_rows", {
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
  query: text("query").notNull(),
  page: text("page").notNull(),
  clicks: integer("clicks").notNull(),
  impressions: integer("impressions").notNull(),
  position: real("position").notNull(),
}, (t) => [primaryKey({ columns: [t.clientId, t.day, t.query, t.page] })]);

/* ---------- Kontingente (Gemini, SerpApi) ---------- */

export const quotaUsage = pgTable("quota_usage", {
  service: text("service").notNull(),
  period: text("period").notNull(), // "2026-12-08" oder "2026-12"
  used: integer("used").default(0).notNull(),
}, (t) => [primaryKey({ columns: [t.service, t.period] })]);

/* ---------- Social ---------- */

export type Platform = "youtube" | "instagram" | "facebook";

/** Verbundenes Social-Konto eines Kunden (YouTube-Kanal, Instagram-Business-Konto, Facebook-Seite). */
export const socialAccounts = pgTable("social_accounts", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  platform: text("platform").$type<Platform>().notNull(),
  externalId: text("external_id").notNull(),
  name: text("name").notNull(),
  handle: text("handle"),
  avatar: text("avatar"),
  /** Verschlüsselte Zugangsdaten (Refresh-Token bzw. Seiten-Token). */
  auth: text("auth").notNull(),
  /** "full" = voller Zugang über Login, "public" = nur öffentliche Daten per Link (Instagram Business Discovery). */
  mode: text("mode").$type<"full" | "public">().default("full").notNull(),
  /** Bei Instagram: ID der verknüpften Facebook-Seite (für DMs). */
  pageId: text("page_id"),
  followers: integer("followers"),
  status: text("status").$type<"ok" | "error">().default("ok").notNull(),
  lastError: text("last_error"),
  lastSync: timestamp("last_sync", { withTimezone: true }),
  connectedAt: timestamp("connected_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("social_accounts_uniq").on(t.clientId, t.platform, t.externalId)]);

/** Hochgeladene Bilder und Videos. Öffentlich abrufbar über /media/<file> (zufälliger Name), damit Meta sie laden kann. */
export const media = pgTable("media", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  file: text("file").notNull().unique(),
  originalName: text("original_name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type PostStatus = "draft" | "review" | "client" | "changes" | "scheduled" | "publishing" | "published" | "partial" | "failed";

export const posts = pgTable("posts", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  caption: text("caption").default("").notNull(),
  mediaIds: jsonb("media_ids").$type<number[]>().default([]).notNull(),
  accountIds: jsonb("account_ids").$type<number[]>().default([]).notNull(),
  /** YouTube: Sichtbarkeit nach dem Hochladen. */
  ytPrivacy: text("yt_privacy").$type<"public" | "unlisted" | "private">().default("public").notNull(),
  /** Instagram: Bild/Karussell als Beitrag, Video als Reel oder Story. */
  igKind: text("ig_kind").$type<"feed" | "reel" | "story">().default("feed").notNull(),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  status: text("status").$type<PostStatus>().default("draft").notNull(),
  needsClientApproval: boolean("needs_client_approval").default(true).notNull(),
  author: text("author").notNull(),
  proofBy: text("proof_by"),
  proofAt: timestamp("proof_at", { withTimezone: true }),
  clientBy: text("client_by"),
  clientAt: timestamp("client_at", { withTimezone: true }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("posts_client_sched").on(t.clientId, t.scheduledAt)]);

/** Ergebnis je Zielkonto (ein Beitrag kann auf mehrere Konten gehen). */
export const postTargets = pgTable("post_targets", {
  id: serial("id").primaryKey(),
  postId: integer("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  accountId: integer("account_id").notNull().references(() => socialAccounts.id, { onDelete: "cascade" }),
  status: text("status").$type<"pending" | "published" | "failed">().default("pending").notNull(),
  externalId: text("external_id"),
  permalink: text("permalink"),
  error: text("error"),
  stats: jsonb("stats").$type<Record<string, number>>().default({}).notNull(),
  statsAt: timestamp("stats_at", { withTimezone: true }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
}, (t) => [uniqueIndex("post_targets_uniq").on(t.postId, t.accountId)]);

/** Interne Kommentare und Kundenanmerkungen zu einem Beitrag. */
export const postNotes = pgTable("post_notes", {
  id: serial("id").primaryKey(),
  postId: integer("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  author: text("author").notNull(),
  fromClient: boolean("from_client").default(false).notNull(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type InboxKind = "comment" | "dm" | "mention";

/** Posteingang: Kommentare, Direktnachrichten und Erwähnungen von allen Konten. */
export const inbox = pgTable("inbox", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  accountId: integer("account_id").notNull().references(() => socialAccounts.id, { onDelete: "cascade" }),
  kind: text("kind").$type<InboxKind>().notNull(),
  externalId: text("external_id").notNull(),
  /** Kommentar: ID des Beitrags; DM: ID der Unterhaltung. */
  threadId: text("thread_id"),
  parentId: text("parent_id"),
  /** DM: Empfänger-ID für die Antwort. */
  replyTo: text("reply_to"),
  contextTitle: text("context_title"),
  contextUrl: text("context_url"),
  authorName: text("author_name"),
  authorId: text("author_id"),
  /** Nachricht vom eigenen Konto (eigene Antworten in Unterhaltungen). */
  own: boolean("own").default(false).notNull(),
  text: text("text").default("").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull(),
  status: text("status").$type<"open" | "done">().default("open").notNull(),
  hidden: boolean("hidden").default(false).notNull(),
  reply: text("reply"),
  repliedAt: timestamp("replied_at", { withTimezone: true }),
  repliedBy: text("replied_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("inbox_uniq").on(t.accountId, t.kind, t.externalId), index("inbox_client_status").on(t.clientId, t.status, t.at)]);

/** Tageswerte je Konto (Follower, Reichweite …), für Verlauf und Statistiken. */
export const socialDaily = pgTable("social_daily", {
  accountId: integer("account_id").notNull().references(() => socialAccounts.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
  followers: integer("followers"),
  metrics: jsonb("metrics").$type<Record<string, number>>().default({}).notNull(),
}, (t) => [primaryKey({ columns: [t.accountId, t.day] })]);

/** Beiträge eines Kontos mit öffentlichen Kennzahlen (auch solche, die nicht über GEO Offset gepostet wurden). */
export const socialPosts = pgTable("social_posts", {
  id: serial("id").primaryKey(),
  accountId: integer("account_id").notNull().references(() => socialAccounts.id, { onDelete: "cascade" }),
  externalId: text("external_id").notNull(),
  caption: text("caption"),
  permalink: text("permalink"),
  mediaType: text("media_type"),
  thumb: text("thumb"),
  at: timestamp("at", { withTimezone: true }).notNull(),
  likes: integer("likes"),
  comments: integer("comments"),
  views: integer("views"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("social_posts_uniq").on(t.accountId, t.externalId)]);
