import Link from "next/link";
import { and, eq, desc, inArray, gte, or } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FixStatus } from "@/db/schema";
import { Shell } from "@/components/shell";
import { Head, Panel, Tabs, Empty, fmtDate } from "@/components/ui";
import { Icon } from "@/components/icon";
import { AutoCheckbox, CopyButton, Submit } from "@/components/client";
import { loadClient } from "../data";
import { OPEN, STATUS_LABEL, TYPE_LABEL, VISIBLE_TEXT, VERIFY_DAYS, type Fix } from "@/lib/fixes";
import { lineDiff } from "@/lib/diff";
import { siteFor, previewUrl, PERMISSIONS } from "@/lib/wp";
import { appUrl } from "@/lib/settings";
import * as A from "../../../actions";

const IMPACT: Record<string, [string, string]> = { high: ["Hoch", "mag"], medium: ["Mittel", "yel"], low: ["Niedrig", ""] };
const PIPE_IDX: Partial<Record<FixStatus, number>> = { proposed: -1, rolled_back: -1, rejected: -1, staging: 0, awaiting_client: 1, approved: 1, live: 2, verifying: 2, verified: 3, reopened: 2 };

export default async function Fixes({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; fix?: string }> }) {
  const c = await loadClient(params);
  const sp = await searchParams;
  const tab = sp.tab ?? "liste";
  const base = `/k/${c.id}/fixes`;
  const site = await siteFor(c.id);
  const all = await db.select().from(schema.fixes)
    .where(and(eq(schema.fixes.clientId, c.id), or(inArray(schema.fixes.status, [...OPEN, "live", "verifying", "manual"]), gte(schema.fixes.updatedAt, new Date(Date.now() - 45 * 864e5)))))
    .orderBy(desc(schema.fixes.updatedAt));
  const open = all.filter((f) => OPEN.includes(f.status));
  const oneClick = open.filter((f) => f.status === "proposed" && !VISIBLE_TEXT.includes(f.type)).length;
  const logCount = await db.$count(schema.fixes, and(eq(schema.fixes.clientId, c.id), inArray(schema.fixes.status, ["live", "verifying", "verified", "reopened", "rolled_back"])));

  return (
    <Shell clientId={c.id} crumb="Fixes">
      <Head
        title={open.length ? `${open.length} ${open.length === 1 ? "Fix ist" : "Fixes sind"} offen${oneClick ? `, ${oneClick} davon gehen mit einem Klick live` : ""}` : "Keine offenen Fixes"}
        text="Jeder Fix kommt aus einem Befund im Audit oder in den KI-Antworten, geht zuerst auf Staging und erst nach Freigabe live. Jede Änderung lässt sich zurücknehmen."
      >
        {site?.secret ? <span className="chip grn"><Icon n="check" /> WordPress verbunden</span> : <Link className="btn" href={`${base}?tab=verbindung`}><Icon n="plug" />WordPress verbinden</Link>}
      </Head>
      <Tabs base={base} current={tab} items={[["liste", "Fix-Liste", open.length], ["protokoll", "Änderungsprotokoll", logCount], ["verbindung", "Website-Verbindung"]]} />
      <div className="tabBody">
        {tab === "liste" && <Queue />}
        {tab === "protokoll" && await Log()}
        {tab === "verbindung" && <Connection />}
      </div>
    </Shell>
  );

  function Queue() {
    if (!all.length) return <Panel><Empty>Noch keine Fixes. Sie entstehen automatisch aus dem <Link href={`/k/${c.id}/suche?tab=audit`}>Website-Audit</Link> und aus falschen Angaben in <Link href={`/k/${c.id}/ki`}>KI-Antworten</Link>.</Empty></Panel>;
    const sel = all.find((f) => f.id === Number(sp.fix)) ?? open[0] ?? all[0];
    const groups = new Map<string, Fix[]>();
    for (const f of open) groups.set(f.category, [...(groups.get(f.category) ?? []), f]);
    const done = all.filter((f) => !OPEN.includes(f.status));
    return (
      <div className="fixes">
        <div>
          {[...groups.entries()].map(([cat, list]) => (
            <div key={cat}><div className="fgrp">{cat}</div>{list.map((f) => <Item key={f.id} f={f} />)}</div>
          ))}
          {done.length > 0 && <div><div className="fgrp">Umgesetzt und abgeschlossen</div>{done.map((f) => <Item key={f.id} f={f} />)}</div>}
        </div>
        <Detail f={sel} />
      </div>
    );
    function Item({ f }: { f: Fix }) {
      const [il, it] = IMPACT[f.impact] ?? IMPACT.medium;
      return (
        <Link className="fx" href={`${base}?fix=${f.id}`} aria-current={f.id === sel.id} scroll={false}>
          <b>{f.title}</b><span className={`chip ${it}`}>{il}</span>
          <small><span className={`st s-${f.status}`}>{STATUS_LABEL[f.status]}</span>{TYPE_LABEL[f.type]} · {VISIBLE_TEXT.includes(f.type) ? "Prüfen" : "Ein Klick"}</small>
        </Link>
      );
    }
  }

  async function Detail({ f }: { f: Fix }) {
    const events = await db.select().from(schema.fixEvents).where(eq(schema.fixEvents.fixId, f.id)).orderBy(desc(schema.fixEvents.at));
    const ev = (a: string) => events.find((e) => e.action === a);
    const si = PIPE_IDX[f.status] ?? -1;
    const editable = ["proposed", "staging", "rolled_back", "rejected"].includes(f.status);
    const hidden = <><input type="hidden" name="clientId" value={c.id} /><input type="hidden" name="fixId" value={f.id} /></>;
    const connected = !!site?.secret;
    const pipe: [string, string][] = [
      ["Staging", ev("staging") ? fmtDate(ev("staging")!.at, true) : connected ? "Vorschau-Link" : "Plugin nötig"],
      ["Freigabe", ev("client_approved") ? `Kunde · ${fmtDate(ev("client_approved")!.at)}` : f.status === "awaiting_client" ? "wartet auf Kunden" : f.needsClientApproval ? "Agentur + Kunde" : "Agentur"],
      ["Live", f.liveAt ? fmtDate(f.liveAt, true) : ""],
      ["Verifiziert", f.status === "verified" ? "bestanden" : f.status === "reopened" ? "noch nicht gelöst" : f.verifyAt ? `Nachmessung ${fmtDate(f.verifyAt)}` : `nach ${VERIFY_DAYS} Tagen`],
    ];
    const target = f.type === "faq" ? String((f.payload as { path?: string }).path ?? "/") : f.type === "llms_txt" ? "/llms.txt" : f.type === "robots" ? "/robots.txt" : f.targets[0] && f.targets[0] !== "*" ? f.targets[0] : "/";
    return (
      <Panel title={f.title} sub={f.category}>
        <p className="why">{f.why}</p>
        <div className="ev">{f.evidence.map((e, i) => <div key={i}><span className="dot" style={{ background: `var(--${e.tone})` }} />{e.text}</div>)}</div>
        <div className="meta">
          <div>Seiten<b>{f.targets.includes("*") ? "ganze Website" : f.targets.length > 2 ? `${f.targets.length} Seiten` : f.targets.join(", ")}</b></div>
          <div>Hilft<b>{f.helps ?? "–"}</b></div>
          <div>Wirkung<b>{IMPACT[f.impact]?.[0]}</b></div>
          <div>Wie<b>{VISIBLE_TEXT.includes(f.type) ? "Entwurf, bitte prüfen" : "Über das WordPress-Plugin"}</b></div>
        </div>

        <Body f={f} />

        {editable && (
          <details style={{ marginTop: 12 }}>
            <summary className="btn sm ghost" style={{ listStyle: "none", display: "inline-flex" }}><Icon n="pen" />Bearbeiten</summary>
            <form action={A.fixEdit} className="form" style={{ marginTop: 10 }}>{hidden}<EditFields f={f} /><div><Submit className="btn" pendingText="Speichert…">Änderungen speichern</Submit></div></form>
          </details>
        )}

        <div style={{ position: "relative" }}>
        <div className="pipe">
          <div className="done"><span className="k">Gefunden ✓</span><span className="w">{fmtDate(f.createdAt)}</span></div>
          {pipe.map(([k, w], i) => (
            <div key={k} className={i <= si ? "done" : i === si + 1 ? "cur" : ""}><span className="k">{k}{i <= si ? " ✓" : ""}</span><span className="w">{w}</span></div>
          ))}
        </div>
          {(f.status === "live" || f.status === "verifying") && <div className="stamp">LIVE<small>{fmtDate(f.liveAt)}</small></div>}
          {f.status === "verified" && <div className="stamp ok">OK<small>verifiziert</small></div>}
        </div>

        {f.verifyResult && <div className={`notice ${f.status === "reopened" ? "" : "cyan"}`} style={{ marginBottom: 6 }}>{f.verifyResult}</div>}
        {f.clientComment && <div className="notice red" style={{ marginBottom: 6 }}><b>Kommentar vom Kunden:</b> {f.clientComment}</div>}

        {f.type !== "draft" && ["proposed", "staging", "rolled_back", "rejected"].includes(f.status) && (
          <form action={A.fixNeedsClient} style={{ margin: "10px 0" }}>{hidden}
            <AutoCheckbox name="needs" defaultChecked={f.needsClientApproval} label="Kunde muss freigeben" hint="Sonst geht der Fix nach deiner Freigabe direkt live." />
          </form>
        )}

        <div className="acts">
          {f.type === "draft" && f.status === "proposed" && <form action={A.fixCreateDraft}>{hidden}<Submit className="btn pri" pendingText="Legt an…"><Icon n="file" />Als WordPress-Entwurf anlegen</Submit></form>}
          {f.type !== "draft" && ["proposed", "rolled_back", "rejected"].includes(f.status) && (
            connected
              ? <form action={A.fixStage}>{hidden}<Submit className="btn pri" pendingText="Spielt auf Staging…"><Icon n="wrench" />Auf Staging spielen</Submit></form>
              : <Link className="btn pri" href={`${base}?tab=verbindung`}><Icon n="plug" />Erst WordPress verbinden</Link>
          )}
          {f.status === "staging" && (
            <>
              <form action={A.fixApprove}>{hidden}<Submit className="btn pri" pendingText="Wird freigegeben…"><Icon n="check" />{f.needsClientApproval ? "Freigeben und an Kunden senden" : "Freigeben und live schalten"}</Submit></form>
              {site && <a className="btn" href={previewUrl(site, target)} target="_blank" rel="noreferrer"><Icon n="globe" />Vorschau auf Staging</a>}
            </>
          )}
          {f.status === "awaiting_client" && (
            <>
              <CopyButton className="btn" label="Freigabe-Link kopieren" text={`${appUrl()}/freigabe/${c.approvalToken}`} />
              {site && <a className="btn" href={previewUrl(site, target)} target="_blank" rel="noreferrer"><Icon n="globe" />Vorschau</a>}
            </>
          )}
          {["live", "verifying", "verified", "reopened"].includes(f.status) && f.type !== "draft" && <form action={A.fixRollback}>{hidden}<Submit className="btn" pendingText="Nimmt zurück…"><Icon n="undo" />Zurücknehmen</Submit></form>}
          {["reopened", "verified"].includes(f.status) && <form action={A.fixRemeasure}>{hidden}<button className="btn" type="submit"><Icon n="refresh" />Erneut nachmessen</button></form>}
          {["proposed", "staging", "awaiting_client"].includes(f.status) && <form action={A.fixDiscard}>{hidden}<button className="btn ghost" type="submit">Verwerfen</button></form>}
          {f.status === "proposed" && <form action={A.fixManual}>{hidden}<button className="btn ghost" type="submit">An Entwickler</button></form>}
        </div>

        {f.status === "manual" && <DevHandoff f={f} />}

        {events.length > 0 && (
          <details style={{ marginTop: 16 }}>
            <summary className="note" style={{ cursor: "pointer" }}>Verlauf ({events.length})</summary>
            <ul className="feed" style={{ marginTop: 8 }}>{events.map((e) => <li key={e.id} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}><div><p>{EVENT[e.action] ?? e.action} · {e.actor}</p>{e.note && <small>{e.note}</small>}</div><span className="t">{fmtDate(e.at, true)}</span></li>)}</ul>
          </details>
        )}
      </Panel>
    );
  }

  async function Log() {
    const rows = await db.select().from(schema.fixes).where(and(eq(schema.fixes.clientId, c.id), inArray(schema.fixes.status, ["live", "verifying", "verified", "reopened", "rolled_back"]))).orderBy(desc(schema.fixes.liveAt));
    return (
      <Panel flush title="Umgesetzte Änderungen" sub={`Gemessen ${VERIFY_DAYS} Tage nach jeder Änderung`}>
        {rows.length ? (
          <div className="tw"><table><thead><tr><th>Live seit</th><th>Änderung</th><th>Bereich</th><th>Gemessenes Ergebnis</th><th /></tr></thead><tbody>
            {rows.map((f) => (
              <tr key={f.id}>
                <td style={{ whiteSpace: "nowrap" }}>{fmtDate(f.liveAt)}</td>
                <td className="kw"><Link href={`${base}?fix=${f.id}`}>{f.title}</Link></td>
                <td><span className="chip">{f.category}</span></td>
                <td className={f.status === "verified" ? "up" : f.status === "reopened" ? "dn" : ""}>{f.verifyResult ?? (f.status === "rolled_back" ? "Zurückgenommen" : `Nachmessung am ${fmtDate(f.verifyAt)}`)}</td>
                <td className="n">{f.status !== "rolled_back" && f.type !== "draft" && <form action={A.fixRollback}><input type="hidden" name="clientId" value={c.id} /><input type="hidden" name="fixId" value={f.id} /><button className="btn sm" type="submit">Zurücknehmen</button></form>}</td>
              </tr>
            ))}
          </tbody></table></div>
        ) : <Empty>Noch keine Änderung live.</Empty>}
      </Panel>
    );
  }

  function Connection() {
    const hidden = <input type="hidden" name="clientId" value={c.id} />;
    const pairingValid = site?.pairingCode && site.pairingExpires && site.pairingExpires > new Date();
    return (
      <div className="grid g2">
        <Panel title={`Wie GEO Offset ${c.domain} erreicht`}>
          <div className="conn">
            <div className={`cn ${site?.secret ? "on" : ""}`}>
              <b>WordPress-Plugin</b>
              {site?.secret ? (
                <>
                  <p>Verbunden seit {fmtDate(site.connectedAt)} mit {site.siteUrl}. Plugin {site.pluginVersion ?? "?"}, WordPress {site.wpVersion ?? "?"}{site.seoPlugin ? `, ${site.seoPlugin}` : ""}.</p>
                  {site.lastError && <p style={{ color: "var(--red)" }}>Letzter Fehler: {site.lastError}</p>}
                  <div className="acts" style={{ marginTop: 4 }}>
                    <form action={A.wpCheck}>{hidden}<Submit className="btn sm" pendingText="Prüft…"><Icon n="refresh" />Verbindung prüfen</Submit></form>
                    <form action={A.wpDisconnect}>{hidden}<button className="btn sm ghost danger" type="submit">Trennen</button></form>
                  </div>
                </>
              ) : (
                <>
                  <p>Bearbeitet Schema, robots.txt, llms.txt, Meta-Angaben, Weiterleitungen, Alt-Texte und FAQ-Blöcke über WordPress-Hooks. Keine Theme-Änderung, kein Admin-Passwort bei uns.</p>
                  <ol className="note" style={{ paddingLeft: 18, margin: "4px 0" }}>
                    <li><a href="/plugin/geo-offset.zip">Plugin herunterladen</a> und in WordPress unter Plugins › Installieren › Plugin hochladen installieren.</li>
                    <li>Kopplungscode erzeugen und unter Einstellungen › GEO Offset eintragen.</li>
                  </ol>
                  {pairingValid ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start" }}>
                      <span className="code-pair">{site!.pairingCode}</span>
                      <span className="note">Gültig bis {fmtDate(site!.pairingExpires, true)}. GEO-Offset-Adresse im Plugin: <b>{appUrl()}</b></span>
                      <CopyButton text={site!.pairingCode!} label="Code kopieren" />
                    </div>
                  ) : <form action={A.wpPairingCode}>{hidden}<button className="btn pri sm" type="submit"><Icon n="plug" />Kopplungscode erzeugen</button></form>}
                </>
              )}
            </div>
            <div className="cn"><b>Entwickler-Übergabe</b><p>Für Websites ohne Plugin: jeder Fix lässt sich als Aufgabe mit Code und Anleitung exportieren („An Entwickler“).</p></div>
          </div>
        </Panel>
        <Panel title="Was GEO Offset ändern darf">
          {site ? (
            <form action={A.wpPermissions}>
              {hidden}
              {PERMISSIONS.map((p) => (
                <label className="sw2" key={p.key}><span>{p.label}{p.hint && <small>{p.hint}</small>}</span><input type="checkbox" className="tg" name={`perm_${p.key}`} defaultChecked={site.permissions[p.key] ?? p.default} /></label>
              ))}
              <div className="sw2"><span>Preise und Buchungsseiten<small>Werden nie bearbeitet (im Plugin fest gesperrt)</small></span><input type="checkbox" className="tg" disabled aria-label="Preise und Buchungsseiten" /></div>
              <div style={{ marginTop: 10 }}><button className="btn sm" type="submit">Speichern</button></div>
            </form>
          ) : <p className="note">Erst nach dem Erzeugen eines Kopplungscodes einstellbar.</p>}
          <p className="note" style={{ marginTop: 10 }}>Jede Änderung geht zuerst auf Staging. Live geht sie erst nach deiner Freigabe, bei Bedarf zusätzlich nach der des Kunden. Das Plugin prüft die Berechtigungen zusätzlich selbst.</p>
        </Panel>
      </div>
    );
  }
}

