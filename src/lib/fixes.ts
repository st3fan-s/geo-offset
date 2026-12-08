import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FixStatus, FixType } from "@/db/schema";
import { pushFix, siteFor, removeFix } from "./wp";

export type Fix = typeof schema.fixes.$inferSelect;

export const STATUS_LABEL: Record<FixStatus, string> = {
  proposed: "Bereit",
  staging: "Auf Staging",
  awaiting_client: "Wartet auf Kunden",
  approved: "Freigegeben",
  live: "Live",
  verifying: "Wird nachgemessen",
  verified: "Verifiziert",
  reopened: "Erneut offen",
  rolled_back: "Zurückgenommen",
  rejected: "Abgelehnt",
  manual: "An Entwickler",
};

export const TYPE_LABEL: Record<FixType, string> = {
  jsonld: "Strukturierte Daten",
  robots: "robots.txt",
  llms_txt: "llms.txt",
  meta: "Meta-Angaben",
  redirect: "Weiterleitungen",
  alt_text: "Alt-Texte",
  faq: "FAQ-Block",
  draft: "Neuer Inhalt (Entwurf)",
};

/** Typen, die sichtbaren Text ändern: immer Prüfung durch Stefan vor Staging. */
export const VISIBLE_TEXT: FixType[] = ["faq", "draft"];

export const OPEN: FixStatus[] = ["proposed", "staging", "awaiting_client", "approved", "reopened"];

export const VERIFY_DAYS = Number(process.env.VERIFY_AFTER_DAYS ?? 7);

type Proposal = {
  clientId: number;
  type: FixType;
  category: string;
  title: string;
  why: string;
  evidence: Fix["evidence"];
  payload: Record<string, unknown>;
  targets: string[];
  impact: "high" | "medium" | "low";
  helps: string;
  dedupeKey: string;
  source: "audit" | "ai" | "manual";
  promptIds?: number[];
  wrongClaim?: string | null;
};

/** Legt einen Fix-Vorschlag an oder aktualisiert einen noch nicht umgesetzten Vorschlag gleichen Inhalts. */
export async function proposeFix(p: Proposal) {
  const [existing] = await db.select().from(schema.fixes)
    .where(and(eq(schema.fixes.clientId, p.clientId), eq(schema.fixes.dedupeKey, p.dedupeKey)));
  if (existing) {
    if (existing.status === "proposed" || existing.status === "reopened" || existing.status === "rolled_back" || existing.status === "rejected") {
      await db.update(schema.fixes).set({
        title: p.title, why: p.why, evidence: p.evidence, payload: p.payload, targets: p.targets, impact: p.impact, helps: p.helps,
        promptIds: p.promptIds ?? existing.promptIds, wrongClaim: p.wrongClaim ?? existing.wrongClaim, updatedAt: new Date(),
        status: existing.status === "reopened" ? "reopened" : "proposed",
      }).where(eq(schema.fixes.id, existing.id));
    }
    return existing.id;
  }
  const [f] = await db.insert(schema.fixes).values({
    ...p, promptIds: p.promptIds ?? [], wrongClaim: p.wrongClaim ?? null, status: "proposed",
  }).returning({ id: schema.fixes.id });
  await logEvent(f.id, "found", "GEO Offset", p.source === "audit" ? "Aus dem Website-Audit" : p.source === "ai" ? "Aus den KI-Antworten" : null);
  return f.id;
}

export async function logEvent(fixId: number, action: string, actor: string, note?: string | null) {
  await db.insert(schema.fixEvents).values({ fixId, action, actor, note: note ?? null });
}

async function load(id: number) {
  const [f] = await db.select().from(schema.fixes).where(eq(schema.fixes.id, id));
  if (!f) throw new Error("Fix nicht gefunden.");
  return f;
}

async function setStatus(id: number, status: FixStatus, extra: Partial<Fix> = {}) {
  await db.update(schema.fixes).set({ status, updatedAt: new Date(), ...extra }).where(eq(schema.fixes.id, id));
}

async function connectedSite(f: Fix) {
  const site = await siteFor(f.clientId);
  if (!site?.secret) throw new Error("Für diesen Kunden ist noch kein WordPress-Plugin verbunden (Fixes › Website-Verbindung).");
  if (site.permissions && site.permissions[f.type] === false) throw new Error(`Das Plugin darf „${TYPE_LABEL[f.type]}“ auf dieser Website nicht ändern (Berechtigungen).`);
  return site;
}

