import { useSyncExternalStore } from "react";

export interface LlmDraft {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export const EMPTY_LLM: LlmDraft = { baseUrl: "", apiKey: "", model: "" };

const STORAGE_KEY = "reviewlens.llm.v1";

function read(): LlmDraft {
  if (typeof localStorage === "undefined") return { ...EMPTY_LLM };
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    if (!text) return { ...EMPTY_LLM };
    const raw = JSON.parse(text) as Record<string, unknown>;
    return {
      baseUrl: typeof raw.baseUrl === "string" ? raw.baseUrl : "",
      apiKey: typeof raw.apiKey === "string" ? raw.apiKey : "",
      model: typeof raw.model === "string" ? raw.model : "",
    };
  } catch {
    return { ...EMPTY_LLM };
  }
}

export function isLlmConfigured(llm: LlmDraft): boolean {
  return llm.baseUrl.trim() !== "" && llm.apiKey.trim() !== "";
}

export function llmToPayload(llm: LlmDraft): unknown | undefined {
  if (!isLlmConfigured(llm)) return undefined;
  const model = llm.model.trim();
  return {
    baseUrl: llm.baseUrl.trim(),
    apiKey: llm.apiKey.trim(),
    ...(model ? { model } : {}),
  };
}

let cached: LlmDraft | null = null;
const listeners = new Set<() => void>();

export function getLlm(): LlmDraft {
  if (!cached) cached = read();
  return cached;
}

export function setLlm(next: LlmDraft): void {
  cached = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式下写入失败时，配置只在本次会话内生效。
  }
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLlm(): LlmDraft {
  return useSyncExternalStore(subscribe, getLlm, getLlm);
}
