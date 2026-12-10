export type Language = "javascript" | "typescript" | "python";

export type AgentId = "style" | "logic" | "perf" | "semantic";

export type Severity = "blocking" | "suggestion" | "nit";

export type EvidenceType =
  | "rule_id"
  | "pattern"
  | "dataflow"
  | "model_reason";

export interface InputFile {
  path: string;
  content: string;
}

export interface Finding {
  id: string;
  ruleId: string;
  agent: AgentId;
  agents: AgentId[];
  category: string;
  severity: Severity;
  confidence: number;
  title: string;
  message: string;
  file: string;
  line: number;
  endLine: number;
  snippet: string;
  evidence: {
    type: EvidenceType;
    detail: string;
  };
  patch?: string;
}

export interface SuppressedFinding extends Finding {
  suppressionReason: string;
}

export interface TraceEntry {
  agent: string;
  label: string;
  status: "completed" | "skipped" | "error";
  durationMs: number;
  produced: number;
  kept: number;
  note?: string;
}

export interface AgentStat {
  agent: AgentId;
  label: string;
  produced: number;
  kept: number;
  durationMs: number;
}

export interface ReviewSummary {
  files: number;
  lines: number;
  findings: number;
  blocking: number;
  suggestions: number;
  nits: number;
  suppressed: number;
  duplicates: number;
  durationMs: number;
  mode: "deterministic" | "llm-assist";
}

export interface ReviewResult {
  ok: true;
  summary: ReviewSummary;
  findings: Finding[];
  suppressed: SuppressedFinding[];
  trace: TraceEntry[];
  agentStats: AgentStat[];
  llm: "not_configured" | "used" | "failed";
}

export type SemanticStatus = "not_configured" | "used" | "failed";

export interface SemanticOutcome {
  status: SemanticStatus;
  findings: Finding[];
  note?: string;
}

export type SemanticReviewer = (
  files: InputFile[],
) => Promise<SemanticOutcome>;

export const AGENT_LABELS: Record<AgentId, string> = {
  style: "规范检查员",
  logic: "逻辑漏洞员",
  perf: "性能优化员",
  semantic: "语义复核",
};

export const SEVERITY_WEIGHT: Record<Severity, number> = {
  blocking: 3,
  suggestion: 2,
  nit: 1,
};
