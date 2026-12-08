CREATE TABLE "answers" (
	"id" serial PRIMARY KEY NOT NULL,
	"prompt_id" integer NOT NULL,
	"client_id" integer NOT NULL,
	"engine" text NOT NULL,
	"via" text NOT NULL,
	"text" text NOT NULL,
	"cited_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"analysis" jsonb,
	"analysis_error" text,
	"mentioned" boolean,
	"rank" integer,
	"sentiment" real,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"domain" text NOT NULL,
	"gsc_property" text,
	"language" text DEFAULT 'de' NOT NULL,
	"market" text DEFAULT 'AT' NOT NULL,
	"approval_token" text NOT NULL,
	"monitor_token" text NOT NULL,
	"contact_name" text,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clients_approval_token_unique" UNIQUE("approval_token"),
	CONSTRAINT "clients_monitor_token_unique" UNIQUE("monitor_token")
);
--> statement-breakpoint
CREATE TABLE "competitors" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"name" text NOT NULL,
	"domain" text
);
--> statement-breakpoint
CREATE TABLE "crawls" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"pages_crawled" integer DEFAULT 0 NOT NULL,
	"health" integer,
	"robots_txt" text,
	"llms_txt" text,
	"bot_access" jsonb,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "facts" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"label" text NOT NULL,
	"value" text NOT NULL,
	"source_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fix_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"fix_id" integer NOT NULL,
	"action" text NOT NULL,
	"actor" text NOT NULL,
	"note" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fixes" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"type" text NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"why" text NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"payload" jsonb NOT NULL,
	"targets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"impact" text DEFAULT 'medium' NOT NULL,
	"helps" text,
	"status" text DEFAULT 'proposed' NOT NULL,
	"needs_client_approval" boolean DEFAULT false NOT NULL,
	"client_decision" text,
	"client_comment" text,
	"prompt_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"wrong_claim" text,
	"source" text,
	"dedupe_key" text,
	"live_at" timestamp with time zone,
	"verify_at" timestamp with time zone,
	"verify_result" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gsc_rows" (
	"client_id" integer NOT NULL,
	"day" date NOT NULL,
	"query" text NOT NULL,
	"page" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"position" real NOT NULL,
	CONSTRAINT "gsc_rows_client_id_day_query_page_pk" PRIMARY KEY("client_id","day","query","page")
);
--> statement-breakpoint
CREATE TABLE "issues" (
	"id" serial PRIMARY KEY NOT NULL,
	"crawl_id" integer NOT NULL,
	"client_id" integer NOT NULL,
	"code" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fix_id" integer
);
--> statement-breakpoint
CREATE TABLE "pages" (
	"id" serial PRIMARY KEY NOT NULL,
	"crawl_id" integer NOT NULL,
	"url" text NOT NULL,
	"status" integer,
	"title" text,
	"meta_description" text,
	"canonical" text,
	"h1" text,
	"word_count" integer,
	"jsonld_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"images_missing_alt" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"broken_links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"noindex" boolean DEFAULT false NOT NULL,
	"js_only_ratio" real,
	"load_ms" integer
);
--> statement-breakpoint
CREATE TABLE "prompts" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"text" text NOT NULL,
	"language" text DEFAULT 'de' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"core" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quota_usage" (
	"service" text NOT NULL,
	"period" text NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "quota_usage_service_period_pk" PRIMARY KEY("service","period")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "wp_sites" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" integer NOT NULL,
	"pairing_code" text,
	"pairing_expires" timestamp with time zone,
	"site_url" text,
	"secret" text,
	"preview_token" text,
	"plugin_version" text,
	"wp_version" text,
	"seo_plugin" text,
	"permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"connected_at" timestamp with time zone,
	"last_seen" timestamp with time zone,
	"last_error" text,
	CONSTRAINT "wp_sites_client_id_unique" UNIQUE("client_id")
);
--> statement-breakpoint
ALTER TABLE "answers" ADD CONSTRAINT "answers_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answers" ADD CONSTRAINT "answers_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitors" ADD CONSTRAINT "competitors_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawls" ADD CONSTRAINT "crawls_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facts" ADD CONSTRAINT "facts_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_events" ADD CONSTRAINT "fix_events_fix_id_fixes_id_fk" FOREIGN KEY ("fix_id") REFERENCES "public"."fixes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixes" ADD CONSTRAINT "fixes_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_rows" ADD CONSTRAINT "gsc_rows_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_crawl_id_crawls_id_fk" FOREIGN KEY ("crawl_id") REFERENCES "public"."crawls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_crawl_id_crawls_id_fk" FOREIGN KEY ("crawl_id") REFERENCES "public"."crawls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompts" ADD CONSTRAINT "prompts_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_sites" ADD CONSTRAINT "wp_sites_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "answers_client_idx" ON "answers" USING btree ("client_id","asked_at");--> statement-breakpoint
CREATE INDEX "answers_prompt_idx" ON "answers" USING btree ("prompt_id","engine");--> statement-breakpoint
CREATE UNIQUE INDEX "fixes_dedupe_idx" ON "fixes" USING btree ("client_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "pages_crawl_idx" ON "pages" USING btree ("crawl_id");