import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";

export const token = (bytes = 24) => randomBytes(bytes).toString("base64url");

/** Gut lesbarer Kopplungscode, z. B. "K7QD-M4XP" (ohne 0/O/1/I). */
export function pairingCode() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = randomBytes(8);
  const s = Array.from(b, (x) => abc[x % abc.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export const hmac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex");

export function safeEqual(a: string, b: string) {
  const A = Buffer.from(a), B = Buffer.from(b);
  return A.length === B.length && timingSafeEqual(A, B);
}
