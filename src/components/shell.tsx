import Link from "next/link";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, schema } from "@/db";
import { requireUser, logout } from "@/lib/auth";
import { openFixCount } from "@/lib/fixes";
import { and, inArray } from "drizzle-orm";
import { Icon, Logo, type IconName } from "./icon";
import { ClientSwitcher, MobileMenu } from "./client";
import { NavLinks } from "./nav";

export const initials = (name: string) => (name.replace(/[^\p{L}\p{N}\s]/gu, "") || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

async function doLogout() {
  "use server";
  await logout();
  redirect("/anmelden");
}

export async function Shell({ clientId, crumb, children }: { clientId: number | null; crumb?: string; children: React.ReactNode }) {
  const user = await requireUser();
  const clients = (await db.select().from(schema.clients).where(eq(schema.clients.archived, false)).orderBy(schema.clients.name))
    .map((c) => ({ id: c.id, name: c.name, domain: c.domain, av: initials(c.name) }));
  const current = clients.find((c) => c.id === clientId) ?? null;
  const fixCt = current ? await openFixCount(current.id) : 0;
  const factCt = current ? await db.$count(schema.facts, and(eq(schema.facts.clientId, current.id), eq(schema.facts.status, "suggested"))) : 0;
  const socialCt = current ? await db.$count(schema.inbox, and(eq(schema.inbox.clientId, current.id), eq(schema.inbox.status, "open"), eq(schema.inbox.own, false)))
    + await db.$count(schema.posts, and(eq(schema.posts.clientId, current.id), inArray(schema.posts.status, ["review", "changes", "failed", "partial"]))) : 0;
  const base = current ? `/k/${current.id}` : null;
  const items: ({ grp: string } | { href: string; label: string; icon: IconName; ct?: number; soon?: string })[] = base ? [
    { href: base, label: "Übersicht", icon: "grid" },
    { grp: "Kanäle" },
    { href: `${base}/suche`, label: "Suche", icon: "search" },
    { href: `${base}/social`, label: "Social", icon: "users", ct: socialCt },
    { href: `${base}/ki`, label: "KI-Sichtbarkeit", icon: "eye" },
    { grp: "Verbessern" },
    { href: `${base}/fakten`, label: "Faktenblatt", icon: "list", ct: factCt },
    { href: `${base}/fixes`, label: "Fixes", icon: "wrench", ct: fixCt },
    { grp: "Arbeitsbereich" },
    { href: `${base}/berichte`, label: "Berichte", icon: "file" },
    { href: `${base}/einstellungen`, label: "Einstellungen", icon: "sliders" },
  ] : [];
  return (
    <div className="app" id="app">
      <aside className="rail" aria-label="Hauptnavigation">
        <Link className="brand" href="/"><Logo />GEO Offset</Link>
        <ClientSwitcher current={current} clients={clients} />
        <NavLinks items={items} />
        <div className="foot">
          <Link href="/integrationen">Integrationen und Kontingente</Link>
          <form action={doLogout}><button type="submit">Abmelden ({user.name})</button></form>
        </div>
      </aside>
      <main>
        <div className="top">
          <MobileMenu />
          <div className="crumb">{current ? <>{current.name} / <b>{crumb}</b></> : <b>{crumb}</b>}</div>
          <div className="sp" />
          {current && <a className="btn hide-s" href={`/monitor/${(await db.select({ t: schema.clients.monitorToken }).from(schema.clients).where(eq(schema.clients.id, current.id)))[0].t}`} target="_blank" rel="noreferrer"><Icon n="link" />Kundenansicht</a>}
          <span className="me" aria-label={`Angemeldet als ${user.name}`}>{initials(user.name)}</span>
        </div>
        <div className="view">{children}</div>
      </main>
    </div>
  );
}
