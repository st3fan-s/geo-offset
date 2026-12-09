import Link from "next/link";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { Shell } from "@/components/shell";
import { Head, Panel, Figs, Empty, fmtDate } from "@/components/ui";
import { Icon } from "@/components/icon";
import { AutoRefresh, Submit } from "@/components/client";
import { loadClient } from "../data";
import { getSetting } from "@/lib/settings";
import { geminiConfigured } from "@/lib/gemini";
import { scanKey, dismissedKey, type ScanState, type Gap } from "@/lib/facts/scan";
import { GROUPS } from "@/lib/facts/extract";
import * as A from "../../../actions";

type Fact = typeof schema.facts.$inferSelect;

const PRIO: Record<Gap["priority"], [string, string]> = { high: ["Wichtig", "mag"], medium: ["Mittel", "yel"], low: ["Optional", ""] };
const KIND: Record<Gap["kind"], string> = { conflict: "Widerspruch", fact: "Angabe fehlt", schema: "Schema.org", page: "Seite fehlt", ai: "Aus KI-Antworten" };
const KIND_LABEL: Record<string, string> = { home: "Startseite", impressum: "Impressum", about: "Über uns", contact: "Kontakt", products: "Angebot", product: "Produkt", prices: "Preise", faq: "FAQ", hours: "Öffnungszeiten", other: "Seite" };

const shortPath = (u: string) => { try { const p = new URL(u).pathname; return p === "/" ? "Startseite" : decodeURIComponent(p).replace(/\/$/, ""); } catch { return u; } };
const groupOf = (f: Fact) => f.grp ?? "Sonstiges";
const byGroup = (list: Fact[]) => {
  const m = new Map<string, Fact[]>();
  for (const f of list) m.set(groupOf(f), [...(m.get(groupOf(f)) ?? []), f]);
  return [...m.entries()].sort((a, b) => GROUPS.indexOf(a[0] as never) - GROUPS.indexOf(b[0] as never));
};

