import { Panel, fmtDate } from "@/components/ui";
import { Icon, Logo } from "@/components/icon";
import { getBrand, safeImg } from "@/lib/keyword-report";
import { appUrl } from "@/lib/settings";
import { clientForInvite, getInvite, inviteValid } from "@/lib/social/yt-invite";

export const metadata = { title: "YouTube verbinden · GEO Offset", robots: { index: false } };
export const dynamic = "force-dynamic";

const ERR: Record<string, string> = {
  abgebrochen: "Die Anmeldung bei Google wurde abgebrochen. Sie können es jederzeit erneut versuchen.",
  sicherheit: "Die Sicherheitsprüfung ist fehlgeschlagen, meist weil zwischen Start und Rückkehr zu viel Zeit vergangen ist. Bitte einfach erneut starten.",
  einrichtung: "Die Verbindung ist bei Ihrer Agentur noch nicht eingerichtet. Bitte geben Sie Ihrer Agentur kurz Bescheid.",
};

function googleError(m: string) {
  if (/insufficient|scope/i.test(m)) return "Google hat den Zugriff auf YouTube nicht freigegeben. Bitte erneut starten und auf der Google-Seite die Häkchen bei den YouTube-Berechtigungen setzen.";
  if (/keinen YouTube-Kanal/i.test(m)) return "Zu diesem Google-Konto gibt es keinen YouTube-Kanal. Bitte erneut starten und das Konto bzw. den Kanal wählen, unter dem Ihre Videos laufen.";
  if (/Refresh-Token/i.test(m)) return "Google hat die Freigabe nicht vollständig übermittelt. Bitte unter myaccount.google.com/permissions den Eintrag „GEO Offset“ entfernen und erneut verbinden.";
  return `Google meldet: ${m}`;
}

export default async function Connect({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ token }, sp, brand] = await Promise.all([params, searchParams, getBrand()]);
  const inv = await getInvite(token);
  const c = inv ? await clientForInvite(inv) : null;
  const logo = safeImg(brand.logo);
  const agency = brand.name || "Ihre Agentur";
  const host = new URL(appUrl()).host;
  const head = (
    <div className="pubhead" style={{ flexDirection: "row-reverse", justifyContent: "space-between" }}>
      <span className="brand">{logo ? <img src={logo} alt={agency} style={{ height: 60, maxWidth: 360, objectFit: "contain" }} /> : <><Logo />{agency}</>}</span>
      <span>{c ? `YouTube-Verbindung für ${c.name}` : "YouTube-Verbindung"}</span>
    </div>
  );

  if (!inviteValid(inv) || !c) {
    return (
      <div className="public" style={{ maxWidth: 720 }}>
        {head}
        <div className="head"><div><h1>Dieser Link ist nicht mehr gültig</h1><p>Einladungslinks gelten {inv ? "nur" : ""} 14 Tage oder wurden inzwischen durch einen neuen ersetzt. Bitte fordern Sie bei {agency} einen neuen Link an.</p></div></div>
      </div>
    );
  }

  const ok = sp.ok;
  const err = sp.err === "google" ? googleError(sp.m ?? "") : sp.err ? ERR[sp.err] ?? "Etwas ist schiefgelaufen. Bitte erneut versuchen." : null;
  const start = `/api/social/youtube/einladung?t=${token}`;

  if (ok) {
    return (
      <div className="public" style={{ maxWidth: 720 }}>
        {head}
        <div className="head"><div><h1>Fertig: „{ok}“ ist verbunden</h1><p>Vielen Dank. {agency} kann jetzt Kommentare auf Ihrem Kanal beantworten und die Statistiken für {c.name} auswerten. Sie können dieses Fenster schließen.</p></div></div>
        <Panel title="Gut zu wissen">
          <ul className="steps">
            <li>Ihr Passwort wurde nicht weitergegeben. Die Freigabe liegt verschlüsselt auf dem Server Ihrer Agentur.</li>
            <li>Sie können den Zugriff jederzeit unter <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">myaccount.google.com/permissions</a> beim Eintrag „GEO Offset“ wieder entfernen.</li>
            <li>Weiteren Kanal verbinden? <a href={start}>Noch einmal mit Google anmelden</a> und den anderen Kanal auswählen.</li>
          </ul>
        </Panel>
      </div>
    );
  }

  return (
    <div className="public" style={{ maxWidth: 720 }}>
      {head}
      <div className="head"><div>
        <h1>Ihren YouTube-Kanal mit {agency} verbinden</h1>
        <p>Damit {agency} Ihren Kanal für {c.name} betreuen kann, melden Sie sich einmal mit Ihrem Google-Konto an und bestätigen den Zugriff. Ihr Passwort bleibt bei Ihnen. Das dauert etwa eine Minute.</p>
      </div></div>

      {err && <div className="cn" role="alert" style={{ borderColor: "var(--red)" }}><b style={{ display: "flex", gap: 6, alignItems: "center", color: "var(--red)" }}><Icon n="alert" />Das hat nicht geklappt</b><p>{err}</p></div>}

      <Panel title="So geht’s">
        <ol className="steps">
          <li><b>Auf „Mit Google anmelden“ klicken</b> und das Google-Konto wählen, das Ihren YouTube-Kanal verwaltet. Haben Sie mehrere Kanäle, wählen Sie im nächsten Schritt den richtigen aus.</li>
          <li><b>Hinweis „Google hat diese App nicht überprüft“:</b> Das ist bei Werkzeugen normal, die eine Agentur selbst betreibt. Klicken Sie auf <b>Erweitert</b> und dann ganz unten auf den Link mit <b>{host} (unsicher)</b>.</li>
          <li><b>Häkchen bei allen YouTube-Berechtigungen setzen</b> und auf <b>Weiter</b> klicken. Danach kommen Sie automatisch hierher zurück.</li>
        </ol>
        <div className="acts" style={{ marginTop: 16 }}>
          <a className="btn pri" href={start}><Icon n="link" />Mit Google anmelden</a>
        </div>
        <p className="note" style={{ marginTop: 10 }}>Link gültig bis {fmtDate(new Date(inv.expiresAt))}</p>
      </Panel>

      <Panel title="Was die Agentur damit tun kann">
        <div className="conn">
          <div className="cn">
            <b style={{ display: "flex", gap: 6, alignItems: "center" }}><Icon n="check" />Erlaubt</b>
            <p>Kommentare lesen, beantworten und Spam ausblenden</p>
            <p>Aufrufe, Likes und Abonnenten auswerten</p>
            <p>Videos hochladen, die mit Ihnen abgestimmt sind</p>
          </div>
          <div className="cn">
            <b style={{ display: "flex", gap: 6, alignItems: "center" }}><Icon n="x" />Nicht möglich</b>
            <p>Ihr Passwort sehen oder ändern</p>
            <p>Ihren Kanal oder Ihr Google-Konto löschen</p>
            <p>Zahlungsdaten oder E-Mails einsehen</p>
          </div>
        </div>
        <p className="note" style={{ marginTop: 12 }}>Sie können den Zugriff jederzeit unter <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">myaccount.google.com/permissions</a> wieder entfernen.</p>
      </Panel>
    </div>
  );
}
