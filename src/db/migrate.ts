import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import path from "node:path";

const url = process.env.DATABASE_URL ?? "postgres://geo:geo@localhost:5432/geo";
const sql = postgres(url, { max: 1 });
await migrate(drizzle(sql), { migrationsFolder: path.resolve(process.env.MIGRATIONS_DIR ?? "drizzle") });
console.log("Datenbank ist aktuell.");
await sql.end();