const EVENT: Record<string, string> = {
  found: "Gefunden", staging: "Auf Staging", sent_to_client: "An Kunden gesendet", client_approved: "Vom Kunden freigegeben", client_rejected: "Vom Kunden abgelehnt",
  live: "Live geschaltet", verified: "Verifiziert", reopened: "Erneut offen", rolled_back: "Zurückgenommen", discarded: "Verworfen", edited: "Bearbeitet",
  manual: "An Entwickler", remeasure: "Neue Nachmessung geplant", tech_ok: "Technische Prüfung bestanden", tech_warn: "Technische Prüfung: Hinweis", draft_created: "WordPress-Entwurf angelegt",
};

type P = Record<string, unknown>;

function Code({ lines, head, copy }: { lines: { t: " " | "+" | "-"; s: string }[]; head: string; copy?: string }) {
  return (
    <>
      <div className="codeh"><span>{head}</span>{copy && <CopyButton text={copy} />}</div>
      <pre className="code">{lines.map((l, i) => <span key={i} className={l.t === "+" ? "a" : l.t === "-" ? "r" : ""}>{l.s || " "}</span>)}</pre>
    </>
  );
}
const added = (s: string) => s.split("\n").map((x) => ({ t: "+" as const, s: x }));

function Body({ f }: { f: Fix }) {
  const p = f.payload as P;
  switch (f.type) {
    case "robots": return <Code head="robots.txt" lines={lineDiff(String(p.before ?? ""), String(p.body))} copy={String(p.body)} />;
    case "llms_txt": return <Code head="Neue Datei: /llms.txt" lines={added(String(p.body))} copy={String(p.body)} />;
    case "jsonld": { const j = JSON.stringify(p.schema, null, 2); return <Code head={`JSON-LD auf ${f.targets.join(", ")}`} lines={added(j)} copy={`<script type="application/ld+json">\n${j}\n</script>`} />; }
    case "redirect": { const items = p.items as { from: string; to: string; code: number }[]; return <Code head="Weiterleitungen" lines={items.map((i) => ({ t: "+", s: `${i.code}  ${i.from}  →  ${i.to}` }))} />; }
    case "meta": {
      const items = p.items as { path: string; description?: string; title?: string }[];
      return <div className="tw" style={{ marginTop: 14 }}><table><thead><tr><th>Seite</th><th>Neue Beschreibung</th><th className="n">Zeichen</th></tr></thead><tbody>{items.map((i) => <tr key={i.path}><td className="kw">{i.path}</td><td>{i.title && <><b>{i.title}</b><br /></>}{i.description}</td><td className="n">{i.description?.length ?? 0}</td></tr>)}</tbody></table></div>;
    }
    case "alt_text": {
      const items = p.items as { src: string; alt: string }[];
      return <div className="tw" style={{ marginTop: 14 }}><table><thead><tr><th>Bild</th><th>Alt-Text</th></tr></thead><tbody>{items.map((i) => <tr key={i.src}><td>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={i.src} alt="" width={72} height={48} style={{ objectFit: "cover", borderRadius: 6, display: "block" }} loading="lazy" /></td><td>{i.alt}<span className="u">{i.src.split("/").pop()}</span></td></tr>)}</tbody></table></div>;
    }
    case "faq": {
      const items = p.items as { q: string; a: string }[];
      return (
        <>
          <div className="codeh"><span>Neuer Abschnitt „{String(p.heading)}“ auf {String(p.path)} plus FAQPage-Schema</span></div>
          <div className="qa">{items.map((i) => <div key={i.q}><b>{i.q}</b><p>{i.a}</p></div>)}</div>
        </>
      );
    }
    case "draft": return <><div className="codeh"><span>Neuer Entwurf: {String(p.title)}</span></div><div className="ans">{String(p.content)}</div></>;
  }
}

