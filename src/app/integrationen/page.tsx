import { Shell } from "@/components/shell";
import { Head, Panel } from "@/components/ui";
import { Icon } from "@/components/icon";
import { googleConfigured } from "@/lib/gsc";
import { geminiConfigured, geminiAuthMode, MODEL } from "@/lib/gemini";
import { testGemini, disconnectGemini } from "../actions";
import { Submit } from "@/components/client";
import { serpapiConfigured } from "@/lib/serpapi";
import { getSetting, appUrl, deleteSetting } from "@/lib/settings";
import { quotaLeft, LIMITS } from "@/lib/quota";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { gscSyncNow, saveBrand } from "../actions";
import { getBrand, safeImg } from "@/lib/keyword-report";
import { metaConfigured, metaRedirect, metaVerifyToken } from "@/lib/social/meta";
import { CopyButton } from "@/components/client";
import { getAgency } from "@/lib/social";
import { unseal } from "@/lib/seal";
import type { NewAccount } from "@/lib/social/types";
import { agencyPick, metaTokenConnect } from "../social-actions";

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

export default async function Integrations({ searchParams }: { searchParams: Promise<{ agency?: string }> }) {
  const sp = await searchParams;
  const agency = await getAgency();
  const pend = sp.agency ? await getSetting<{ clientId: number; data: string }>(`meta_pending_${sp.agency}`) : null;
  const agencyCands = pend && pend.clientId === 0 ? unseal<{ list: NewAccount[] }>(pend.data).list : [];
  const google = await getSetting<{ email?: string }>("google");
  const [gemOk, gemMode] = await Promise.all([geminiConfigured(), geminiAuthMode()]);
  const [gem, serp, brand] = await Promise.all([quotaLeft("gemini"), quotaLeft("serpapi"), getBrand()]);
  const logo = safeImg(brand.logo);
  return (
    <Shell clientId={null} crumb="Integrationen und Kontingente">
      <Head title="Integrationen und Gratis-Kontingente" text="Alle Dienste laufen im kostenlosen Rahmen. Schlüssel stehen in der .env-Datei auf dem Server, nicht in der Datenbank." />
      {agencyCands.length > 0 && (
        <Panel title="Welches Instagram ist dein Agentur-Konto?">
          <form action={agencyPick} className="form">
            <input type="hidden" name="key" value={sp.agency} />
            <div className="pick">{agencyCands.map((a) => <label key={a.externalId}><input type="radio" name="ig" value={a.externalId} defaultChecked={agencyCands.length === 1} required /><span>@{a.handle}<small className="note" style={{ display: "block" }}>{a.followers ?? "?"} Follower</small></span></label>)}</div>
            <div><button className="btn pri" type="submit"><Icon n="check" />Als Abfragekonto verwenden</button></div>
          </form>
        </Panel>
      )}
      <Panel title="Dienste">
        <div className="conn">
          <Row ok={!!google} title="Google Search Console" text={google ? `Verbunden als ${google.email ?? "Google-Konto"}. Tägliche Synchronisierung um 06:00.` : googleConfigured() ? "Einmal mit deinem Google-Konto verbinden, danach werden alle Properties täglich geladen." : `GOOGLE_CLIENT_ID und GOOGLE_CLIENT_SECRET fehlen in der .env. Weiterleitungs-URL in der Google Cloud Console: ${appUrl()}/api/google/callback`}>
            <div className="acts" style={{ marginTop: 4 }}>
              {googleConfigured() && <a className="btn sm pri" href="/api/google/start">{google ? "Neu verbinden" : "Mit Google verbinden"}</a>}
              {google && <form action={gscSyncNow}><button className="btn sm" type="submit">Jetzt abgleichen</button></form>}
              {google && <form action={disconnectGoogle}><button className="btn sm ghost danger" type="submit">Trennen</button></form>}
            </div>
          </Row>
          <Row ok={gemOk} title="Gemini API (Free-Tier)" text={<>Fragt Gemini mit Google-Suche ab und wertet alle Antworten aus. {gemMode ? <>Angemeldet per {gemMode}, Modell {MODEL()}.</> : <>Mit deinem Google-Konto verbinden (gleicher Google-Zugang wie bei der Search Console, kein Schlüssel nötig).</>} Heute noch <b>{gem}</b> von {LIMITS.gemini.max} Aufrufen frei.</>}>
            <div className="acts" style={{ marginTop: 4 }}>
              {googleConfigured() && gemMode !== "Dienstkonto" && <a className={`btn sm ${gemMode === "Google-Konto" ? "" : "pri"}`} href="/api/google/start?gemini=1">{gemMode === "Google-Konto" ? "Neu verbinden" : "Mit Google verbinden"}</a>}
              {gemOk && <form action={testGemini}><Submit className="btn sm" pendingText="Teste…">Verbindung testen</Submit></form>}
              {gemMode === "Google-Konto" && <form action={disconnectGemini}><button className="btn sm ghost danger" type="submit">Trennen</button></form>}
            </div>
          </Row>
          <Row ok={serpapiConfigured()} title="SerpApi (Free)" text={<>AI Overviews und AI Mode für Kern-Prompts. Diesen Monat noch <b>{serp}</b> von {LIMITS.serpapi.max} Suchen frei.</>} />
          <Row ok={googleConfigured()} title="YouTube (Social)" text={<>Nutzt denselben Google-OAuth-Client. In der Google Cloud Console zusätzlich die <b>YouTube Data API v3</b> aktivieren. Kanäle verbindest du je Kunde unter Social › Konten. Kostenloses Tageskontingent: 10.000 Einheiten.</>} />
          <Row ok={metaConfigured()} title="Instagram und Facebook (Meta-App)" text={metaConfigured() ? "Meta-App eingerichtet. Konten verbindest du je Kunde unter Social › Konten." : "META_APP_ID und META_APP_SECRET fehlen in der .env. Anleitung unten."} />
          <Row ok={!!agency} title="Agentur-Instagram (Abfragekonto)" text={agency ? <>Öffentliche Daten von Kunden-Konten werden über <b>@{agency.username}</b> abgerufen. Kunden-Instagram fügst du unter Social › Konten per Link hinzu.</> : "Dein eigenes Instagram-Business- oder Creator-Konto (mit Facebook-Seite verknüpft). Darüber lädt GEO Offset Follower, Beiträge, Likes und Kommentare von Kunden-Konten nur per Profil-Link, ohne Kunden-Zugang."}>
            {metaConfigured() && <div className="acts" style={{ marginTop: 4 }}><a className="btn sm pri" href="/api/meta/start?agency=1">{agency ? "Anderes Konto wählen" : "Agentur-Instagram verbinden"}</a></div>}
            {metaConfigured() && (
              <details className="note" style={{ marginTop: 8 }}>
                <summary style={{ cursor: "pointer" }}>Facebook-Login klappt nicht? Zugangstoken einfügen</summary>
                <ol style={{ margin: "6px 0", paddingLeft: 18 }}>
                  <li>Den <a href="https://developers.facebook.com/tools/explorer/" target="_blank" rel="noreferrer">Graph API Explorer</a> öffnen und rechts deine App „GEO Offset“ wählen.</li>
                  <li>Bei „Benutzer oder Seite“ <b>Benutzer-Token</b> wählen, Berechtigungen hinzufügen: pages_show_list, pages_read_engagement, instagram_basic, business_management.</li>
                  <li><b>Generate Access Token</b> klicken, die Facebook-Seite deines Agentur-Instagram auswählen und bestätigen.</li>
                  <li>Den Token (beginnt mit EAA) kopieren und hier einfügen. GEO Offset verlängert ihn automatisch auf 60 Tage, die Seiten-Zugänge laufen nicht ab.</li>
                </ol>
                <form action={metaTokenConnect} className="compose">
                  <input className="in" name="token" type="password" autoComplete="off" placeholder="EAA…" aria-label="Zugangstoken" required />
                  <button className="btn sm pri" type="submit" style={{ height: 40 }}>Verbinden</button>
                </form>
              </details>
            )}
          </Row>
          <Row ok title="ChatGPT, Claude, Perplexity, Copilot" text="Manuell: Prompts stellen und Antworten unter KI-Sichtbarkeit › Manuelle Abfrage einfügen." />
        </div>
      </Panel>
      <Panel title="Agentur für Berichte" sub="Kopf der PDF-Berichte und der Kundenansicht">
        <form action={saveBrand} className="form">
          <div style={{ display: "flex", alignItems: "center", gap: 14, minHeight: 48 }}>{logo ? <img src={logo} alt="Aktuelles Logo" style={{ maxHeight: 40, maxWidth: 200, objectFit: "contain" }} /> : <span className="note">Kein Logo, im Bericht steht der Name.</span>}</div>
          <div className="frow"><label>Agenturname<input className="in" name="name" defaultValue={brand.name} /></label><label>Website <span className="hint">optional, steht in der Fußzeile</span><input className="in" name="website" defaultValue={brand.website} placeholder="www.example.at" /></label></div>
          <label>Neues Logo <span className="hint">SVG, PNG, JPG oder WebP, max. 400 KB</span><input className="in" type="file" name="logo" accept="image/svg+xml,image/png,image/jpeg,image/webp" /></label>
          <div className="frow"><label className="check"><input type="checkbox" name="noLogo" />Ohne Logo</label><label className="check"><input type="checkbox" name="resetLogo" />Standard-Logo wiederherstellen</label></div>
          <div><button className="btn" type="submit"><Icon n="check" />Speichern</button></div>
        </form>
      </Panel>
      <Panel title="Meta-App einrichten (einmalig, kostenlos)" sub="für Instagram und Facebook">
        <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8, fontSize: 14 }}>
          <li>Auf <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">developers.facebook.com/apps</a> eine App anlegen, Typ <b>Business</b>, verknüpft mit deinem Business Portfolio.</li>
          <li>Produkte hinzufügen: <b>Facebook Login for Business</b>, <b>Instagram</b> (API-Einrichtung mit Facebook Login) und <b>Messenger</b>.</li>
          <li>Unter Facebook Login › Einstellungen als gültige OAuth-Weiterleitungs-URI eintragen: <span className="cpy"><code>{metaRedirect()}</code><CopyButton text={metaRedirect()} /></span></li>
          <li>Unter Einstellungen › Allgemein App-ID und App-Geheimcode kopieren und in <code>/opt/geo-offset/.env</code> als <code>META_APP_ID</code> und <code>META_APP_SECRET</code> eintragen, dann <code>docker compose up -d</code>. Nutzt deine App „Facebook Login for Business“ mit Konfiguration, zusätzlich <code>META_CONFIG_ID</code> setzen.</li>
          <li>Optional für Sofort-Benachrichtigung statt Abgleich alle 10 Minuten: Webhooks für <b>Page</b> (feed, messages) und <b>Instagram</b> (comments, mentions, messages) mit Rückruf-URL <span className="cpy"><code>{appUrl()}/api/meta/webhook</code><CopyButton text={`${appUrl()}/api/meta/webhook`} /></span> und Verify-Token <span className="cpy"><code>{metaVerifyToken()}</code><CopyButton text={metaVerifyToken()} /></span></li>
        </ol>
        <p className="note" style={{ marginTop: 12 }}>Die App bleibt im Entwicklungsmodus oder wird ohne Prüfung live geschaltet: Für Seiten und Instagram-Konten, die dein Business Portfolio verwaltet, reicht der Standardzugriff. Kunden-Konten deshalb im Meta Business Suite als Partner-Asset freigeben lassen.</p>
      </Panel>
    </Shell>
  );
}
