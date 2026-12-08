import { Shell } from "@/components/shell";
import { Head, Panel } from "@/components/ui";
import { createClient } from "../../actions";

export default function NewClient() {
  return (
    <Shell clientId={null} crumb="Kunde anlegen">
      <Head title="Neuen Kunden anlegen" text="Nach dem Anlegen startet sofort ein Website-Audit, und die Search-Console-Daten werden geladen, falls Google verbunden ist." />
      <Panel title="Stammdaten">
        <form action={createClient} className="form" style={{ maxWidth: 560 }}>
          <label>Name<input className="in" name="name" required placeholder="z. B. Brunner Physio Graz" /></label>
          <label>Domain<input className="in" name="domain" required placeholder="brunner-physio.at" /></label>
          <div className="frow">
            <label>Markt<select className="in" name="market" defaultValue="AT"><option value="AT">Österreich</option><option value="DE">Deutschland</option><option value="CH">Schweiz</option></select></label>
            <label>Sprache<select className="in" name="language" defaultValue="de"><option value="de">Deutsch</option><option value="en">Englisch</option></select></label>
          </div>
          <label>Ansprechperson beim Kunden <span className="hint">erscheint im Freigabe-Link</span><input className="in" name="contact" /></label>
          <div><button className="btn pri" type="submit">Kunde anlegen</button></div>
        </form>
      </Panel>
    </Shell>
  );
}
