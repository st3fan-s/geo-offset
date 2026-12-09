import Link from "next/link";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Shell } from "@/components/shell";
import { Head, Panel, Empty } from "@/components/ui";
import { Icon } from "@/components/icon";
import { PdfButton, CopyButton } from "@/components/client";
import { appUrl } from "@/lib/settings";
import { loadClient } from "../data";

export default async function Reports({ params }: { params: Promise<{ id: string }> }) {
  const c = await loadClient(params);
  const hasGsc = (await db.$count(schema.gscRows, eq(schema.gscRows.clientId, c.id))) > 0;
  const link = `${appUrl()}/monitor/${c.monitorToken}`;
  return (
    <Shell clientId={c.id} crumb="Berichte">
      <Head title="Berichte für den Kunden" text="Der Suchbegriff-Bericht ist als PDF fertig. Der Kunde sieht dieselben Zahlen jederzeit über seinen Monitoring-Link und kann dort das PDF selbst laden." />
      <div className="grid g2">
        <Panel title="Suchbegriff-Bericht (PDF)" sub="Google Search Console, letzte 4 Wochen">
          {hasGsc ? <>
            <p style={{ marginTop: 0 }}>Top 50 Suchbegriffe mit Klicks, Impressionen, CTR und Position, Aufteilung nach Seiten, Aufsteiger, neue Begriffe, Chancen knapp vor Seite 1 und eine kurze Einschätzung. Mit deinem Logo im Kopf.</p>
            <div className="acts" style={{ marginTop: 0 }}><PdfButton href={`/k/${c.id}/suche/bericht`} className="btn pri">PDF herunterladen</PdfButton><a className="btn ghost" href={`/k/${c.id}/suche/bericht?vorschau=1`} target="_blank" rel="noreferrer">Vorschau</a></div>
          </> : <Empty>Noch keine Search-Console-Daten. <Link href={`/k/${c.id}/suche?tab=begriffe`}>Zur Suche</Link></Empty>}
        </Panel>
        <Panel title="Kundenansicht" sub="ohne Login, nur wer den Link hat">
          <p style={{ marginTop: 0 }}>Zeigt KI-Sichtbarkeit, Suchbegriffe, Seiten und umgesetzte Verbesserungen. Der Kunde kann den Suchbegriff-Bericht dort selbst als PDF laden.</p>
          <span style={{ display: "flex", gap: 6 }}><input className="in" readOnly value={link} aria-label="Monitoring-Link" /><CopyButton text={link} className="btn" /><a className="btn ghost" href={link} target="_blank" rel="noreferrer"><Icon n="eye" />Öffnen</a></span>
        </Panel>
      </div>
    </Shell>
  );
}
