import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { metaAuthUrl, metaConfigured } from "@/lib/social/meta";
import { token } from "@/lib/tokens";
import { appUrl } from "@/lib/settings";

export async function GET(req: Request) {
  if (!(await currentUser())) return Response.redirect(`${appUrl()}/anmelden`);
  const q = new URL(req.url).searchParams;
  const agency = q.get("agency") === "1";
  const clientId = agency ? 0 : Number(q.get("client"));
  const back = agency ? `${appUrl()}/integrationen?x=1` : `${appUrl()}/k/${clientId}/social?tab=konten`;
  if (!metaConfigured()) return Response.redirect(`${back}&err=${encodeURIComponent("META_APP_ID und META_APP_SECRET fehlen in der .env.")}`);
  const state = `${agency ? "agency" : clientId}.${token(16)}`;
  (await cookies()).set("m_state", state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 600, path: "/" });
  return Response.redirect(metaAuthUrl(state));
}
