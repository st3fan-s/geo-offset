import { Shell } from "@/components/shell";
import { Head, Panel } from "@/components/ui";
import { Icon } from "@/components/icon";
import { googleConfigured } from "@/lib/gsc";
import { geminiConfigured } from "@/lib/gemini";
import { serpapiConfigured } from "@/lib/serpapi";
import { getSetting, appUrl, deleteSetting } from "@/lib/settings";
import { quotaLeft, LIMITS } from "@/lib/quota";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { gscSyncNow } from "../actions";

async function disconnectGoogle() {
  "use server";
  await requireUser();
  await deleteSetting("google");
  redirect("/integrationen?ok=Google getrennt.");
}

function Row({ ok, title, text, children }: { ok: boolean; title: string; text: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className={`cn ${ok ? "on" : ""}`}>
      <b>{title}</b><p>{text}</p>
      <span className={`chip ${ok ? "grn" : "yel"}`} style={{ alignSelf: "flex-start" }}>{ok ? <><Icon n="check" /> Aktiv</> : "Nicht eingerichtet"}</span>
      {children}
    </div>
  );
}

export default async function Integrations() {
  const google = await getSetting<{ email?: string }>("google");
  const [gem, serp] = await Promise.all([quotaLeft("gemini"), quotaLeft("serpapi")]);
  return (
    <Shell clientId={null} crumb="Integrationen und Kontingente">
      <Head title="Integrationen und Gratis-Kontingente" text="Alle Dienste laufen im kostenlosen Rahmen. Schlüssel stehen in der .env-Datei auf dem Server, nicht in der Datenbank." />
      <Panel title="Dienste">
        <div className="conn">
          <Row ok={!!google} title="Google Search Console" text={google ? `Verbunden als ${google.email ?? "Google-Konto"}. Tägliche Synchronisierung um 06:00.` : googleConfigured() ? "Einmal mit deinem Google-Konto verbinden, danach werden alle Properties täglich geladen." : `GOOGLE_CLIENT_ID und GOOGLE_CLIENT_SECRET fehlen in der .env. Weiterleitungs-URL in der Google Cloud Console: ${appUrl()}/api/google/callback`}>
            <div className="acts" style={{ marginTop: 4 }}>
              {googleConfigured() && <a className="btn sm pri" href="/api/google/start">{google ? "Neu verbinden" : "Mit Google verbinden"}</a>}
              {google && <form action={gscSyncNow}><button className="btn sm" type="submit">Jetzt abgleichen</button></form>}
              {google && <form action={disconnectGoogle}><button className="btn sm ghost danger" type="submit">Trennen</button></form>}
            </div>
          </Row>
          <Row ok={geminiConfigured()} title="Gemini API (Free-Tier)" text={<>Fragt Gemini mit Google-Suche ab und wertet alle Antworten aus. Schlüssel kostenlos unter aistudio.google.com. Heute noch <b>{gem}</b> von {LIMITS.gemini.max} Aufrufen frei.</>} />
          <Row ok={serpapiConfigured()} title="SerpApi (Free)" text={<>AI Overviews und AI Mode für Kern-Prompts. Diesen Monat noch <b>{serp}</b> von {LIMITS.serpapi.max} Suchen frei.</>} />
          <Row ok title="ChatGPT, Claude, Perplexity, Copilot" text="Manuell: Prompts stellen und Antworten unter KI-Sichtbarkeit › Manuelle Abfrage einfügen." />
        </div>
      </Panel>
    </Shell>
  );
}
