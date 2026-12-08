import { Logo } from "@/components/icon";

export const metadata = { title: "Datenschutz · GEO Offset" };

const contact = process.env.PRIVACY_CONTACT || "den Betreiber dieser Website";

/** Öffentliche Datenschutzerklärung, u. a. für die Meta-App (URL zur Datenschutzrichtlinie). */
export default function Privacy() {
  return (
    <div className="public" style={{ maxWidth: 820 }}>
      <div className="pubhead"><span className="brand"><Logo />GEO Offset</span><span>Datenschutzerklärung</span></div>
      <div className="head"><div><h1>Datenschutzerklärung</h1><p>GEO Offset ist ein internes Werkzeug einer Agentur zur Betreuung der Websites und Social-Media-Konten ihrer Kunden. Es ist nicht öffentlich nutzbar.</p></div></div>
      <div className="panel" style={{ padding: 24, lineHeight: 1.6 }}>
        <h3>Verantwortlich</h3>
        <p>Verantwortlich für die Datenverarbeitung ist {contact}.</p>
        <h3>Welche Daten verarbeitet werden</h3>
        <p>Wenn ein Facebook-, Instagram- oder YouTube-Konto verbunden wird, speichert GEO Offset die dafür nötigen Zugangstokens verschlüsselt sowie öffentliche Kontodaten (Name, Profilbild, Follower), Beiträge, Kommentare, Nachrichten und Statistiken dieser Konten. Bei öffentlich abgerufenen Instagram-Profilen werden nur öffentlich sichtbare Daten geladen (Follower, Beiträge, Likes, Kommentaranzahl).</p>
        <h3>Zweck</h3>
        <p>Die Daten dienen ausschließlich dazu, Beiträge im Auftrag der Kunden zu planen und zu veröffentlichen, auf Kommentare und Nachrichten zu antworten und Auswertungen für die Kunden zu erstellen. Es erfolgt keine Weitergabe an Dritte und keine Nutzung für Werbung.</p>
        <h3>Speicherort und Dauer</h3>
        <p>Alle Daten liegen auf einem eigenen Server der Agentur in der EU. Wird ein Konto getrennt, werden die Zugangsdaten gelöscht. Übrige Daten werden gelöscht, sobald die Betreuung des Kunden endet.</p>
        <h3>Löschung von Daten</h3>
        <p>Sie können die Verbindung jederzeit in den Einstellungen Ihres Facebook-, Instagram- oder Google-Kontos unter „Apps und Websites“ entfernen. Für die Löschung aller gespeicherten Daten wenden Sie sich an {contact}. Die Löschung erfolgt innerhalb von 30 Tagen.</p>
        <h3>Ihre Rechte</h3>
        <p>Sie haben das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch sowie das Recht auf Beschwerde bei der zuständigen Datenschutzbehörde (in Österreich: Datenschutzbehörde, dsb.gv.at).</p>
      </div>
    </div>
  );
}
