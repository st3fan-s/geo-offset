"use client";
import { useEffect, useRef, useState } from "react";

export type Series = { name: string; color: string; dash?: string; values: (number | null)[] };

/** Liniendiagramm mit Endbeschriftung, Fadenkreuz und Tooltip (wie im Prototyp). */
export function LineChart({ labels, series, unit = "", min, max, toggle = false, marker }: { labels: string[]; series: Series[]; unit?: string; min?: number; max?: number; toggle?: boolean; marker?: [number, string] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [h, setH] = useState(280);
  const [hover, setHover] = useState<number | null>(null);
  const [on, setOn] = useState(() => series.map(() => true));
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => { setW(el.clientWidth); setH(el.clientHeight); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const vis = series.filter((_, i) => on[i]);
  const all = vis.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const small = w < 520, padL = 36, padR = small ? 12 : 120, padT = 10, padB = 26;
  let lo = min ?? Math.max(0, Math.floor(((all.length ? Math.min(...all) : 0) - 2) / 5) * 5);
  let hi = max ?? Math.ceil(((all.length ? Math.max(...all) : 10) + 2) / 5) * 5;
  if (hi <= lo) hi = lo + 10;
  if (min === undefined && max === undefined) hi = lo + Math.ceil((hi - lo) / 20) * 20;
  const n = Math.max(2, labels.length);
  const x = (i: number) => padL + (i * (w - padL - padR)) / (n - 1);
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo || 1)) * (h - padT - padB);
  const path = (vals: (number | null)[]) => { let d = "", pen = false; vals.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; }); return d; };
  const ends = vis.map((s) => { const li = s.values.findLastIndex((v) => v !== null); return li < 0 ? null : { s, i: li, y: y(s.values[li]!) }; }).filter(Boolean) as { s: Series; i: number; y: number }[];
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
  return (
    <>
      {toggle && (
        <div className="legend" style={{ marginBottom: 10 }}>
          {series.map((s, i) => (
            <button key={s.name} aria-pressed={on[i]} onClick={() => setOn((o) => { const nx = [...o]; nx[i] = !nx[i]; return nx.some(Boolean) ? nx : o; })}>
              <svg width="22" height="6" aria-hidden="true"><line x1="1" x2="21" y1="3" y2="3" stroke={s.color} strokeWidth="2.5" strokeDasharray={s.dash} /></svg>{s.name}
            </button>
          ))}
        </div>
      )}
      <div className="fig" ref={ref}>
        {w > 0 && (
          <svg onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left - padL) / ((w - padL - padR) / (n - 1)))))); }} onPointerLeave={() => setHover(null)}>
            {Array.from({ length: 5 }, (_, t) => { const v = lo + ((hi - lo) * t) / 4; return <g key={t}><line x1={padL} x2={w - padR} y1={y(v)} y2={y(v)} stroke="var(--line2)" /><text x={padL - 8} y={y(v) + 4} textAnchor="end">{Math.round(v)}{unit}</text></g>; })}
            {labels.map((l, i) => (small ? i % 3 : i % 2 && labels.length > 8) ? null : <text key={i} x={x(i)} y={h - 6} textAnchor="middle">{l}</text>)}
            {vis.map((s) => <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dash} strokeLinecap="round" strokeLinejoin="round" />)}
            {marker && (() => { const mx = x(marker[0]); const lr = mx > w * 0.6; return <g><line x1={mx} x2={mx} y1={padT} y2={h - padB} stroke="var(--mag)" strokeDasharray="3 3" /><text textAnchor={lr ? "end" : "start"} x={lr ? mx - 6 : mx + 6} y={padT + 10} style={{ fill: "var(--mag)", fontWeight: 600 }}>{marker[1]}</text></g>; })()}
            {!small && ends.map((e) => <g key={e.s.name}><circle cx={x(e.i)} cy={y(e.s.values[e.i]!)} r={3.5} fill={e.s.color} /><text x={w - padR + 10} y={e.y + 4} style={{ fill: e.s.color, fontWeight: 600 }}>{e.s.name} {e.s.values[e.i]}{unit}</text></g>)}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={padT} y2={h - padB} stroke="var(--ink3)" opacity={0.5} />}
          </svg>
        )}
        {hover !== null && (
          <div className="tip on" style={{ left: x(hover) + 14 + 200 > w ? x(hover) - 214 : x(hover) + 14, top: padT }}>
            <b>Woche ab {labels[hover]}</b>
            {vis.map((s) => <div key={s.name}><span className="sw" style={{ background: s.color }} /> {s.name}: <b>{s.values[hover] ?? "–"}{s.values[hover] !== null ? unit : ""}</b></div>)}
          </div>
        )}
      </div>
    </>
  );
}