export default async function Fakten({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ label?: string; group?: string }> }) {
  const c = await loadClient(params);
  const sp = await searchParams;
  const [facts, scan, dismissed] = await Promise.all([
    db.select().from(schema.facts).where(and(eq(schema.facts.clientId, c.id), inArray(schema.facts.status, ["confirmed", "suggested"]))).orderBy(schema.facts.id),
    getSetting<ScanState>(scanKey(c.id)),
    getSetting<string[]>(dismissedKey(c.id)),
  ]);
  const confirmed = facts.filter((f) => f.status === "confirmed");
  const suggested = facts.filter((f) => f.status === "suggested");
  const byId = new Map(facts.map((f) => [f.id, f]));
  const running = scan && (scan.status === "queued" || scan.status === "running") && Date.now() - new Date(scan.at).getTime() < 20 * 60_000;
  const confirmedLabels = new Set(confirmed.map((f) => f.label.toLowerCase()));
  const gaps = (scan?.gaps ?? []).filter((g) => !(dismissed ?? []).includes(g.key))
    // Lücke erledigt, sobald es einen bestätigten Fakt mit der vorgeschlagenen Bezeichnung gibt
    .filter((g) => !(g.kind === "fact" && g.label && confirmedLabels.has(g.label.toLowerCase())));
  const conflicts = facts.filter((f) => f.alternatives.length).length;
  const hidden = <input type="hidden" name="clientId" value={c.id} />;
  const base = `/k/${c.id}/fakten`;

  return (
    <Shell clientId={c.id} crumb="Faktenblatt">
      {running && <AutoRefresh every={4000} />}
      <Head
        title={suggested.length ? `${suggested.length} ${suggested.length === 1 ? "Fakt wartet" : "Fakten warten"} auf deine Bestätigung` : confirmed.length ? `Faktenblatt für ${c.name}` : `Faktenblatt für ${c.name} anlegen`}
        text="Das Faktenblatt ist die Wahrheit, gegen die alle KI-Antworten geprüft werden. GEO Offset liest die Fakten von der Website, jeder Fakt mit Seite und Zitat als Beleg. Geprüft wird erst, was du bestätigt hast."
      >
        <form action={A.scanFacts}>{hidden}
          <Submit className={`btn ${confirmed.length || suggested.length ? "" : "pri"}`} pendingText="Wird gestartet…">
            <Icon n="refresh" />{scan ? "Website neu einlesen" : "Von der Website einlesen"}
          </Submit>
        </form>
      </Head>

      {running && (
        <Panel>
          <div className="scanrun" role="status">
            <span className="spin" aria-hidden="true" />
            <div><b>{c.domain} wird gelesen</b><small>{scan?.step ?? "Wartet auf den Start"}{scan?.pages?.length ? ` · ${scan.pages.length} Seiten ausgewählt` : ""}. Dauert etwa ein bis drei Minuten, die Seite aktualisiert sich von selbst.</small></div>
          </div>
        </Panel>
      )}
      {scan?.status === "failed" && !running && <Panel><p className="note" style={{ margin: 0, color: "var(--red)" }}><Icon n="alert" /> Einlesen fehlgeschlagen: {scan.error}</p></Panel>}
      {!(await geminiConfigured()) && <Panel><p className="note" style={{ margin: 0 }}>Ohne Gemini-Schlüssel liest GEO Offset nur Schema.org-Daten, Kontaktlinks und Impressum-Nummern. Für Produktdaten, Preise und die Lückenanalyse den kostenlosen Schlüssel unter <Link href="/integrationen">Integrationen</Link> eintragen.</p></Panel>}

      <Figs items={[
        { label: "Bestätigt", value: confirmed.length },
        { label: "Zu prüfen", value: suggested.length },
        { label: "Widersprüche auf der Website", value: conflicts },
        { label: "Was fehlt", value: gaps.length },
      ]} />

      <div className="grid g2">
        <div className="col">
          {suggested.length > 0 && (
            <Panel title="Von der Website gelesen" sub={scan?.finishedAt ? `${fmtDate(new Date(scan.finishedAt), true)} · ${suggested.length} Vorschläge` : undefined}
              right={<form action={A.confirmAllFacts}>{hidden}<Submit className="btn sm pri" pendingText="Übernehme…"><Icon n="check" />Alle ohne Widerspruch übernehmen</Submit></form>}>
              {byGroup(suggested).map(([g, list]) => (
                <div key={g} className="fkgrp">
                  <div className="fgrp">{g} <span className="n">{list.length}</span></div>
                  {list.map((f) => <Suggestion key={f.id} f={f} replaces={f.replacesId ? byId.get(f.replacesId) : undefined} />)}
                </div>
              ))}
            </Panel>
          )}

          <Panel title="Bestätigte Fakten" sub={`${confirmed.length} ${confirmed.length === 1 ? "Fakt" : "Fakten"} · werden gegen KI-Antworten geprüft`}>
            {!confirmed.length ? (
              <Empty>{scan ? "Noch nichts bestätigt. Vorschläge oben übernehmen oder unten von Hand ergänzen." : <>Noch leer. <b>Von der Website einlesen</b> füllt das Faktenblatt mit Belegen, du bestätigst nur noch.</>}</Empty>
            ) : byGroup(confirmed).map(([g, list]) => (
              <div key={g} className="fkgrp">
                <div className="fgrp">{g} <span className="n">{list.length}</span></div>
                {list.map((f) => <Confirmed key={f.id} f={f} />)}
              </div>
            ))}
          </Panel>
        </div>

        <div className="col">
          <Panel title="Was fehlt" sub={scan?.businessType ? `Für: ${scan.businessType}` : "Gezielt für diesen Kunden"}
            right={(dismissed ?? []).length ? <form action={A.restoreGaps}>{hidden}<button className="btn sm ghost" type="submit">{dismissed!.length} ausgeblendet</button></form> : undefined}>
            {!scan?.gaps ? <p className="note" style={{ margin: 0 }}>Nach dem Einlesen steht hier, welche Angaben für diesen Kunden fehlen, wo sich die Website widerspricht und was KI-Assistenten behaupten, ohne dass das Faktenblatt es prüfen kann.</p>
              : !gaps.length ? <p className="note" style={{ margin: 0 }}>Keine offenen Lücken.</p>
              : <div className="gaps">{gaps.map((g) => <GapCard key={g.key} g={g} />)}</div>}
          </Panel>

          <Panel title="Fakt von Hand ergänzen">
            <span id="neu" />
            <form action={A.addFact} className="form">{hidden}
              <div className="frow">
                <label>Bezeichnung<input className="in" name="label" defaultValue={sp.label ?? ""} placeholder="CR15 – Arbeitsbreite" required /></label>
                <label>Wert<input className="in" name="value" placeholder="1.500 mm" required autoFocus={!!sp.label} /></label>
              </div>
              <div className="frow">
                <label>Gruppe<select className="in" name="group" defaultValue={sp.group ?? "Sonstiges"}>{GROUPS.map((g) => <option key={g}>{g}</option>)}</select></label>
                <label>Seite, auf der das steht <span className="hint">optional, dort landet ein Korrektur-FAQ</span><input className="in" name="source" placeholder="/produkte/cr15" /></label>
              </div>
              <div><button className="btn" type="submit"><Icon n="plus" />Fakt hinzufügen</button></div>
            </form>
          </Panel>

          {scan?.pages?.length ? (
            <Panel title="Gelesene Seiten" sub={`${scan.pages.length} Seiten${scan.counts ? ` · ${scan.counts.found} Fakten gefunden${scan.counts.dropped ? `, ${scan.counts.dropped} ohne Beleg verworfen` : ""}` : ""}`}>
              <ul className="pagelist">
                {scan.pages.map((p) => <li key={p.url}><span className="chip">{KIND_LABEL[p.kind] ?? "Seite"}</span><a href={p.url} target="_blank" rel="noreferrer">{shortPath(p.url)}</a></li>)}
              </ul>
            </Panel>
          ) : null}
        </div>
      </div>
    </Shell>
  );

  function Sources({ f }: { f: Fact }) {
    const src = f.sources.length ? f.sources : f.sourceUrl ? [f.sourceUrl] : [];
    if (!src.length && !f.quote) return null;
    return (
      <div className="fkq">
        {f.quote && !f.quote.startsWith("Link ") && <q>{f.quote.replace(/^Schema\.org [\w.]+: /, "")}</q>}
        <span className="fksrc">
          {f.quote?.startsWith("Schema.org") && <span className="chip ai">Schema.org</span>}
          {src.slice(0, 3).map((u) => <a key={u} href={u.startsWith("http") ? u : `https://${c.domain}${u}`} target="_blank" rel="noreferrer">{shortPath(u)}</a>)}
          {src.length > 3 && <span>+{src.length - 3}</span>}
        </span>
      </div>
    );
  }

  function Suggestion({ f, replaces }: { f: Fact; replaces?: Fact }) {
    return (
      <form action={A.confirmFact} className={`fk sug ${f.alternatives.length ? "warn" : ""}`}>
        {hidden}<input type="hidden" name="id" value={f.id} />
        <div className="fkl">
          <b>{f.label}</b>
          {f.alternatives.length > 0 && <span className="chip red"><Icon n="alert" />Widerspruch</span>}
          {replaces && <span className="chip yel">Geändert</span>}
        </div>
        <input className="in fkv" name="value" defaultValue={f.value} aria-label={`Wert für ${f.label}`} />
        <div className="fka">
          <button className="btn sm pri" type="submit" title={f.alternatives.length ? "Diesen Wert übernehmen" : "Ins Faktenblatt übernehmen"}><Icon n="check" />Übernehmen</button>
          <button className="btn sm ghost" type="submit" formAction={A.rejectFact}>Verwerfen</button>
        </div>
        <div className="fkx">
          <Sources f={f} />
          {replaces && <p className="fknote">Bisher im Faktenblatt: <b>{replaces.value}</b>. Übernehmen ersetzt den alten Wert.</p>}
          {f.alternatives.map((a) => (
            <div className="fkalt" key={a.value}>
              <span>Andere Seite sagt <b>„{a.value}“</b> {a.sources.slice(0, 3).map((u) => <a key={u} href={u} target="_blank" rel="noreferrer">{shortPath(u)}</a>)}</span>
              <button className="btn sm" type="submit" name="pick" value={a.value}>Diesen Wert nehmen</button>
            </div>
          ))}
        </div>
      </form>
    );
  }

  function Confirmed({ f }: { f: Fact }) {
    return (
      <div className="fk">
        <div className="fkh">
          <b>{f.label}</b>
          {f.alternatives.length > 0 && <span className="chip red" title="Die Website nennt auch andere Werte"><Icon n="alert" />Website uneinheitlich</span>}
          <span className="sp" />
          <details className="fked">
            <summary className="btn sm ghost" aria-label={`${f.label} ändern`}><Icon n="pen" /></summary>
            <form action={A.updateFact} className="form">{hidden}<input type="hidden" name="id" value={f.id} />
              <input className="in" name="value" defaultValue={f.value} aria-label="Neuer Wert" />
              <button className="btn sm" type="submit">Speichern</button>
            </form>
          </details>
          <form action={A.deleteFact}>{hidden}<input type="hidden" name="id" value={f.id} /><button className="btn sm ghost" type="submit" aria-label={`${f.label} löschen`}><Icon n="trash" /></button></form>
        </div>
        <p className="fkval">{f.value}</p>
        <Sources f={f} />
      </div>
    );
  }

  function GapCard({ g }: { g: Gap }) {
    const [pl, pc] = PRIO[g.priority];
    return (
      <div className={`gap k-${g.kind}`}>
        <div className="fkh"><span className={`chip ${pc}`}>{pl}</span><span className="chip">{KIND[g.kind]}</span></div>
        <b>{g.title}</b>
        <p>{g.detail}</p>
        {g.urls?.length ? <span className="fksrc">{g.urls.slice(0, 4).map((u) => <a key={u} href={u.startsWith("http") ? u : `https://${c.domain}${u}`} target="_blank" rel="noreferrer">{shortPath(u.startsWith("http") ? u : `https://${c.domain}${u}`)}</a>)}{g.urls.length > 4 && <span>+{g.urls.length - 4}</span>}</span> : null}
        <div className="fka">
          {(g.kind === "fact" || g.kind === "ai") && <Link className="btn sm" href={`${base}?label=${encodeURIComponent(g.label ?? "")}&group=${encodeURIComponent(g.group ?? "Sonstiges")}#neu`} scroll={false}><Icon n="plus" />Fakt ergänzen</Link>}
          {g.fixId && <Link className="btn sm" href={`/k/${c.id}/fixes?fix=${g.fixId}`}><Icon n="wrench" />Zum Fix</Link>}
          <form action={A.dismissGap}>{hidden}<input type="hidden" name="key" value={g.key} /><button className="btn sm ghost" type="submit">Ausblenden</button></form>
        </div>
      </div>
    );
  }
}
