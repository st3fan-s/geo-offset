import { redirect } from "next/navigation";

/** Integrationen gelten für alle Kunden gemeinsam. */
export default function ClientIntegrations() {
  redirect("/integrationen");
}
