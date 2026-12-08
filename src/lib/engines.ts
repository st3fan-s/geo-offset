export type EngineId = "chatgpt" | "gemini" | "copilot" | "claude" | "perplexity" | "ai_mode" | "ai_overviews";

export const ENGINES: { id: EngineId; name: string; mode: "auto" | "manual"; color: string; dash: string; url?: string }[] = [
  { id: "chatgpt", name: "ChatGPT", mode: "manual", color: "var(--ink)", dash: "", url: "https://chatgpt.com/" },
  { id: "gemini", name: "Gemini", mode: "auto", color: "var(--cyan)", dash: "7 4" },
  { id: "copilot", name: "Copilot", mode: "manual", color: "var(--mag)", dash: "2 3", url: "https://copilot.microsoft.com/" },
  { id: "claude", name: "Claude", mode: "manual", color: "var(--ochre)", dash: "9 3 2 3", url: "https://claude.ai/new" },
  { id: "perplexity", name: "Perplexity", mode: "manual", color: "var(--red)", dash: "1 3", url: "https://www.perplexity.ai/" },
  { id: "ai_mode", name: "AI Mode", mode: "auto", color: "var(--grn)", dash: "4 4" },
  { id: "ai_overviews", name: "AI Overviews", mode: "auto", color: "var(--vio)", dash: "12 4" },
];

export const engineName = (id: string) => ENGINES.find((e) => e.id === id)?.name ?? id;
export const MANUAL_ENGINES = ENGINES.filter((e) => e.mode === "manual");
