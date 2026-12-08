import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

export async function getSetting<T>(key: string): Promise<T | null> {
  const [r] = await db.select().from(schema.settings).where(eq(schema.settings.key, key));
  return (r?.value as T) ?? null;
}

export async function setSetting(key: string, value: unknown) {
  await db.insert(schema.settings).values({ key, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } });
}

export async function deleteSetting(key: string) {
  await db.delete(schema.settings).where(eq(schema.settings.key, key));
}

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
