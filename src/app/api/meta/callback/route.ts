import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { metaConnect } from "@/lib/social/meta";
import { appUrl, setSetting } from "@/lib/settings";
import { seal } from "@/lib/seal";
import { token } from "@/lib/tokens";

/** Nach dem Facebook-Login: alle Seiten und Instagram-Konten kurz zwischenspeichern, Auswahl im Tool. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  if (!(await currentUser())) return Response.redirect(`${appUrl()}/anmelden`);
  const jar = await cookies();
  const state = jar.get("m_state")?.value;
  jar.delete("m_state");
  const clientId = Number(state?.split(".")[0]);
  const back = (q: string) => Response.redirect(`${appUrl()}/k/${clientId || ""}/social?tab=konten&${q}`);
  if (u.searchParams.get("error")) return back(`err=${encodeURIComponent("Meta-Verbindung abgebrochen.")}`);
  if (!state || state !== u.searchParams.get("state")) return back(`err=${encodeURIComponent("Sicherheitsprüfung fehlgeschlagen, bitte erneut verbinden.")}`);
  try {
    const list = await metaConnect(u.searchParams.get("code") ?? "");
    if (!list.length) return back(`err=${encodeURIComponent("Keine Facebook-Seiten gefunden. Beim Login die Seiten des Kunden auswählen, und das Instagram-Konto muss mit der Seite verknüpft sein.")}`);
    const key = token(12);
    await setSetting(`meta_pending_${key}`, { clientId, at: Date.now(), data: seal(list) });
    return back(`pick=${key}`);
  } catch (e) {
    return back(`err=${encodeURIComponent((e as Error).message)}`);
  }
}
