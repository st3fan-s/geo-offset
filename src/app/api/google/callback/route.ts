import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { exchangeCode, tokenRequest } from "@/lib/gsc";
import { setSetting } from "@/lib/settings";
import { GEMINI_ACCOUNT_KEY } from "@/lib/gemini";
import { appUrl } from "@/lib/settings";
import { enqueue } from "@/lib/queue";
import { ytConnect } from "@/lib/social/youtube";
import { saveAccounts } from "@/lib/social";

export async function GET(req: Request) {
  const u = new URL(req.url);
  // Kunde verbindet seinen YouTube-Kanal per Einladungslink (ohne Login in GEO Offset).
  if (u.searchParams.get("state")?.startsWith("yti.")) return (await import("@/lib/social/yt-invite")).inviteCallback(req);
  if (!(await currentUser())) return Response.redirect(`${appUrl()}/anmelden`);
  const jar = await cookies();
  const state = jar.get("g_state")?.value;
  jar.delete("g_state");
  // YouTube-Verbindung eines Kunden: state = "yt.<kundenId>.<zufall>"
  const yt = state?.startsWith("yt.") ? Number(state.split(".")[1]) : null;
  const target = yt ? `${appUrl()}/k/${yt}/social?tab=konten` : `${appUrl()}/integrationen`;
  const back = (q: string) => Response.redirect(`${target}${target.includes("?") ? "&" : "?"}${q}`);
  if (u.searchParams.get("error")) return back(`err=${encodeURIComponent("Google-Verbindung abgebrochen.")}`);
  if (!state || state !== u.searchParams.get("state")) return back(`err=${encodeURIComponent("Sicherheitsprüfung fehlgeschlagen, bitte erneut verbinden.")}`);
  try {
    if (state.startsWith("gm.")) {
      const j = await tokenRequest({ code: u.searchParams.get("code") ?? "", grant_type: "authorization_code", redirect_uri: `${appUrl()}/api/google/callback` });
      if (!j.refresh_token) throw new Error("Google hat kein Refresh-Token geliefert. Zugriff unter myaccount.google.com/permissions entfernen und erneut verbinden.");
      const email = j.id_token ? JSON.parse(Buffer.from(j.id_token.split(".")[1], "base64url").toString()).email : undefined;
      await setSetting(GEMINI_ACCOUNT_KEY, { refresh_token: j.refresh_token, access_token: j.access_token, expires_at: Date.now() + j.expires_in * 1000, email });
      return back(`ok=${encodeURIComponent(`Gemini mit ${email ?? "deinem Google-Konto"} verbunden. Jetzt „Verbindung testen“ klicken.`)}`);
    }
    if (yt) {
      const list = await ytConnect(u.searchParams.get("code") ?? "");
      await saveAccounts(yt, list);
      return back(`ok=${encodeURIComponent(`YouTube-Kanal „${list[0].name}“ verbunden. Kommentare werden geladen.`)}`);
    }
    await exchangeCode(u.searchParams.get("code") ?? "");
    await enqueue("gsc", { days: 90 });
    return back(`ok=${encodeURIComponent("Search Console verbunden. Die letzten 90 Tage werden geladen.")}`);
  } catch (e) {
    return back(`err=${encodeURIComponent((e as Error).message)}`);
  }
}
