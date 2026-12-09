import { googleConfigured } from "@/lib/gsc";
import { inviteStart, inviteUrl } from "@/lib/social/yt-invite";

/** Öffentlich: Der Kunde startet von /verbinden/<token> aus die Google-Anmeldung. */
export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  if (!googleConfigured()) return Response.redirect(`${inviteUrl(t)}?err=einrichtung`);
  const url = await inviteStart(t);
  return Response.redirect(url ?? `${inviteUrl(t)}?err=abgelaufen`);
}
