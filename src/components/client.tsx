"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Icon } from "./icon";

export function ClientSwitcher({ current, clients }: { current: { id: number; name: string; domain: string; av: string } | null; clients: { id: number; name: string; domain: string; av: string }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const path = usePathname();
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("click", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("click", close); document.removeEventListener("keydown", esc); };
  }, []);
  // Nur innerhalb eines Kunden den Bereich mitnehmen, von globalen Seiten zur Übersicht
  const sub = /^\/k\/\d+\//.test(path) ? path.replace(/^\/k\/\d+/, "") : "";
  return (
    <div className="menu" ref={ref}>
      <button className="client" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="av">{current?.av ?? "+"}</span>
        <span style={{ minWidth: 0 }}><b>{current?.name ?? "Kunde wählen"}</b><small>{current?.domain ?? `${clients.length} Kunden`}</small></span>
        <Icon n="updown" />
      </button>
      <div className="pop" data-open={open}>
        {clients.map((c) => (
          <Link key={c.id} href={`/k/${c.id}${sub.startsWith("/") ? sub : ""}`} aria-current={c.id === current?.id} onClick={() => setOpen(false)}>
            <span className="av">{c.av}</span><span><b style={{ fontWeight: 600 }}>{c.name}</b><small>{c.domain}</small></span>
          </Link>
        ))}
        <Link href="/kunden/neu" onClick={() => setOpen(false)}><span className="av"><Icon n="plus" /></span><span>Kunde anlegen</span></Link>
      </div>
    </div>
  );
}

export function MobileMenu() {
  const path = usePathname();
  useEffect(() => { document.getElementById("app")?.classList.remove("open"); }, [path]);
  return (
    <>
      <button className="btn iconbtn ghost burger" aria-label="Menü öffnen" onClick={() => document.getElementById("app")?.classList.add("open")}><Icon n="menu" /></button>
      <div className="scrim" onClick={() => document.getElementById("app")?.classList.remove("open")} />
    </>
  );
}

/** Zeigt ?ok= / ?err= aus einer Server-Aktion als Toast und räumt die URL auf. */
export function Toast() {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const [msg, setMsg] = useState<{ t: string; err: boolean } | null>(null);
  const [out, setOut] = useState(false);
  useEffect(() => {
    const ok = sp.get("ok"), err = sp.get("err");
    if (!ok && !err) return;
    setMsg({ t: (ok ?? err)!, err: !!err });
    setOut(false);
    const n = new URLSearchParams(sp.toString());
    n.delete("ok"); n.delete("err");
    router.replace(`${path}${n.size ? `?${n}` : ""}`, { scroll: false });
    const t1 = setTimeout(() => setOut(true), err ? 7000 : 3200);
    const t2 = setTimeout(() => setMsg(null), err ? 7200 : 3400);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [sp, path, router]);
  if (!msg) return null;
  return <div className={`toast ${msg.err ? "err" : ""} ${out ? "out" : ""}`} role="status"><Icon n={msg.err ? "alert" : "check"} />{msg.t}</div>;
}

export function CopyButton({ text, label = "Kopieren", className = "btn sm ghost" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={className} onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); }}>
      <Icon n={done ? "check" : "copy"} />{done ? "Kopiert" : label}
    </button>
  );
}

/** Formular-Knopf, der während der Server-Aktion deaktiviert ist. */
export function Submit({ children, className = "btn", pendingText }: { children: React.ReactNode; className?: string; pendingText?: string }) {
  const [pending, setPending] = useState(false);
  return (
    <button className={className} type="submit" aria-disabled={pending} onClick={(e) => { if (pending) { e.preventDefault(); return; } setTimeout(() => setPending(true), 0); }}>
      {pending ? <><Icon n="clock" />{pendingText ?? "Läuft…"}</> : children}
    </button>
  );
}

/** Lädt die Seite in Abständen neu, solange ein Hintergrundjob läuft. */
export function AutoRefresh({ every = 5000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => { const t = setInterval(() => router.refresh(), every); return () => clearInterval(t); }, [router, every]);
  return null;
}

/** Checkbox, die ihr Formular sofort absendet. */
export function AutoCheckbox({ name, defaultChecked, label, hint }: { name: string; defaultChecked: boolean; label: string; hint?: string }) {
  return (
    <label className="sw2" style={{ borderTop: 0, padding: 0, cursor: "pointer" }}>
      <span>{label}{hint && <small>{hint}</small>}</span>
      <input type="checkbox" className="tg" name={name} defaultChecked={defaultChecked} onChange={(e) => e.currentTarget.form?.requestSubmit()} />
    </label>
  );
}

/** Lädt ein PDF per fetch, damit während der Erstellung (einige Sekunden) ein Zustand sichtbar ist. */
export function PdfButton({ href, children, className = "btn", pendingText = "PDF wird erstellt…" }: { href: string; children: React.ReactNode; className?: string; pendingText?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go(e: React.MouseEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr(null);
    try {
      const res = await fetch(href);
      if (!res.ok) throw new Error((await res.text()) || `Fehler ${res.status}`);
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "Bericht.pdf";
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>
      <a href={href} className={className} onClick={go} aria-busy={busy} aria-disabled={busy}><Icon n="download" />{busy ? pendingText : children}</a>
      {err && <small role="alert" style={{ color: "var(--red)", maxWidth: 320 }}>{err}</small>}
    </span>
  );
}
