import Link from "next/link";
import { and, eq, gte, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { Shell } from "@/components/shell";
import { Head, Panel, Empty, fmtDate } from "@/components/ui";
import { Icon } from "@/components/icon";
import { CopyButton, Submit } from "@/components/client";
import { loadClient } from "../../data";
import { MANUAL_ENGINES, engineName } from "@/lib/engines";
import { saveManual } from "../../../../actions";

export default async function Manual({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ p?: string; e?: string }> }) {
  const c = await loadClient(params);
  const sp = await searchParams;
  const prompts = await db.select().from(schema.prompts).where(and(eq(schema.prompts.clientId, c.id), eq(schema.prompts.active, true))).orderBy(schema.prompts.id);
  const since = new Date(Date.now() - 30 * 864e5);
  const done = prompts.length ? await db.select({ promptId: schema.answers.promptId, engine: schema.answers.engine, at: schema.answers.askedAt })
    .from(schema.answers).where(and(inArray(schema.answers.promptId, prompts.map((p) => p.id)), eq(schema.answers.via, "manual"), gte(schema.answers.askedAt, since))) : [];
  const isDone = (p: number, e: string) => done.find((d) => d.promptId === p && d.engine === e);
  const open = prompts.flatMap((p) => MANUAL_ENGINES.filter((e) => !isDone(p.id, e.id)).map((e) => ({ p, e })));
  const sel = sp.p && sp.e ? { p: prompts.find((x) => x.id === Number(sp.p)), e: MANUAL_ENGINES.find((x) => x.id === sp.e) } : open[0];
  const base = `/k/${c.id}/ki/abfrage`;
  const nextAfter = sel?.p && sel.e ? open.find((o) => !(o.p.id === sel.p!.id && o.e.id === sel.e!.id)) : undefined;
  const nextUrl = nextAfter ? `${base}?p=${nextAfter.p.id}&e=${nextAfter.e.id}` : base;

  return (
    <Shell clientId={c.id} crumb="KI-Sichtbarkeit / Manuelle Abfrage">
      <Head title={open.length ? `${open.length} manuelle Abfragen offen` : "Alle manuellen Abfragen für diesen Monat erledigt"}
        text="ChatGPT, Claude, Perplexity und Copilot lassen sich gratis nicht automatisch abfragen. Prompt kopieren, in deinem normalen Konto stellen (am besten in einem neuen, temporären Chat ohne Verlauf), komplette Antwort samt Quellen hier einfügen. Die Auswertung läuft automatisch.">
        <Link className="btn" href={`/k/${c.id}/ki`}>Zurück zur Übersicht</Link>
      </Head>
      {!prompts.length ? <Panel><Empty>Noch keine aktiven Prompts. <Link href={`/k/${c.id}/einstellungen#prompts`}>Prompts anlegen</Link></Empty></Panel> : (
        <div className="fixes">
          <div>
            {MANUAL_ENGINES.map((e) => (
              <div key={e.id}>
                <div className="fgrp">{e.name}</div>
                {prompts.map((p) => {
                  const d = isDone(p.id, e.id);
                  return (
                    <Link key={p.id} className="fx" href={`${base}?p=${p.id}&e=${e.id}`} aria-current={sel?.p?.id === p.id && sel?.e?.id === e.id}>
                      <b>{p.text}</b>{d ? <span className="chip grn"><Icon n="check" />{fmtDate(d.at)}</span> : <span className="chip yel">offen</span>}
                    </Link>
                  );
                })}
              </div>
            ))}
          </div>
          {sel?.p && sel.e ? (
            <Panel title={`${sel.e.name}: Antwort einfügen`} sub={isDone(sel.p.id, sel.e.id) ? "Diesen Monat schon erledigt, eine neue Antwort ersetzt die alte in der Auswertung." : undefined}>
              <div className="ans" style={{ fontSize: 16, fontWeight: 600 }}>{sel.p.text}</div>
              <div className="acts">
                <CopyButton text={sel.p.text} label="Prompt kopieren" className="btn" />
                {sel.e.url && <a className="btn" href={sel.e.url} target="_blank" rel="noreferrer"><Icon n="globe" />{sel.e.name} öffnen</a>}
              </div>
              <form action={saveManual} className="form" style={{ marginTop: 16 }}>
                <input type="hidden" name="clientId" value={c.id} />
                <input type="hidden" name="promptId" value={sel.p.id} />
                <input type="hidden" name="engine" value={sel.e.id} />
                <input type="hidden" name="next" value={nextUrl} />
                <label>Antwort von {engineName(sel.e.id)} <span className="hint">komplett, inklusive Quellenangaben und Links</span>
                  <textarea className="in" name="text" rows={14} required placeholder="Hier die ganze Antwort einfügen …" />
                </label>
                <div className="acts" style={{ marginTop: 0 }}><Submit className="btn pri" pendingText="Speichert…"><Icon n="check" />Speichern und weiter</Submit></div>
              </form>
            </Panel>
          ) : <Panel><Empty>Alles erledigt. Nächster Durchgang in 30 Tagen.</Empty></Panel>}
        </div>
      )}
    </Shell>
  );
}
