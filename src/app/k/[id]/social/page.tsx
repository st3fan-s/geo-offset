import { Shell } from "@/components/shell";
import { Head, Panel, Empty } from "@/components/ui";
import { loadClient } from "../data";

export default async function Social({ params }: { params: Promise<{ id: string }> }) {
  const c = await loadClient(params);
  return (
    <Shell clientId={c.id} crumb="Social">
      <Head title="Social kommt in Phase 3" text="Kalender, Freigabekette Entwurf › Interne Prüfung › Kunden-OK › Geplant, und Veröffentlichung über ein selbst gehostetes Postiz." />
      <Panel><Empty>Noch nicht gebaut. Das Design steht im freigegebenen Prototyp.</Empty></Panel>
    </Shell>
  );
}
