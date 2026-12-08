import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { exchangeCode } from "@/lib/gsc";
import { appUrl } from "@/lib/settings";
import { enqueue } from "@/lib/queue";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const back = (q: string) => Response.redirect(`${appUrl()}/integrationen?${q}`);
  if (!(await currentUser())) return Response.redirect(`${appUrl()}/anmelden`);
  const jar = await cookies();
  const state = jar.get("g_state")?.value;
  jar.delete("g_state");
  if (u.searchParams.get("error")) return back(`err=${encodeURIComponent("Google-Verbindung abgebrochen.")}`);
  if (!state || state !== u.searchParams.get("state")) return back(`err=${encodeURIComponent("Sicherheitsprüfung fehlgeschlagen, bitte erneut verbinden.")}`);
  try {
    await exchangeCode(u.searchParams.get("code") ?? "");
    await enqueue("gsc", { days: 90 });
    return back(`ok=${encodeURIComponent("Search Console verbunden. Die letzten 90 Tage werden geladen.")}`);
  } catch (e) {
    return back(`err=${encodeURIComponent((e as Error).message)}`);
  }
}
