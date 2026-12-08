import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Shell } from "@/components/shell";
import { Head, Panel } from "@/components/ui";
import { Icon } from "@/components/icon";
import { CopyButton, Submit } from "@/components/client";
import { loadClient } from "../data";
import { appUrl } from "@/lib/settings";
import * as A from "../../../actions";

export default async function Settings({ params }: { params: Promise<{ id: string }> }) {
  const c = await loadClient(params);
  const [facts, comps, prompts] = await Promise.all([
    db.select().from(schema.facts).where(eq(schema.facts.clientId, c.id)).orderBy(schema.facts.id),
    db.select().from(schema.competitors).where(eq(schema.competitors.clientId, c.id)).orderBy(schema.competitors.id),
    db.select().from(schema.prompts).where(eq(schema.prompts.clientId, c.id)).orderBy(schema.prompts.id),
  ]);
  const hidden = <input type="hidden" name="clientId" value={c.id} />;
  const del = (action: (fd: FormData) => Promise<void>, id: number, label: string) => (
    <form action={action}>{hidden}<input type="hidden" name="id" value={id} /><button className="btn sm ghost" type="submit" aria-label={label}><Icon n="trash" /></button></form>
  );
  return (
    <Shell clientId={c.id} crumb="Einstellungen">
      <Head title={`Einstellungen für ${c.name}`} text="Das Faktenblatt ist die Wahrheit, gegen die alle KI-Antworten geprüft werden. Die Prompts sind die Fragen, die echte Kunden der KI stellen." />
      <div className="grid g2e">
        <Panel title="Faktenblatt" sub={`${facts.length} Fakten`}>
          <div className="listedit">
            {facts.map((f) => <div key={f.id}><span><b>{f.label}:</b> {f.value}{f.sourceUrl && <small> · {f.sourceUrl}</small>}</span>{del(A.deleteFact, f.id, `${f.label} löschen`)}</div>)}
            {!facts.length && <p className="note">Zum Beispiel: Öffnungszeiten, Adresse, Preise ab, Anzahl Zimmer, Gründungsjahr, Leistungen, Parken.</p>}
          </div>
          <form action={A.addFact} className="form" style={{ marginTop: 12 }}>{hidden}
            <div className="frow"><label>Bezeichnung<input className="in" name="label" placeholder="Öffnungszeiten Pool" required /></label><label>Wert<input className="in" name="value" placeholder="täglich 07:00–22:00" required /></label></div>
            <label>Seite, auf der das steht <span className="hint">optional, z. B. /spa. Dort landet ein Korrektur-FAQ.</span><input className="in" name="source" placeholder="/spa" /></label>
            <div><button className="btn" type="submit"><Icon n="plus" />Fakt hinzufügen</button></div>
          </form>
        </Panel>
        <Panel title="Prompts" sub={`${prompts.filter((p) => p.active).length} aktiv`} className="">
          <span id="prompts" />
          <div className="listedit">
            {prompts.map((p) => (
              <div key={p.id}>
                <span style={{ opacity: p.active ? 1 : 0.55 }}>{p.text} {p.core && <span className="chip ai">Kern</span>}</span>
                <span style={{ display: "flex", gap: 4 }}>
                  <form action={A.updatePrompt}>{hidden}<input type="hidden" name="id" value={p.id} /><input type="hidden" name="op" value="active" /><button className="btn sm ghost" type="submit">{p.active ? "Pausieren" : "Aktivieren"}</button></form>
                  <form action={A.updatePrompt}>{hidden}<input type="hidden" name="id" value={p.id} /><input type="hidden" name="op" value="core" /><button className="btn sm ghost" type="submit" title="Kern-Prompts werden auch in AI Overviews und AI Mode geprüft (kleines Gratis-Kontingent)">{p.core ? "Kein Kern" : "Kern"}</button></form>
                  <form action={A.updatePrompt}>{hidden}<input type="hidden" name="id" value={p.id} /><input type="hidden" name="op" value="delete" /><button className="btn sm ghost" type="submit" aria-label="Löschen"><Icon n="trash" /></button></form>
                </span>
              </div>
            ))}
          </div>
          <form action={A.addPrompts} className="form" style={{ marginTop: 12 }}>{hidden}
            <label>Neue Prompts <span className="hint">einer pro Zeile, ohne den Firmennamen</span><textarea className="in" name="prompts" rows={4} placeholder={"Bestes Wellnesshotel in Salzburg für Familien\nHotel mit Hallenbad in der Salzburger Altstadt"} /></label>
            <div className="frow">
              <label>Sprache<select className="in" name="language" defaultValue={c.language}><option value="de">Deutsch</option><option value="en">Englisch</option></select></label>
              <label className="check" style={{ alignSelf: "end", height: 40 }}><input type="checkbox" name="core" />Kern-Prompt (auch AI Overviews/AI Mode)</label>
            </div>
            <div className="acts" style={{ marginTop: 0 }}><button className="btn" type="submit"><Icon n="plus" />Hinzufügen</button></div>
          </form>
          <form action={A.suggestPrompts} style={{ marginTop: 8 }}>{hidden}<Submit className="btn ghost sm" pendingText="Gemini denkt nach…">Prompts von Gemini vorschlagen lassen</Submit></form>
          <p className="note">Gratis-Kontingent für AI Overviews und AI Mode: ca. 240 Abfragen im Monat für alle Kunden zusammen. Pro Kunde etwa 5 Kern-Prompts.</p>
        </Panel>
        <Panel title="Wettbewerber">
          <div className="listedit">
            {comps.map((x) => <div key={x.id}><span><b>{x.name}</b>{x.domain && <small> · {x.domain}</small>}</span>{del(A.deleteCompetitor, x.id, `${x.name} löschen`)}</div>)}
          </div>
          <form action={A.addCompetitor} className="form" style={{ marginTop: 12 }}>{hidden}
            <div className="frow"><label>Name<input className="in" name="name" required /></label><label>Domain<input className="in" name="domain" /></label></div>
            <div><button className="btn" type="submit"><Icon n="plus" />Hinzufügen</button></div>
          </form>
        </Panel>
        <Panel title="Kunden-Links" sub="Ohne Login, nur wer den Link hat">
          <div className="form">
            <label>Freigabe-Link <span className="hint">Kunde sieht Änderungen, die er freigeben soll</span><span style={{ display: "flex", gap: 6 }}><input className="in" readOnly value={`${appUrl()}/freigabe/${c.approvalToken}`} /><CopyButton text={`${appUrl()}/freigabe/${c.approvalToken}`} className="btn" /></span></label>
            <label>Monitoring-Link <span className="hint">Nur lesen: Sichtbarkeit und umgesetzte Fixes</span><span style={{ display: "flex", gap: 6 }}><input className="in" readOnly value={`${appUrl()}/monitor/${c.monitorToken}`} /><CopyButton text={`${appUrl()}/monitor/${c.monitorToken}`} className="btn" /></span></label>
          </div>
          <form action={A.renewLinks} style={{ marginTop: 10 }}>{hidden}<button className="btn sm ghost" type="submit">Neue Links erzeugen (alte werden ungültig)</button></form>
        </Panel>
        <Panel title="Stammdaten">
          <form action={A.updateClient} className="form">{hidden}
            <div className="frow"><label>Name<input className="in" name="name" defaultValue={c.name} required /></label><label>Domain<input className="in" name="domain" defaultValue={c.domain} required /></label></div>
            <div className="frow">
              <label>Markt<select className="in" name="market" defaultValue={c.market}><option value="AT">Österreich</option><option value="DE">Deutschland</option><option value="CH">Schweiz</option></select></label>
              <label>Sprache<select className="in" name="language" defaultValue={c.language}><option value="de">Deutsch</option><option value="en">Englisch</option></select></label>
            </div>
            <label>Ansprechperson<input className="in" name="contact" defaultValue={c.contactName ?? ""} /></label>
            <label>Search-Console-Property <span className="hint">leer lassen = automatisch passend zur Domain</span><input className="in" name="gsc" defaultValue={c.gscProperty ?? ""} placeholder={`sc-domain:${c.domain}`} /></label>
            <div><button className="btn pri" type="submit">Speichern</button></div>
          </form>
        </Panel>
        <Panel title="Kunden archivieren">
          <p className="note" style={{ marginTop: 0 }}>Archivierte Kunden verschwinden aus der Liste und werden nicht mehr abgefragt oder gecrawlt. Die Daten bleiben erhalten.</p>
          <form action={A.archiveClient}>{hidden}<button className="btn danger" type="submit">Archivieren</button></form>
        </Panel>
      </div>
    </Shell>
  );
}
