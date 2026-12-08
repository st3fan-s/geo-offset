import { GoogleGenAI, Type } from "@google/genai";
import { takeQuota } from "./quota";
import type { Analysis } from "@/db/schema";

const MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

function client() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY fehlt. Kostenlosen Schlüssel unter aistudio.google.com anlegen.");
  return new GoogleGenAI({ apiKey });
}

export const geminiConfigured = () => !!process.env.GEMINI_API_KEY;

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
  await takeQuota("gemini");
  const r = await client().models.generateContent({
    model: MODEL,
    contents: prompt,
    config: { tools: [{ googleSearch: {} }] },
  });
  const chunks = r.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const raw = chunks.map((c) => c.web?.uri).filter((u): u is string => !!u);
  const cited = await Promise.all(raw.slice(0, 12).map(resolveRedirect));
  return { text: r.text ?? "", citedUrls: [...new Set(cited)] };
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
  await takeQuota("gemini");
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
  const r = await client().models.generateContent({
    model: MODEL,
    contents: instruction,
    config: { responseMimeType: "application/json", responseSchema: analysisSchema, temperature: 0 },
  });
  const a = JSON.parse(r.text ?? "{}");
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
  await takeQuota("gemini");
  const r = await client().models.generateContent({
    model: MODEL,
    contents: instruction,
    config: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.3 },
  });
  return JSON.parse(r.text ?? "null") as T;
}

export { Type };
