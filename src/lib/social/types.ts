import type { schema } from "@/db";

export type Account = typeof schema.socialAccounts.$inferSelect;
export type Published = { externalId: string; permalink: string | null };
export type Comment = {
  kind: "comment" | "dm" | "mention";
  externalId: string; threadId: string | null; parentId: string | null; replyTo: string | null;
  contextTitle: string | null; contextUrl: string | null;
  authorName: string | null; authorId: string | null; own: boolean; text: string; at: Date;
  hidden?: boolean;
};
export type Stats = { followers: number | null; account: Record<string, number>; posts: Record<string, Record<string, number>> };
export type NewAccount = { platform: "youtube" | "instagram" | "facebook"; externalId: string; name: string; handle: string | null; avatar: string | null; auth: string; followers: number | null; pageId: string | null };
