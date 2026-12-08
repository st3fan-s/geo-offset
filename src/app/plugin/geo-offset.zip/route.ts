import { readFile } from "node:fs/promises";
import path from "node:path";
import { currentUser } from "@/lib/auth";

/** Liefert das fertig gepackte WordPress-Plugin aus (wird beim Docker-Build erzeugt). */
export async function GET() {
  if (!(await currentUser())) return new Response("Bitte anmelden.", { status: 401 });
  try {
    const buf = await readFile(path.join(process.cwd(), "public-plugin", "geo-offset.zip"));
    return new Response(new Uint8Array(buf), { headers: { "content-type": "application/zip", "content-disposition": "attachment; filename=geo-offset.zip" } });
  } catch {
    return new Response("Plugin-Paket fehlt. Mit `npm run plugin:zip` erzeugen.", { status: 404 });
  }
}
