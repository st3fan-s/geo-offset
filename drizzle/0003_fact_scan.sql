ALTER TABLE "facts" ADD COLUMN "status" text DEFAULT 'confirmed' NOT NULL;--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN "origin" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN "grp" text;--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN "quote" text;--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN "sources" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN "alternatives" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN "replaces_id" integer;--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN "updated_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "facts_client_idx" ON "facts" USING btree ("client_id","status");