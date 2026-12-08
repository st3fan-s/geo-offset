import Link from "next/link";
import { Shell } from "@/components/shell";
import { Head, Panel, Empty } from "@/components/ui";
import { loadClient } from "../data";

export default async function Reports({ params }: { params: Promise<{ id: string }> }) {
  const c = await loadClient(params);
  return (
    <Shell clientId={c.id} crumb="Berichte">
      <Head title="Monatliche PDF-Berichte kommen in Phase 2" text="Bis dahin zeigt der Monitoring-Link dem Kunden den aktuellen Stand." />
      <Panel><Empty>Monitoring-Link unter <Link href={`/k/${c.id}/einstellungen`}>Einstellungen › Kunden-Links</Link>.</Empty></Panel>
    </Shell>
  );
}
