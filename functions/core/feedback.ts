import type { Severity } from "./types.ts";

export type Verdict = "helpful" | "false_positive";

export interface FeedbackEntry {
  ruleId: string;
  verdict: Verdict;
}

export interface RuleFeedbackStats {
  ruleId: string;
  helpful: number;
  falsePositive: number;
  total: number;
  precision: number;
}

export interface FeedbackSuggestion {
  stats: RuleFeedbackStats[];
  config: {
    disabledRules: string[];
    severityOverrides: Record<string, Severity>;
  };
  notes: string[];
}

export const FEEDBACK_THRESHOLDS = {
  minSamples: 3,
  disableBelow: 0.35,
  downgradeBelow: 0.6,
};

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function summarizeFeedback(
  entries: FeedbackEntry[],
  defaultSeverities: Record<string, Severity> = {},
): FeedbackSuggestion {
  const byRule = new Map<string, { helpful: number; falsePositive: number }>();
  for (const entry of entries) {
    if (!entry.ruleId) continue;
    const bucket = byRule.get(entry.ruleId) ?? { helpful: 0, falsePositive: 0 };
    if (entry.verdict === "helpful") bucket.helpful += 1;
    else bucket.falsePositive += 1;
    byRule.set(entry.ruleId, bucket);
  }

  const stats: RuleFeedbackStats[] = [];
  const disabledRules: string[] = [];
  const severityOverrides: Record<string, Severity> = {};
  const notes: string[] = [];

  for (const [ruleId, bucket] of Array.from(byRule.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    const total = bucket.helpful + bucket.falsePositive;
    const precision = round(bucket.helpful / Math.max(1, total));
    stats.push({
      ruleId,
      helpful: bucket.helpful,
      falsePositive: bucket.falsePositive,
      total,
      precision,
    });

    if (total < FEEDBACK_THRESHOLDS.minSamples) {
      notes.push(`${ruleId} 只有 ${total} 条反馈，样本不足，不做调整`);
      continue;
    }
    if (precision < FEEDBACK_THRESHOLDS.disableBelow) {
      disabledRules.push(ruleId);
      notes.push(
        `${ruleId} 精确率 ${precision}（${total} 条反馈），建议在配置里关闭`,
      );
      continue;
    }
    if (
      defaultSeverities[ruleId] === "blocking" &&
      precision < FEEDBACK_THRESHOLDS.downgradeBelow
    ) {
      severityOverrides[ruleId] = "suggestion";
      notes.push(
        `${ruleId} 精确率 ${precision}（${total} 条反馈），建议从阻塞降级为建议`,
      );
    }
  }

  if (stats.length === 0) notes.push("没有可用的反馈数据");

  return { stats, config: { disabledRules, severityOverrides }, notes };
}
