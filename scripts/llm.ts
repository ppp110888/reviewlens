import { runSemanticReview } from "../functions/core/semantic.ts";
import type { InputFile, SemanticOutcome } from "../functions/core/types.ts";

export function semanticConfig(): {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
} | null {
  const baseUrl = process.env.LLM_BASE_URL;
  const apiKey = process.env.LLM_API_KEY;
  if (!baseUrl || !apiKey) return null;
  return {
    baseUrl,
    apiKey,
    model: process.env.LLM_MODEL ?? "gpt-4o-mini",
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
