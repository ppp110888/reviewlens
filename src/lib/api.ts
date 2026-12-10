import type { InputFile, ReviewResult } from "@/functions/core/types.ts";

const BASE = "/functions/v1/app";

export interface HealthInfo {
  ok: boolean;
  service: string;
  version: string;
  mode: "deterministic" | "llm-assist";
  limits: {
    maxFiles: number;
    maxBytes: number;
    maxLines: number;
    maxPathLength: number;
  };
}

export interface RuleDescriptor {
  id: string;
  agent: "style" | "logic" | "perf" | "semantic";
  category: string;
  title: string;
  severity: "blocking" | "suggestion" | "nit";
  confidence: number;
  languages: string[];
}

async function parse<T>(response: Response): Promise<T> {
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message = (data as { message?: string } | null)?.message;
    throw new Error(message ?? `请求失败（HTTP ${response.status}）`);
  }
  return data as T;
}

export async function fetchHealth(): Promise<HealthInfo> {
  const response = await fetch(`${BASE}/api/health`, {
    headers: { accept: "application/json" },
  });
  return parse<HealthInfo>(response);
}

export async function fetchRules(): Promise<RuleDescriptor[]> {
  const response = await fetch(`${BASE}/api/rules`, {
    headers: { accept: "application/json" },
  });
  const data = await parse<{ ok: boolean; rules: RuleDescriptor[] }>(response);
  return data.rules;
}

export async function requestReview(
  files: InputFile[],
  config?: unknown,
  llm?: unknown,
): Promise<ReviewResult> {
  const body: Record<string, unknown> = { files };
  if (config !== undefined) body.config = config;
  if (llm !== undefined) body.llm = llm;
  const response = await fetch(`${BASE}/api/review`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return parse<ReviewResult>(response);
}
