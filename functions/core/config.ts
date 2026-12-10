import type { AgentId, Language, Severity } from "./types.ts";

export interface CustomRuleConfig {
  id: string;
  agent: AgentId;
  title: string;
  message: string;
  pattern: string;
  flags: string;
  severity: Severity;
  confidence: number;
  category: string;
  languages: Language[];
  evidence: string;
  skipTests: boolean;
}

export interface ReviewConfig {
  disabledRules: string[];
  severityOverrides: Record<string, Severity>;
  confidenceOverrides: Record<string, number>;
  customRules: CustomRuleConfig[];
  ignorePaths: string[];
  ignoreTokens: string[];
  maxInline: number | null;
  maxNits: number | null;
  minConfidence: number;
}

export const DEFAULT_CONFIG: ReviewConfig = {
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

export const CONFIG_LIMITS = {
  maxCustomRules: 20,
  maxPatternLength: 200,
  maxMessageLength: 400,
  maxPaths: 50,
  maxPathLength: 200,
  maxTokens: 10,
  maxTokenLength: 40,
};

const SEVERITIES: Severity[] = ["blocking", "suggestion", "nit"];
const LANGUAGES: Language[] = ["javascript", "typescript", "python"];
const CUSTOM_AGENTS: AgentId[] = ["style", "logic", "perf"];
const RULE_ID = /^[a-z0-9][a-z0-9/_-]{1,63}$/;
const ALLOWED_FLAGS = /^[imsu]*$/;

// 嵌套量词是灾难性回溯的主要来源，自定义正则直接拒绝。
const NESTED_QUANTIFIER = /\([^)]*[+*][^)]*\)\s*[+*]/;

export interface ConfigParseResult {
  config: ReviewConfig;
  errors: string[];
}

function asStringList(
  raw: unknown,
  field: string,
  max: number,
  maxLength: number,
  errors: string[],
): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    errors.push(`${field} 必须是字符串数组`);
    return [];
  }
  if (raw.length > max) {
    errors.push(`${field} 最多 ${max} 项`);
    return [];
  }
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string" || entry.trim() === "") {
      errors.push(`${field} 的每一项必须是非空字符串`);
      continue;
    }
    if (entry.length > maxLength) {
      errors.push(`${field} 的每一项不能超过 ${maxLength} 个字符`);
      continue;
    }
    out.push(entry.trim());
  }
  return out;
}

function parseCustomRule(
  raw: unknown,
  index: number,
  errors: string[],
): CustomRuleConfig | null {
  const label = `customRules[${index}]`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    errors.push(`${label} 必须是对象`);
    return null;
  }
  const item = raw as Record<string, unknown>;
  const id = typeof item.id === "string" ? item.id.trim() : "";
  if (!RULE_ID.test(id)) {
    errors.push(`${label}.id 只能包含小写字母、数字、/ _ -，长度 2-64`);
    return null;
  }
  const agent = item.agent as AgentId;
  if (!CUSTOM_AGENTS.includes(agent)) {
    errors.push(`${label}.agent 只能是 style / logic / perf`);
    return null;
  }
  const title = typeof item.title === "string" ? item.title.trim() : "";
  if (!title || title.length > 60) {
    errors.push(`${label}.title 需要 1-60 个字符`);
    return null;
  }
  const message = typeof item.message === "string" ? item.message.trim() : "";
  if (!message || message.length > CONFIG_LIMITS.maxMessageLength) {
    errors.push(`${label}.message 需要 1-${CONFIG_LIMITS.maxMessageLength} 个字符`);
    return null;
  }
  const pattern = typeof item.pattern === "string" ? item.pattern : "";
  if (!pattern || pattern.length > CONFIG_LIMITS.maxPatternLength) {
    errors.push(`${label}.pattern 需要 1-${CONFIG_LIMITS.maxPatternLength} 个字符`);
    return null;
  }
  if (NESTED_QUANTIFIER.test(pattern)) {
    errors.push(`${label}.pattern 含有嵌套量词，可能导致灾难性回溯`);
    return null;
  }
  const flags = typeof item.flags === "string" ? item.flags : "";
  if (!ALLOWED_FLAGS.test(flags)) {
    errors.push(`${label}.flags 只能包含 i m s u`);
    return null;
  }
  try {
    new RegExp(pattern, flags);
  } catch {
    errors.push(`${label}.pattern 不是合法正则`);
    return null;
  }
  const severity = item.severity as Severity;
  if (!SEVERITIES.includes(severity)) {
    errors.push(`${label}.severity 只能是 blocking / suggestion / nit`);
    return null;
  }
  const confidence = item.confidence === undefined ? 0.7 : Number(item.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    errors.push(`${label}.confidence 必须在 0-1 之间`);
    return null;
  }
  const languages = item.languages === undefined
    ? LANGUAGES
    : asStringList(item.languages, `${label}.languages`, 3, 20, errors)
      .filter((value): value is Language =>
        (LANGUAGES as string[]).includes(value)
      );
  if (languages.length === 0) {
    errors.push(`${label}.languages 只能是 javascript / typescript / python`);
    return null;
  }

  return {
    id: `custom/${id}`,
    agent,
    title,
    message,
    pattern,
    flags,
    severity,
    confidence,
    category: typeof item.category === "string" && item.category.trim()
      ? item.category.trim().slice(0, 20)
      : "自定义",
    languages,
    evidence: typeof item.evidence === "string" && item.evidence.trim()
      ? item.evidence.trim().slice(0, 200)
      : `自定义规则 ${id} 命中 ${pattern}`,
    skipTests: item.skipTests === true,
  };
}

