import { runSemanticReview } from "./core/semantic.ts";
import type { InputFile, SemanticOutcome } from "./core/types.ts";

function env(name: string): string | undefined {
  try {
    return Deno.env.get(name) ?? undefined;
  } catch {
    return undefined;
  }
}

export function semanticConfig(): {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
} | null {
  const baseUrl = env("LLM_BASE_URL");
  const apiKey = env("LLM_API_KEY");
  if (!baseUrl || !apiKey) return null;
  return {
    baseUrl,
    apiKey,
    model: env("LLM_MODEL") ?? "gpt-4o-mini",
    timeoutMs: 20000,
  };
}

export function createSemanticReviewer():
  | ((files: InputFile[]) => Promise<SemanticOutcome>)
  | undefined {
  const config = semanticConfig();
  if (!config) return undefined;
  return (files) => runSemanticReview(files, config);
}
