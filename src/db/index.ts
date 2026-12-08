import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const url = process.env.DATABASE_URL ?? "postgres://geo:geo@localhost:5432/geo";

const g = globalThis as unknown as { __offsetSql?: ReturnType<typeof postgres> };
export const sql = g.__offsetSql ?? postgres(url, { max: 5, idle_timeout: 30 });
if (process.env.NODE_ENV !== "production") g.__offsetSql = sql;

export const db = drizzle(sql, { schema });
export { schema };
