import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/** Verschlüsselt Zugangsdaten in der Datenbank (AES-256-GCM, Schlüssel aus SESSION_SECRET). */
const key = () => createHash("sha256").update(`${process.env.SESSION_SECRET ?? ""}:social-tokens`).digest();

export function seal(value: unknown) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

export function unseal<T>(sealed: string): T {
  const [iv, tag, data] = sealed.split(".").map((s) => Buffer.from(s, "base64url"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(data), d.final()]).toString("utf8")) as T;
}