function EditFields({ f }: { f: Fix }) {
  const p = f.payload as P;
  switch (f.type) {
    case "robots": case "llms_txt": return <label>Inhalt<textarea className="in mono" name="body" rows={14} defaultValue={String(p.body)} /></label>;
    case "jsonld": return <label>JSON-LD<textarea className="in mono" name="body" rows={16} defaultValue={JSON.stringify(p.schema, null, 2)} /></label>;
    case "redirect": return <label>Weiterleitungen <span className="hint">eine pro Zeile: /alt -&gt; /neu</span><textarea className="in mono" name="body" rows={8} defaultValue={(p.items as { from: string; to: string }[]).map((i) => `${i.from} -> ${i.to}`).join("\n")} /></label>;
    case "meta": return <>{(p.items as { path: string; description?: string; title?: string }[]).map((i, n) => (
      <div key={i.path} style={{ borderTop: "1px solid var(--line2)", paddingTop: 10, display: "grid", gap: 6 }}>
        <label className="check"><input type="checkbox" name={`use${n}`} defaultChecked />{i.path}</label>
        <input className="in" name={`t${n}`} defaultValue={i.title} placeholder="Neuer Titel (optional, sonst bleibt der alte)" />
        <textarea className="in" name={`d${n}`} rows={2} maxLength={170} defaultValue={i.description} />
      </div>
    ))}</>;
    case "alt_text": return <>{(p.items as { src: string; alt: string }[]).map((i, n) => <label key={i.src}>{i.src.split("/").pop()}<input className="in" name={`a${n}`} defaultValue={i.alt} /></label>)}</>;
    case "faq": return (
      <>
        <div className="frow"><label>Seite<input className="in" name="path" defaultValue={String(p.path)} /></label><label>Überschrift<input className="in" name="heading" defaultValue={String(p.heading)} /></label></div>
        {(p.items as { q: string; a: string }[]).map((i, n) => (
          <div key={n} style={{ borderTop: "1px solid var(--line2)", paddingTop: 10, display: "grid", gap: 6 }}>
            <label className="check"><input type="checkbox" name={`use${n}`} defaultChecked />Verwenden</label>
            <input className="in" name={`q${n}`} defaultValue={i.q} />
            <textarea className="in" name={`a${n}`} rows={2} defaultValue={i.a} />
          </div>
        ))}
        <div style={{ borderTop: "1px solid var(--line2)", paddingTop: 10, display: "grid", gap: 6 }}><span className="note">Weitere Frage</span><input className="in" name="qnew" placeholder="Frage" /><textarea className="in" name="anew" rows={2} placeholder="Antwort" /></div>
      </>
    );
    case "draft": return <><label>Titel<input className="in" name="title" defaultValue={String(p.title)} /></label><label>Inhalt<textarea className="in" name="content" rows={12} defaultValue={String(p.content)} /></label></>;
  }
}

