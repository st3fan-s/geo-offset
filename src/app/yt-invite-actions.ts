"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createInvite, revokeInvites } from "@/lib/social/yt-invite";

const back = (clientId: number, msg: string) => redirect(`/k/${clientId}/social?tab=konten&ok=${encodeURIComponent(msg)}`);

/** Einladungslink für den Kunden erstellen (ersetzt einen vorhandenen). */
export async function ytInviteCreate(fd: FormData) {
  await requireUser();
  const clientId = Number(fd.get("clientId"));
  await createInvite(clientId);
  revalidatePath(`/k/${clientId}/social`);
  back(clientId, "Einladungslink erstellt. Kopieren und dem Kunden schicken.");
}

export async function ytInviteRevoke(fd: FormData) {
  await requireUser();
  const clientId = Number(fd.get("clientId"));
  await revokeInvites(clientId);
  revalidatePath(`/k/${clientId}/social`);
  back(clientId, "Einladungslink widerrufen.");
}
