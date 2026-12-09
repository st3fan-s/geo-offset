import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { authUrl, googleConfigured } from "@/lib/gsc";
import { GEMINI_SCOPES } from "@/lib/gemini";
import { token } from "@/lib/tokens";
import { appUrl } from "@/lib/settings";

export async function GET(req: Request) {
  if (!(await currentUser())) return Response.redirect(`${appUrl()}/anmelden`);
  if (!googleConfigured()) return Response.redirect(`${appUrl()}/integrationen?err=Google-Zugangsdaten fehlen in der .env.`);
  const gemini = new URL(req.url).searchParams.get("gemini") === "1";
  const state = `${gemini ? "gm." : ""}${token(16)}`;
  (await cookies()).set("g_state", state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 600, path: "/" });
  return Response.redirect(gemini ? authUrl(state, `${GEMINI_SCOPES} openid email`) : authUrl(state));
}
