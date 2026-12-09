import { Type } from "@google/genai";
import { SignJWT, importPKCS8 } from "jose";
import { takeQuota } from "./quota";
import { getSetting, setSetting } from "./settings";
import type { Analysis } from "@/db/schema";

/**
 * Gemini API (Free-Tier) direkt per REST.
 * Drei Anmeldewege (in dieser Reihenfolge):
 *  - GEMINI_SERVICE_ACCOUNT_B64: Dienstkonto-Schlüssel (JSON, base64). GEO Offset holt sich damit selbst ein
 *    Zugriffstoken. Umgeht die neuen „AQ.“-Schlüssel aus AI Studio, die oft mit 401 ACCESS_TOKEN_TYPE_UNSUPPORTED scheitern.
 *  - GEMINI_API_KEY: klassischer API-Schlüssel (AIza… oder AQ.…), Header x-goog-api-key.
 *  - Google-Konto: derselbe OAuth-Webclient wie für die Search Console, eigene Verbindung mit Gemini-Berechtigung
 *    (Integrationen > Gemini > „Mit Google verbinden“). Kein Schlüssel nötig.
 */
export const DEFAULT_MODEL = "gemini-3.5-flash-lite";
/** Ersatzmodell, falls Google das eingestellte Modell abgeschaltet hat (wird beim ersten 404 gelernt). */
let fallbackModel: string | null = null;
export const MODEL = () => fallbackModel || process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
const BASE = () => (process.env.GOOGLE_GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };

function serviceAccount(): ServiceAccount | null {
  const raw = process.env.GEMINI_SERVICE_ACCOUNT_B64?.trim();
  if (!raw) return null;
  try {
    const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const sa = JSON.parse(json) as ServiceAccount;
    if (!sa.client_email || !sa.private_key) throw new Error("client_email oder private_key fehlt");
    return sa;
  } catch (e) {
    throw new Error(`GEMINI_SERVICE_ACCOUNT_B64 ist ungültig (${(e as Error).message}). Die JSON-Datei des Dienstkontos base64-kodiert eintragen.`);
  }
}

export const GEMINI_SCOPES = "https://www.googleapis.com/auth/generative-language.retriever https://www.googleapis.com/auth/cloud-platform";
export const GEMINI_ACCOUNT_KEY = "google_gemini";
type AccountTokens = { refresh_token: string; access_token?: string; expires_at?: number; email?: string };