/** Schritt 1: auf Staging spielen (nur über Vorschau-Link sichtbar). */
export async function applyToStaging(id: number, actor: string) {
  const f = await load(id);
  if (!["proposed", "rolled_back", "rejected", "staging"].includes(f.status)) throw new Error("Dieser Fix ist schon weiter.");
  const site = await connectedSite(f);
  if (f.type === "draft") throw new Error("Entwürfe werden direkt als WordPress-Entwurf angelegt.");
  await pushFix(site, f, "staging");
  await setStatus(id, "staging", { clientDecision: null });
  await logEvent(id, "staging", actor);
}

/** Schritt 2: Stefan gibt frei. Je nach Einstellung geht der Fix live oder an den Kunden. */
export async function approve(id: number, actor: string) {
  const f = await load(id);
  if (f.status !== "staging") throw new Error("Nur Fixes auf Staging können freigegeben werden.");
  if (f.needsClientApproval && f.clientDecision !== "approved") {
    await setStatus(id, "awaiting_client");
    await logEvent(id, "sent_to_client", actor);
    return "client" as const;
  }
  await publish(id, actor);
  return "live" as const;
}

export async function publish(id: number, actor: string) {
  const f = await load(id);
  const site = await connectedSite(f);
  await pushFix(site, f, "live");
  const now = new Date();
  await setStatus(id, "live", { liveAt: now, verifyAt: new Date(now.getTime() + VERIFY_DAYS * 864e5), verifyResult: null });
  await logEvent(id, "live", actor);
  const { scheduleVerify, enqueue } = await import("./queue");
  await scheduleVerify(id, VERIFY_DAYS * 864e5);
  await enqueue("techcheck", { fixId: id }, { delay: 20_000 });
}

export async function clientDecision(id: number, decision: "approved" | "rejected", comment: string | null, who: string) {
  const f = await load(id);
  if (f.status !== "awaiting_client") throw new Error("Dieser Fix wartet nicht auf eine Kundenfreigabe.");
  await db.update(schema.fixes).set({ clientDecision: decision, clientComment: comment, updatedAt: new Date() }).where(eq(schema.fixes.id, id));
  await logEvent(id, decision === "approved" ? "client_approved" : "client_rejected", who, comment);
  if (decision === "approved") await publish(id, who);
  else await setStatus(id, "staging");
}

/** Rollback: Fix im Plugin abschalten. Der vorherige Zustand ist sofort wieder live. */
export async function rollback(id: number, actor: string) {
  const f = await load(id);
  const site = await connectedSite(f);
  if (f.type === "draft") throw new Error("Entwürfe bitte direkt in WordPress löschen.");
  await pushFix(site, f, "off");
  await setStatus(id, "rolled_back");
  await logEvent(id, "rolled_back", actor);
}

export async function discard(id: number, actor: string) {
  const f = await load(id);
  if (f.status === "staging") {
    const site = await siteFor(f.clientId);
    if (site?.secret) await removeFix(site, id).catch(() => {});
  }
  await setStatus(id, "rejected");
  await logEvent(id, "discarded", actor);
}

export async function markManual(id: number, actor: string) {
  await setStatus(id, "manual");
  await logEvent(id, "manual", actor, "Als Aufgabe für Entwickler exportiert");
}

export async function setNeedsClient(id: number, needs: boolean) {
  await db.update(schema.fixes).set({ needsClientApproval: needs }).where(eq(schema.fixes.id, id));
}

export async function updatePayload(id: number, payload: Record<string, unknown>, actor: string) {
  const f = await load(id);
  if (!["proposed", "reopened", "staging", "rolled_back", "rejected"].includes(f.status)) throw new Error("Live-Fixes erst zurücknehmen, dann bearbeiten.");
  await db.update(schema.fixes).set({ payload, updatedAt: new Date(), status: f.status === "staging" ? "proposed" : f.status }).where(eq(schema.fixes.id, id));
  await logEvent(id, "edited", actor);
}

export async function openFixCount(clientId: number) {
  return db.$count(schema.fixes, and(eq(schema.fixes.clientId, clientId), inArray(schema.fixes.status, OPEN)));
}

/** Erneut offen: Fix bleibt live, Nachmessung in 7 Tagen wiederholen. */
export async function remeasure(id: number, actor: string) {
  const f = await load(id);
  if (f.status !== "reopened" && f.status !== "verified") throw new Error("Nur für bereits gemessene Fixes.");
  await setStatus(id, "live", { verifyAt: new Date(Date.now() + VERIFY_DAYS * 864e5) });
  await logEvent(id, "remeasure", actor);
  const { scheduleVerify } = await import("./queue");
  await scheduleVerify(id, VERIFY_DAYS * 864e5);
}
