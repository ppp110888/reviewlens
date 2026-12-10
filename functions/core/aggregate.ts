import type { Finding, Severity, SuppressedFinding } from "./types.ts";
import { SEVERITY_WEIGHT } from "./types.ts";
import type { Candidate } from "./rules.ts";
import { normalizeMessage } from "./text.ts";

export interface AggregateOptions {
  maxInline?: number;
  maxNits?: number;
}

export interface AggregateResult {
  findings: Finding[];
  suppressed: SuppressedFinding[];
  duplicates: number;
}

function withSuppression(
  finding: Finding,
  reason: string,
): SuppressedFinding {
  return { ...finding, suppressionReason: reason };
}

function mergeFinding(left: Finding, right: Finding): Finding {
  const agents = Array.from(new Set([...left.agents, ...right.agents]));
  const severity =
    SEVERITY_WEIGHT[right.severity] > SEVERITY_WEIGHT[left.severity]
      ? right.severity
      : left.severity;
  return {
    ...left,
    agents,
    severity,
    confidence: Math.max(left.confidence, right.confidence),
    endLine: Math.max(left.endLine, right.endLine),
    message: left.message.length >= right.message.length
      ? left.message
      : right.message,
  };
}

export function verifyCandidates(
  candidates: Candidate[],
  minConfidence = 0.5,
): { kept: Finding[]; suppressed: SuppressedFinding[] } {
  const kept: Finding[] = [];
  const suppressed: SuppressedFinding[] = [];
  for (const candidate of candidates) {
    const { finding, rule, raw, ctx } = candidate;
    let reason: string | null = null;
    if (finding.line < 1 || finding.line > ctx.lines.length) {
      reason = "定位行超出文件范围";
    } else if (finding.confidence < minConfidence) {
      reason = "置信度低于发布阈值";
    } else {
      try {
        reason = rule.verify ? rule.verify(raw, ctx) : null;
      } catch {
        reason = "复核阶段异常，保守抑制";
      }
    }
    if (reason) suppressed.push(withSuppression(finding, reason));
    else kept.push(finding);
  }
  return { kept, suppressed };
}

export function aggregate(
  findings: Finding[],
  options: AggregateOptions = {},
): AggregateResult {
  const maxInline = options.maxInline ?? 8;
  const maxNits = options.maxNits ?? 2;

  const byKey = new Map<string, Finding>();
  let duplicates = 0;
  for (const finding of findings) {
    const key = [
      finding.file,
      finding.line,
      finding.ruleId,
      normalizeMessage(finding.title),
    ].join("|");
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, mergeFinding(existing, finding));
      duplicates += 1;
    } else {
      byKey.set(key, finding);
    }
  }

  const ranked = Array.from(byKey.values()).sort((a, b) => {
    const severity = SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity];
    if (severity !== 0) return severity;
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    return a.line - b.line;
  });

  const kept: Finding[] = [];
  const suppressed: SuppressedFinding[] = [];
  let nitCount = 0;
  for (const finding of ranked) {
    if (finding.severity === "nit" && nitCount >= maxNits) {
      suppressed.push(
        withSuppression(finding, "nit 级意见超过展示上限，已折叠进摘要"),
      );
      continue;
    }
    if (kept.length >= maxInline) {
      suppressed.push(
        withSuppression(finding, "超出单 PR 评论预算，已折叠进摘要"),
      );
      continue;
    }
    if (finding.severity === "nit") nitCount += 1;
    kept.push(finding);
  }

  return { findings: kept, suppressed, duplicates };
}

export function severityLabel(severity: Severity): string {
  if (severity === "blocking") return "阻塞";
  if (severity === "suggestion") return "建议";
  return "提示";
}