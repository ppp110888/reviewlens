import { useSyncExternalStore } from "react";
import type { AgentId, Severity } from "@/functions/core/types.ts";

export interface CustomRuleDraft {
  id: string;
  agent: AgentId;
  title: string;
  message: string;
  pattern: string;
  flags: string;
  severity: Severity;
  confidence: number;
  category: string;
  languages: string[];
  evidence: string;
  skipTests: boolean;
}

export interface ConfigDraft {
  disabledRules: string[];
  severityOverrides: Record<string, Severity>;
  confidenceOverrides: Record<string, number>;
  customRules: CustomRuleDraft[];
  ignorePaths: string[];
  ignoreTokens: string[];
  maxInline: number | null;
  maxNits: number | null;
  minConfidence: number;
}

export const EMPTY_CONFIG: ConfigDraft = {
  disabledRules: [],
  severityOverrides: {},
  confidenceOverrides: {},
  customRules: [],
  ignorePaths: [],
  ignoreTokens: [],
  maxInline: null,
  maxNits: null,
  minConfidence: 0.5,
};

const STORAGE_KEY = "reviewlens.config.v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function normalizeConfig(raw: unknown): ConfigDraft {
  if (!isRecord(raw)) return { ...EMPTY_CONFIG };

  const severityOverrides: Record<string, Severity> = {};
  if (isRecord(raw.severityOverrides)) {
    for (const [key, value] of Object.entries(raw.severityOverrides)) {
      if (
        value === "blocking" ||
        value === "suggestion" ||
        value === "nit"
      ) {
        severityOverrides[key] = value;
      }
    }
  }

  const confidenceOverrides: Record<string, number> = {};
  if (isRecord(raw.confidenceOverrides)) {
    for (const [key, value] of Object.entries(raw.confidenceOverrides)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        confidenceOverrides[key] = value;
      }
    }
  }

  const customRules: CustomRuleDraft[] = Array.isArray(raw.customRules)
    ? raw.customRules.filter(isRecord).map((rule) => ({
      id: typeof rule.id === "string" ? rule.id : "",
      agent: (rule.agent === "style" || rule.agent === "logic" ||
          rule.agent === "perf"
        ? rule.agent
        : "style") as AgentId,
      title: typeof rule.title === "string" ? rule.title : "",
      message: typeof rule.message === "string" ? rule.message : "",
      pattern: typeof rule.pattern === "string" ? rule.pattern : "",
      flags: typeof rule.flags === "string" ? rule.flags : "",
      severity: (rule.severity === "blocking" || rule.severity === "nit"
        ? rule.severity
        : "suggestion") as Severity,
      confidence: typeof rule.confidence === "number" ? rule.confidence : 0.7,
      category: typeof rule.category === "string" ? rule.category : "自定义",
      languages: stringList(rule.languages),
      evidence: typeof rule.evidence === "string" ? rule.evidence : "",
      skipTests: rule.skipTests === true,
    }))
    : [];

  return {
    disabledRules: stringList(raw.disabledRules),
    severityOverrides,
    confidenceOverrides,
    customRules,
    ignorePaths: stringList(raw.ignorePaths),
    ignoreTokens: stringList(raw.ignoreTokens),
    maxInline: numberOrNull(raw.maxInline),
    maxNits: numberOrNull(raw.maxNits),
    minConfidence: typeof raw.minConfidence === "number" &&
        Number.isFinite(raw.minConfidence)
      ? raw.minConfidence
      : EMPTY_CONFIG.minConfidence,
  };
}

export function isDefaultConfig(config: ConfigDraft): boolean {
  return config.disabledRules.length === 0 &&
    Object.keys(config.severityOverrides).length === 0 &&
    Object.keys(config.confidenceOverrides).length === 0 &&
    config.customRules.length === 0 &&
    config.ignorePaths.length === 0 &&
    config.ignoreTokens.length === 0 &&
    config.maxInline === null &&
    config.maxNits === null &&
    config.minConfidence === EMPTY_CONFIG.minConfidence;
}

export function configToPayload(config: ConfigDraft): unknown {
  return {
    disabledRules: config.disabledRules,
    severityOverrides: config.severityOverrides,
    confidenceOverrides: config.confidenceOverrides,
    // 界面上新建但还没填写的规则不参与请求，避免整次评审被服务端拒绝。
    customRules: config.customRules.filter((rule) =>
      rule.id.trim() !== "" || rule.title.trim() !== "" ||
      rule.message.trim() !== "" || rule.pattern.trim() !== ""
    ),
    ignorePaths: config.ignorePaths,
    ignoreTokens: config.ignoreTokens,
    maxInline: config.maxInline,
    maxNits: config.maxNits,
    minConfidence: config.minConfidence,
  };
}

let cached: ConfigDraft | null = null;
const listeners = new Set<() => void>();

function read(): ConfigDraft {
  if (typeof localStorage === "undefined") return { ...EMPTY_CONFIG };
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    return text ? normalizeConfig(JSON.parse(text)) : { ...EMPTY_CONFIG };
  } catch {
    return { ...EMPTY_CONFIG };
  }
}

export function getConfig(): ConfigDraft {
  if (!cached) cached = read();
  return cached;
}

export function setConfig(next: ConfigDraft): void {
  cached = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(configToPayload(next)));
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

export function useReviewConfig(): ConfigDraft {
  return useSyncExternalStore(subscribe, getConfig, getConfig);
}
