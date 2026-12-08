import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { exchangeCode } from "@/lib/gsc";
import { appUrl } from "@/lib/settings";
import { enqueue } from "@/lib/queue";
import { ytConnect } from "@/lib/social/youtube";
import { saveAccounts } from "@/lib/social";

export async function GET(req: Request) {
  const u = new URL(req.url);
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
