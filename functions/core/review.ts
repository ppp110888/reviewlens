import type {
  AgentId,
  AgentStat,
  Finding,
  InputFile,
  ReviewResult,
  SemanticReviewer,
  SemanticOutcome,
  SuppressedFinding,
  TraceEntry,
} from "./types.ts";
import { AGENT_LABELS } from "./types.ts";
import type { ReviewConfig } from "./config.ts";
import { DEFAULT_CONFIG, isIgnoredPath } from "./config.ts";
import { collectForAgent, countLines, unsupportedFiles } from "./rules.ts";
import { aggregate, verifyCandidates } from "./aggregate.ts";
import { normalizeMessage } from "./text.ts";

export type { SemanticReviewer, SemanticOutcome } from "./types.ts";

export interface ReviewOptions {
  semanticReviewer?: SemanticReviewer;
  maxInline?: number;
  maxNits?: number;
  config?: ReviewConfig;
}

const PRODUCERS: AgentId[] = ["style", "logic", "perf"];

export async function reviewFiles(
  files: InputFile[],
  options: ReviewOptions = {},
): Promise<ReviewResult> {
  const startedAt = Date.now();
  const config = options.config ?? DEFAULT_CONFIG;
  const skipped = unsupportedFiles(files);
  const skippedPaths = new Set(skipped);
  const ignored = files
    .filter((file) => isIgnoredPath(file.path, config.ignorePaths))
    .map((file) => file.path);
  const ignoredPaths = new Set(ignored);
  const usable = files.filter(
    (file) => !skippedPaths.has(file.path) && !ignoredPaths.has(file.path),
  );

  const producerRuns = await Promise.all(
    PRODUCERS.map(async (agent) => {
      const agentStart = Date.now();
      await Promise.resolve();
      const candidates = collectForAgent(agent, usable, config);
      return {
        agent,
        candidates,
        durationMs: Date.now() - agentStart,
      };
    }),
  );

  let semantic: SemanticOutcome = { status: "not_configured", findings: [] };
  let semanticDuration = 0;
  if (options.semanticReviewer) {
    const semanticStart = Date.now();
    try {
      semantic = await options.semanticReviewer(usable);
    } catch (error) {
      semantic = {
        status: "failed",
        findings: [],
        note: error instanceof Error ? error.message : "semantic reviewer error",
      };
    }
    semanticDuration = Date.now() - semanticStart;
  }

  const verifyStart = Date.now();
  const verified = verifyCandidates(
    producerRuns.flatMap((run) => run.candidates),
    config.minConfidence,
  );
  const verifyDuration = Date.now() - verifyStart;

  const ruleKeys = new Set(
    verified.kept.map(
      (finding) =>
        `${finding.file}|${finding.line}|${normalizeMessage(finding.title)}`,
    ),
  );
  const semanticKept: Finding[] = [];
  const semanticSuppressed: SuppressedFinding[] = [];
  for (const finding of semantic.findings) {
    const key = `${finding.file}|${finding.line}|${normalizeMessage(finding.title)}`;
    if (ruleKeys.has(key)) {
      semanticSuppressed.push({
        ...finding,
        suppressionReason: "与规则意见定位重复，保留确定性版本",
      });
    } else {
      semanticKept.push(finding);
    }
  }

  const aggregateStart = Date.now();
  const merged = aggregate([...verified.kept, ...semanticKept], {
    maxInline: options.maxInline ?? config.maxInline ?? undefined,
    maxNits: options.maxNits ?? config.maxNits ?? undefined,
  });
  const aggregateDuration = Date.now() - aggregateStart;

  const suppressed: SuppressedFinding[] = [
    ...verified.suppressed,
    ...semanticSuppressed,
    ...merged.suppressed,
  ];

  const trace: TraceEntry[] = producerRuns.map((run) => ({
    agent: run.agent,
    label: AGENT_LABELS[run.agent],
    status: usable.length === 0 ? "skipped" : "completed",
    durationMs: run.durationMs,
    produced: run.candidates.length,
    kept: verified.kept.filter((finding) => finding.agent === run.agent).length,
    note: usable.length === 0 ? "没有可分析的文件" : undefined,
  }));

  if (options.semanticReviewer) {
    trace.push({
      agent: "semantic",
      label: AGENT_LABELS.semantic,
      status: semantic.status === "failed" ? "error" : "completed",
      durationMs: semanticDuration,
      produced: semantic.findings.length,
      kept: semanticKept.filter((finding) =>
        merged.findings.some((kept) => kept.id === finding.id),
      ).length,
      note: semantic.status === "failed"
        ? semantic.note ?? "语义复核失败"
        : semantic.status === "not_configured"
        ? "未配置模型端点，跳过"
        : semanticSuppressed.length > 0
        ? `与规则意见重复 ${semanticSuppressed.length} 条`
        : undefined,
    });
  }

  if (skipped.length > 0 || ignored.length > 0) {
    const notes: string[] = [];
    if (skipped.length > 0) notes.push(`跳过不支持的类型：${skipped.join("、")}`);
    if (ignored.length > 0) notes.push(`按配置忽略：${ignored.join("、")}`);
    trace.unshift({
      agent: "ingest",
      label: "文件接入",
      status: "skipped",
      durationMs: 0,
      produced: 0,
      kept: 0,
      note: notes.join("；"),
    });
  }

  trace.push({
    agent: "verifier",
    label: "反方复核",
    status: "completed",
    durationMs: verifyDuration,
    produced: producerRuns.reduce((sum, run) => sum + run.candidates.length, 0),
    kept: verified.kept.length,
  });

  trace.push({
    agent: "aggregator",
    label: "汇总与闸门",
    status: "completed",
    durationMs: aggregateDuration,
    produced: verified.kept.length + semanticKept.length,
    kept: merged.findings.length,
    note: merged.duplicates > 0
      ? `去重 ${merged.duplicates} 条`
      : undefined,
  });

  const agentStats: AgentStat[] = producerRuns.map((run) => ({
    agent: run.agent,
    label: AGENT_LABELS[run.agent],
    produced: run.candidates.length,
    kept: verified.kept.filter((finding) => finding.agent === run.agent).length,
    durationMs: run.durationMs,
  }));

  const blocking = merged.findings.filter(
    (finding) => finding.severity === "blocking",
  ).length;
  const suggestions = merged.findings.filter(
    (finding) => finding.severity === "suggestion",
  ).length;

  return {
    ok: true,
    summary: {
      files: usable.length,
      lines: countLines(usable),
      findings: merged.findings.length,
      blocking,
      suggestions,
      nits: merged.findings.length - blocking - suggestions,
      suppressed: suppressed.length,
      duplicates: merged.duplicates,
      durationMs: Date.now() - startedAt,
      mode: semantic.status === "used" ? "llm-assist" : "deterministic",
    },
    findings: merged.findings,
    suppressed,
    trace,
    agentStats,
    llm: semantic.status,
  };
}
