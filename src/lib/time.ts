/** Zeit-Helfer für Europe/Vienna, unabhängig von der Server-Zeitzone. */
export const TZ = "Europe/Vienna";

/** "YYYY-MM-DD" des Tages in Wien. */
export const dayKey = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: TZ });

/** Wert für <input type="datetime-local"> in Wiener Zeit. */
export const localInput = (d: Date | null | undefined) => d ? d.toLocaleString("sv-SE", { timeZone: TZ }).replace(" ", "T").slice(0, 16) : "";

/** "YYYY-MM-DDTHH:mm" in Wiener Zeit → Date. */
export function fromLocalInput(v: string) {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const asVienna = new Date(new Date(guess).toLocaleString("en-US", { timeZone: TZ }));
  const asUtc = new Date(new Date(guess).toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess - (asVienna.getTime() - asUtc.getTime()));
}

/** Montag der Woche (als "YYYY-MM-DD") für einen Tag "YYYY-MM-DD". */
export function mondayOf(key: string) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export const addDays = (key: string, n: number) => { const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export const timeOf = (d: Date) => d.toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