function parseRecord<T extends string | number>(
  raw: unknown,
  field: string,
  validate: (value: unknown) => value is T,
  errors: string[],
): Record<string, T> {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    errors.push(`${field} 必须是对象`);
    return {};
  }
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!RULE_ID.test(key.replace(/^custom\//, ""))) {
      errors.push(`${field}.${key} 的规则 ID 不合法`);
      continue;
    }
    if (!validate(value)) {
      errors.push(`${field}.${key} 的取值不合法`);
      continue;
    }
    out[key] = value;
  }
  return out;
}

const isSeverity = (value: unknown): value is Severity =>
  typeof value === "string" && (SEVERITIES as string[]).includes(value);

const isConfidence = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

export function parseConfig(raw: unknown): ConfigParseResult {
  const errors: string[] = [];
  if (raw === undefined || raw === null) {
    return { config: { ...DEFAULT_CONFIG }, errors };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { config: { ...DEFAULT_CONFIG }, errors: ["config 必须是对象"] };
  }

  const input = raw as Record<string, unknown>;

  const disabledRules = asStringList(
    input.disabledRules,
    "disabledRules",
    64,
    64,
    errors,
  );

  const severityOverrides = parseRecord<Severity>(
    input.severityOverrides,
    "severityOverrides",
    isSeverity,
    errors,
  );
  const confidenceOverrides = parseRecord<number>(
    input.confidenceOverrides,
    "confidenceOverrides",
    isConfidence,
    errors,
  );

  const customRules: CustomRuleConfig[] = [];
  if (input.customRules !== undefined) {
    if (!Array.isArray(input.customRules)) {
      errors.push("customRules 必须是数组");
    } else if (input.customRules.length > CONFIG_LIMITS.maxCustomRules) {
      errors.push(`customRules 最多 ${CONFIG_LIMITS.maxCustomRules} 条`);
    } else {
      input.customRules.forEach((entry, index) => {
        const rule = parseCustomRule(entry, index, errors);
        if (rule) customRules.push(rule);
      });
      const seen = new Set<string>();
      for (const rule of customRules) {
        if (seen.has(rule.id)) errors.push(`customRules 中 ${rule.id} 重复`);
        seen.add(rule.id);
      }
    }
  }

  const ignorePaths = asStringList(
    input.ignorePaths,
    "ignorePaths",
    CONFIG_LIMITS.maxPaths,
    CONFIG_LIMITS.maxPathLength,
    errors,
  );
  const ignoreTokens = asStringList(
    input.ignoreTokens,
    "ignoreTokens",
    CONFIG_LIMITS.maxTokens,
    CONFIG_LIMITS.maxTokenLength,
    errors,
  );

  const maxInline = input.maxInline === undefined || input.maxInline === null
    ? null
    : Number(input.maxInline);
  if (maxInline !== null && (!Number.isInteger(maxInline) || maxInline < 0 || maxInline > 50)) {
    errors.push("maxInline 必须是 0-50 的整数");
  }
  const maxNits = input.maxNits === undefined || input.maxNits === null
    ? null
    : Number(input.maxNits);
  if (maxNits !== null && (!Number.isInteger(maxNits) || maxNits < 0 || maxNits > 20)) {
    errors.push("maxNits 必须是 0-20 的整数");
  }

  const minConfidence = input.minConfidence === undefined
    ? DEFAULT_CONFIG.minConfidence
    : Number(input.minConfidence);
  if (!isConfidence(minConfidence)) {
    errors.push("minConfidence 必须在 0-1 之间");
  }

  return {
    config: {
      disabledRules,
      severityOverrides,
      confidenceOverrides,
      customRules,
      ignorePaths,
      ignoreTokens,
      maxInline: Number.isInteger(maxInline) ? maxInline : null,
      maxNits: Number.isInteger(maxNits) ? maxNits : null,
      minConfidence: isConfidence(minConfidence)
        ? minConfidence
        : DEFAULT_CONFIG.minConfidence,
    },
    errors,
  };
}

function pathPatternToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  const prefix = normalized.endsWith("/") ? `${normalized}**` : normalized;
  const escaped = prefix
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .split("**")
    .map((part) => part.replace(/\*/g, "[^/]*"))
    .join(".*");
  return new RegExp(`^${escaped}$`);
}

export function isIgnoredPath(path: string, patterns: string[]): boolean {
  if (patterns.length === 0) return false;
  const normalized = path.replace(/\\/g, "/");
  return patterns.some((pattern) => pathPatternToRegExp(pattern).test(normalized));
}

export function serializeConfig(config: ReviewConfig): Record<string, unknown> {
  return {
    disabledRules: config.disabledRules,
    severityOverrides: config.severityOverrides,
    confidenceOverrides: config.confidenceOverrides,
    customRules: config.customRules.map((rule) => ({
      id: rule.id.replace(/^custom\//, ""),
      agent: rule.agent,
      title: rule.title,
      message: rule.message,
      pattern: rule.pattern,
      flags: rule.flags,
      severity: rule.severity,
      confidence: rule.confidence,
      category: rule.category,
      languages: rule.languages,
      evidence: rule.evidence,
      skipTests: rule.skipTests,
    })),
    ignorePaths: config.ignorePaths,
    ignoreTokens: config.ignoreTokens,
    maxInline: config.maxInline,
    maxNits: config.maxNits,
    minConfidence: config.minConfidence,
  };
}