function DevHandoff({ f }: { f: Fix }) {
  const p = f.payload as P;
  const parts: string[] = [`Aufgabe: ${f.title}`, "", `Warum: ${f.why}`, ""];
  if (f.type === "robots") parts.push("Neue robots.txt (komplett ersetzen):", "", String(p.body));
  if (f.type === "llms_txt") parts.push("Neue Datei /llms.txt im Web-Root anlegen (text/plain, UTF-8):", "", String(p.body));
  if (f.type === "jsonld") parts.push(`Im <head> von ${f.targets.join(", ")} einfügen:`, "", `<script type="application/ld+json">\n${JSON.stringify(p.schema, null, 2)}\n</script>`);
  if (f.type === "redirect") parts.push("301-Weiterleitungen einrichten:", "", ...(p.items as { from: string; to: string }[]).map((i) => `${i.from} -> ${i.to}`));
  if (f.type === "meta") parts.push("Meta-Beschreibungen setzen:", "", ...(p.items as { path: string; description?: string }[]).map((i) => `${i.path}: ${i.description}`));
  if (f.type === "alt_text") parts.push("Alt-Texte setzen:", "", ...(p.items as { src: string; alt: string }[]).map((i) => `${i.src}: ${i.alt}`));
  if (f.type === "faq") parts.push(`FAQ-Abschnitt auf ${String(p.path)} ergänzen (sichtbar + FAQPage-Schema):`, "", ...(p.items as { q: string; a: string }[]).flatMap((i) => [`F: ${i.q}`, `A: ${i.a}`, ""]));
  const text = parts.join("\n");
  return (
    <div style={{ marginTop: 14 }}>
      <div className="codeh"><span>Aufgabe für Entwickler</span><CopyButton text={text} /></div>
      <pre className="code">{text.split("\n").map((l, i) => <span key={i}>{l || " "}</span>)}</pre>
    </div>
  );
}
