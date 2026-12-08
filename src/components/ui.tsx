import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "./icon";

export const CM = () => <span className="cm" aria-hidden="true" />;

export function Panel({ title, sub, right, flush, children, className = "" }: { title?: ReactNode; sub?: ReactNode; right?: ReactNode; flush?: boolean; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${flush ? "flush" : ""} ${className}`}>
      <CM />
      {title && (
        <div className="ph">
          <h2>{title}</h2>
          {sub && <span className="sub">{sub}</span>}
          {right && <span className="r">{right}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Head({ title, text, children }: { title: ReactNode; text?: ReactNode; children?: ReactNode }) {
  return (
    <div className="head">
      <div><h1>{title}</h1>{text && <p>{text}</p>}</div>
      {children}
    </div>
  );
}

export function Delta({ d, unit = "", inverse = false, vs = "ggü. Vorperiode" }: { d: number | null; unit?: string; inverse?: boolean; vs?: string }) {
  if (d === null || Number.isNaN(d)) return <span className="d flat"><span className="vs">noch kein Vergleich</span></span>;
  const good = inverse ? d < 0 : d > 0;
  const cls = d === 0 ? "flat" : good ? "up" : "dn";
  return (
    <span className={`d ${cls}`}>
      {d === 0 ? "±" : <Icon n={d > 0 ? "up" : "down"} />}
      {d > 0 ? "+" : ""}{fmtNum(d)}{unit} <span className="vs">{vs}</span>
    </span>
  );
}

export function Spark({ v, color = "var(--cyan)" }: { v: (number | null)[]; color?: string }) {
  const vals = v.filter((x): x is number => x !== null);
  if (vals.length < 2) return null;
  const lo = Math.min(...vals), hi = Math.max(...vals);
  let d = "", started = false;
  v.forEach((n, i) => {
    if (n === null) return;
    d += `${started ? "L" : "M"}${((i * 100) / (v.length - 1)).toFixed(1)} ${(26 - ((n - lo) / (hi - lo || 1)) * 24).toFixed(1)}`;
    started = true;
  });
  return <svg className="tr" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><path d={d} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" /></svg>;
}

export type Fig = { label: string; value: ReactNode; unit?: string; delta?: ReactNode; spark?: (number | null)[]; color?: string };

export function Figs({ items }: { items: Fig[] }) {
  return (
    <section className={`figs ${items.length === 4 ? "f4" : ""}`} aria-label="Kennzahlen">
      {items.map((f) => (
        <div className="fig1" key={f.label}>
          <span className="l">{f.label}</span>
          <span className="v">{f.value}{f.unit && <small>{f.unit}</small>}</span>
          {f.delta}
          {f.spark && <Spark v={f.spark} color={f.color} />}
        </div>
      ))}
    </section>
  );
}

export function Tabs({ base, current, items }: { base: string; current: string; items: [string, string, number?][] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map(([id, label, n]) => (
        <Link key={id} role="tab" aria-selected={current === id} href={`${base}?tab=${id}`} scroll={false}>
          {label}{n ? <span className="n">{n}</span> : null}
        </Link>
      ))}
    </div>
  );
}

export function Bar({ pct, color }: { pct: number; color?: string }) {
  return <span className="bar"><i style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} /></span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export const fmtNum = (n: number, digits = 1) => n.toLocaleString("de-AT", { maximumFractionDigits: digits });
export const fmtDate = (d: Date | null | undefined, withTime = false) =>
  d ? d.toLocaleString("de-AT", { day: "numeric", month: "short", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), timeZone: "Europe/Vienna" }) : "–";

export function relDays(d: Date) {
  const days = Math.floor((Date.now() - d.getTime()) / 864e5);
  return days <= 0 ? "Heute" : days === 1 ? "Gestern" : fmtDate(d);
}