const envKey = () => process.env.GEMINI_API_KEY?.trim().replace(/^["']|["']$/g, "") || "";
const envSa = () => !!process.env.GEMINI_SERVICE_ACCOUNT_B64?.trim();

export async function geminiAuthMode(): Promise<string | null> {
  if (envSa()) return "Dienstkonto";
  if (await getSetting<AccountTokens>(GEMINI_ACCOUNT_KEY)) return "Google-Konto";
  if (envKey()) return "API-Schlüssel";
  return null;
}
export const geminiConfigured = async () => !!(await geminiAuthMode());

/** Projekt, auf dessen Gratis-Kontingent die Aufrufe mit dem Google-Konto laufen (Nummer steht vorne in der Client-ID). */
const quotaProject = () => process.env.GEMINI_QUOTA_PROJECT?.trim() || (process.env.GOOGLE_CLIENT_ID ?? "").split("-")[0];

async function accountToken(t: AccountTokens) {
  if (t.access_token && t.expires_at && t.expires_at > Date.now() + 60_000) return t.access_token;
  const { tokenRequest } = await import("./gsc");
  const j = await tokenRequest({ refresh_token: t.refresh_token, grant_type: "refresh_token" });
  await setSetting(GEMINI_ACCOUNT_KEY, { ...t, access_token: j.access_token, expires_at: Date.now() + j.expires_in * 1000 });
  return j.access_token;
}

let cached: { token: string; exp: number } | null = null;

/** Zugriffstoken für das Dienstkonto (OAuth 2.0 JWT-Bearer, gilt 1 Stunde, wird zwischengespeichert). */
async function accessToken(sa: ServiceAccount) {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const aud = sa.token_uri || "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({ scope: "https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/generative-language" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(sa.client_email).setAudience(aud).setIssuedAt(now).setExpirationTime(now + 3600)
    .sign(await importPKCS8(sa.private_key, "RS256"));
  const r = await fetch(aud, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!r.ok || !j.access_token) throw new Error(`Google-Anmeldung mit dem Dienstkonto fehlgeschlagen: ${j.error_description || j.error || r.status}`);
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return cached.token;
}

async function authHeaders(): Promise<Record<string, string>> {
  const sa = serviceAccount();
  if (sa) return { authorization: `Bearer ${await accessToken(sa)}` };
  const acc = await getSetting<AccountTokens>(GEMINI_ACCOUNT_KEY);
  if (acc) return { authorization: `Bearer ${await accountToken(acc)}`, ...(quotaProject() ? { "x-goog-user-project": quotaProject() } : {}) };
  if (!envKey()) throw new Error("Gemini ist nicht eingerichtet: unter Integrationen mit Google verbinden (oder GEMINI_API_KEY in der .env).");
  return { "x-goog-api-key": envKey() };
}

type Part = { text?: string; inlineData?: { mimeType: string; data: string } };
type GenResponse = {
  candidates?: { content?: { parts?: { text?: string }[] }; groundingMetadata?: { groundingChunks?: { web?: { uri?: string } }[] } }[];
};

/** Ein generateContent-Aufruf. Fehlermeldungen von Google werden lesbar weitergegeben. */
export async function generate(parts: Part[], config: Record<string, unknown> = {}, tools?: unknown[], retry = true): Promise<{ text: string; raw: GenResponse }> {
  await takeQuota("gemini");
  const headers = await authHeaders();
  const r = await fetch(`${BASE()}/v1beta/models/${encodeURIComponent(MODEL())}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: config, ...(tools ? { tools } : {}) }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = await r.text();
  // Modell abgeschaltet oder für neue Nutzer gesperrt: Googles Empfehlung aus der Fehlermeldung nehmen, sonst Standardmodell
  if (r.status === 404 && retry && /model/i.test(body)) {
    const suggested = body.match(/use models\/([\w.\-]+)/i)?.[1];
    const next = suggested && suggested !== MODEL() ? suggested : MODEL() !== DEFAULT_MODEL ? DEFAULT_MODEL : null;
    if (next) {
      console.warn(`[gemini] Modell ${MODEL()} nicht verfügbar, weiter mit ${next}. Tipp: GEMINI_MODEL=${next} in der .env setzen.`);
      fallbackModel = next;
      return generate(parts, config, tools, false);
    }
  }
  if (!r.ok) {
    let msg = body.slice(0, 500);
    try { const e = JSON.parse(body).error; msg = `${e.code} ${e.status}: ${e.message}${e.details?.[0]?.reason ? ` (${e.details[0].reason})` : ""}`; } catch { /* Rohtext */ }
    if (r.status === 401 && headers["x-goog-api-key"]) msg += " Google nimmt den API-Schlüssel nicht an. Abhilfe: unter Integrationen bei Gemini „Mit Google verbinden“.";
    if (r.status === 403 && /SERVICE_DISABLED|has not been used|is disabled/i.test(body)) msg += " Im Google-Cloud-Projekt die „Generative Language API“ aktivieren.";
    throw new Error(`Gemini: ${msg}`);
  }
  const raw = JSON.parse(body) as GenResponse;
  const text = (raw.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
  return { text, raw };
}

/** Folgt einer Weiterleitungs-URL von Google (vertexaisearch…) bis zur echten Quelle. */
async function resolveRedirect(u: string) {
  try {
    const r = await fetch(u, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(5000) });
    return r.headers.get("location") ?? u;
  } catch {
    return u;
  }
}

/** Stellt einen Prompt mit Google-Suche, wie ein Nutzer in Gemini. */
export async function askGemini(prompt: string): Promise<{ text: string; citedUrls: string[] }> {
  const { text, raw } = await generate([{ text: prompt }], {}, [{ googleSearch: {} }]);
  const chunks = raw.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const urls = chunks.map((c) => c.web?.uri).filter((u): u is string => !!u);
  const cited = await Promise.all(urls.slice(0, 12).map(resolveRedirect));
  return { text, citedUrls: [...new Set(cited)] };
}

type AnalyzeInput = {
  brand: string;
  domain: string;
  competitors: string[];
  facts: { label: string; value: string }[];
  prompt: string;
  answer: string;
};

const analysisSchema = {
  type: Type.OBJECT,
  properties: {
    mentioned: { type: Type.BOOLEAN },
    brandsInOrder: { type: Type.ARRAY, items: { type: Type.STRING } },
    sentiment: { type: Type.NUMBER },
    descriptors: { type: Type.ARRAY, items: { type: Type.STRING } },
    citedUrls: { type: Type.ARRAY, items: { type: Type.STRING } },
    claims: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          claim: { type: Type.STRING },
          factLabel: { type: Type.STRING, nullable: true },
          verdict: { type: Type.STRING, enum: ["ok", "wrong", "unknown"] },
          expected: { type: Type.STRING, nullable: true },
        },
        required: ["claim", "verdict"],
      },
    },
  },
  required: ["mentioned", "brandsInOrder", "sentiment", "descriptors", "citedUrls", "claims"],
};

/** Wertet eine KI-Antwort aus: Erwähnung, Rang, Tonalität, Quellen, Faktenprüfung. */
export async function analyzeAnswer(i: AnalyzeInput): Promise<Analysis> {
  const factList = i.facts.length ? i.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") : "(kein Faktenblatt hinterlegt)";
  const instruction = `Du prüfst eine Antwort eines KI-Assistenten für eine Agentur.
Marke: ${i.brand} (Website: ${i.domain})
Bekannte Wettbewerber: ${i.competitors.join(", ") || "keine angegeben"}
Faktenblatt der Marke (verbindliche Wahrheit):
${factList}

Gestellte Frage: ${i.prompt}

Antwort des Assistenten:
"""
${i.answer.slice(0, 20000)}
"""

Gib JSON zurück:
- mentioned: wird die Marke (oder ein eindeutiger Teil des Namens, oder die Domain) genannt?
- brandsInOrder: alle genannten Unternehmen/Anbieter in der Reihenfolge ihrer ersten Nennung (Markenname genau wie oben geschrieben, wenn sie vorkommt).
- sentiment: Tonalität gegenüber der Marke von -1 (negativ) bis 1 (positiv); 0 wenn nicht genannt.
- descriptors: bis zu 6 kurze Eigenschaften, mit denen die Antwort die Marke beschreibt (z. B. "ruhig", "teuer"), in der Sprache der Antwort.
- citedUrls: alle in der Antwort sichtbaren Quellen-URLs oder Domains.
- claims: jede Tatsachenaussage über die Marke (Öffnungszeiten, Preise, Adresse, Ausstattung, Bewertung …). Vergleiche mit dem Faktenblatt: verdict "ok" wenn sie übereinstimmt, "wrong" wenn sie widerspricht (expected = richtiger Wert aus dem Faktenblatt), "unknown" wenn das Faktenblatt dazu nichts sagt. factLabel = Bezeichnung des passenden Fakts oder null.`;
  const { text } = await generate([{ text: instruction }], { responseMimeType: "application/json", responseSchema: analysisSchema, temperature: 0 });
  const a = JSON.parse(text || "{}");
  const brandLc = i.brand.toLowerCase();
  const idx = (a.brandsInOrder as string[] ?? []).findIndex((b) => b.toLowerCase().includes(brandLc) || brandLc.includes(b.toLowerCase()));
  const compLc = i.competitors.map((c) => c.toLowerCase());
  return {
    mentioned: !!a.mentioned,
    rank: a.mentioned ? (idx >= 0 ? idx + 1 : null) : null,
    brandsInOrder: a.brandsInOrder ?? [],
    competitorsMentioned: (a.brandsInOrder ?? []).filter((b: string) => compLc.some((c) => b.toLowerCase().includes(c) || c.includes(b.toLowerCase()))),
    sentiment: Math.max(-1, Math.min(1, Number(a.sentiment) || 0)),
    descriptors: a.descriptors ?? [],
    citedUrls: a.citedUrls ?? [],
    claims: (a.claims ?? []).map((c: Analysis["claims"][number]) => ({ ...c, factLabel: c.factLabel ?? null })),
  };
}

/** Freier Textauftrag (Fix-Entwürfe: FAQ, Meta-Beschreibungen, Alt-Texte). Antwort als JSON. */
export async function draftJson<T>(instruction: string, schema: object): Promise<T> {
  const { text } = await generate([{ text: instruction }], { responseMimeType: "application/json", responseSchema: schema, temperature: 0.3 });
  return JSON.parse(text || "null") as T;
}

/** Text zu einem Bild (Alt-Texte). */
export async function describeImageData(mimeType: string, base64: string, instruction: string) {
  const { text } = await generate([{ inlineData: { mimeType, data: base64 } }, { text: instruction }]);
  return text;
}

export { Type };
