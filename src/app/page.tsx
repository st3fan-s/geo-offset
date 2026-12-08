import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";

export default async function Home() {
  await requireUser();
  const [c] = await db.select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.archived, false)).orderBy(schema.clients.name).limit(1);
  redirect(c ? `/k/${c.id}` : "/kunden/neu");
}
