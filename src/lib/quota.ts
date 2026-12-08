import { sql } from "drizzle-orm";
import { db, schema } from "@/db";

/** Gratis-Kontingente (Stand Dez. 2026, per .env anpassbar). */
export const LIMITS = {
  gemini: { per: "day" as const, max: Number(process.env.GEMINI_DAILY_LIMIT ?? 400) },
  serpapi: { per: "month" as const, max: Number(process.env.SERPAPI_MONTHLY_LIMIT ?? 240) },
};
export type Service = keyof typeof LIMITS;

const period = (s: Service) => {
  const d = new Date().toISOString();
  return LIMITS[s].per === "day" ? d.slice(0, 10) : d.slice(0, 7);
};

export async function quotaLeft(s: Service) {
  const [r] = await db.select().from(schema.quotaUsage)
    .where(sql`${schema.quotaUsage.service} = ${s} and ${schema.quotaUsage.period} = ${period(s)}`);
  return LIMITS[s].max - (r?.used ?? 0);
}

/** Bucht n Einheiten; wirft, wenn das Kontingent erschöpft ist. */
export async function takeQuota(s: Service, n = 1) {
  const p = period(s);
  const [r] = await db.insert(schema.quotaUsage).values({ service: s, period: p, used: n })
    .onConflictDoUpdate({ target: [schema.quotaUsage.service, schema.quotaUsage.period], set: { used: sql`${schema.quotaUsage.used} + ${n}` } })
    .returning();
  if (r.used > LIMITS[s].max) throw new QuotaError(s);
}

export class QuotaError extends Error {
  constructor(public service: Service) {
    super(`Gratis-Kontingent für ${service} ist für diesen Zeitraum aufgebraucht.`);
  }
}
