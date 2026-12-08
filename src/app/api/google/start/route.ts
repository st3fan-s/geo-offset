import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { authUrl, googleConfigured } from "@/lib/gsc";
import { token } from "@/lib/tokens";
import { appUrl } from "@/lib/settings";

export async function GET() {
  if (!(await currentUser())) return Response.redirect(`${appUrl()}/anmelden`);
  if (!googleConfigured()) return Response.redirect(`${appUrl()}/integrationen?err=Google-Zugangsdaten fehlen in der .env.`);
  const state = token(16);
  (await cookies()).set("g_state", state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 600, path: "/" });
  return Response.redirect(authUrl(state));
}
