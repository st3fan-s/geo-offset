const P = {
  grid: "M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z",
  search: "M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM20.5 20.5l-4.3-4.3",
  users: "M16 3.6a4 4 0 0 1 0 7.3M21 21v-2a4 4 0 0 0-3-3.9M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM15 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2",
  eye: "M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM5 12s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z",
  file: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5",
  sliders: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
  updown: "M7 15l5 5 5-5M7 9l5-5 5 5",
  download: "M12 3v12M7 10l5 5 5-5M5 21h14",
  check: "M20 6 9 17l-5-5",
  x: "M18 6 6 18M6 6l12 12",
  alert: "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01",
  up: "M7 17 17 7M8 7h9v9",
  down: "M7 7l10 10M17 8v9H8",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  plus: "M12 5v14M5 12h14",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  send: "M22 2 11 13M22 2l-7 20-4-9-9-4z",
  menu: "M4 6h16M4 12h16M4 18h16",
  wrench: "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z",
  pen: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  globe: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  plug: "M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4",
  undo: "M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3",
  refresh: "M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5",
  out: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  list: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  quote: "M7 7h4v4c0 3-1.5 5-4 6M14 7h4v4c0 3-1.5 5-4 6",
  trash: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
} as const;

export type IconName = keyof typeof P;

export function Icon({ n, className = "" }: { n: IconName; className?: string }) {
  return (
    <svg className={`i ${className}`} viewBox="0 0 24 24" aria-hidden="true"><path d={P[n]} /></svg>
  );
}

export function Logo() {
  return (
    <svg viewBox="0 0 26 26" aria-hidden="true">
      <circle cx="10" cy="13" r="7" fill="#00A3D9" opacity=".9" />
      <circle cx="16" cy="13" r="7" fill="#E0247A" opacity=".85" style={{ mixBlendMode: "multiply" }} />
      <path d="M1 13h4M21 13h4M13 1v4M13 21v4" stroke="#E7F2F4" strokeWidth="1.2" />
    </svg>
  );
}
