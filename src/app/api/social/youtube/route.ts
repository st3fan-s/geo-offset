import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { googleConfigured } from "@/lib/gsc";
import { ytAuthUrl } from "@/lib/social/youtube";
import { token } from "@/lib/tokens";
import { appUrl } from "@/lib/settings";

/** YouTube-Kanal für einen Kunden verbinden (eigener Google-Login je Kanal). */
export async function GET(req: Request) {
  if (!(await currentUser())) return Response.redirect(`${appUrl()}/anmelden`);
  const clientId = Number(new URL(req.url).searchParams.get("client"));
  const back = `${appUrl()}/k/${clientId}/social?tab=konten`;
  if (!googleConfigured()) return Response.redirect(`${back}&err=${encodeURIComponent("GOOGLE_CLIENT_ID und GOOGLE_CLIENT_SECRET fehlen in der .env.")}`);
  const state = `yt.${clientId}.${token(16)}`;
  (await cookies()).set("g_state", state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 600, path: "/" });
  return Response.redirect(ytAuthUrl(state));
}
