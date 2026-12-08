import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { metaConnectFull } from "@/lib/social/meta";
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
  const agency = state?.startsWith("agency.");
  const clientId = Number(state?.split(".")[0]);
  const back = (q: string) => Response.redirect(agency ? `${appUrl()}/integrationen?${q}` : `${appUrl()}/k/${clientId || ""}/social?tab=konten&${q}`);
  if (u.searchParams.get("error")) return back(`err=${encodeURIComponent("Meta-Verbindung abgebrochen.")}`);
  if (!state || state !== u.searchParams.get("state")) return back(`err=${encodeURIComponent("Sicherheitsprüfung fehlgeschlagen, bitte erneut verbinden.")}`);
  try {
    const { accounts: list, userToken } = await metaConnectFull(u.searchParams.get("code") ?? "");
    if (agency) {
      const igs = list.filter((a) => a.platform === "instagram");
      if (!igs.length) return back(`err=${encodeURIComponent("Kein Instagram-Business-Konto gefunden. Dein Agentur-Instagram muss ein Business- oder Creator-Konto sein und mit einer Facebook-Seite verknüpft sein.")}`);
      const key = token(12);
      await setSetting(`meta_pending_${key}`, { clientId: 0, at: Date.now(), data: seal({ list: igs, userToken }) });
      return back(`agency=${key}`);
    }
    if (!list.length) return back(`err=${encodeURIComponent("Keine Facebook-Seiten gefunden. Beim Login die Seiten des Kunden auswählen, und das Instagram-Konto muss mit der Seite verknüpft sein.")}`);
    const key = token(12);
    await setSetting(`meta_pending_${key}`, { clientId, at: Date.now(), data: seal(list) });
    return back(`pick=${key}`);
  } catch (e) {
    return back(`err=${encodeURIComponent((e as Error).message)}`);
  }
}
