import type { Finding, ReviewResult } from "../../functions/core/types.ts";
import { SUMMARY_MARKER } from "./types.ts";

export function buildSummaryBody(
  result: ReviewResult,
  inlineCount: number,
  rest: Finding[],
  notes: string[],
): string {
  const { summary } = result;
  const rows: [string, string][] = [
    ["文件 / 行数", `${summary.files} / ${summary.lines}`],
    ["阻塞", String(summary.blocking)],
    ["建议", String(summary.suggestions)],
    ["提示", String(summary.nits)],
    ["被抑制", String(summary.suppressed)],
    ["去重", String(summary.duplicates)],
    ["耗时", `${summary.durationMs} ms`],
    ["模式", summary.mode === "llm-assist" ? "规则 + 语义模型" : "确定性规则"],
  ];

  const parts: string[] = [
    SUMMARY_MARKER,
    "## ReviewLens 评审摘要",
    "",
    "| 指标 | 值 |",
    "| --- | --- |",
    ...rows.map(([label, value]) => `| ${label} | ${value} |`),
    "",
    `行级评论 ${inlineCount} 条；本评论不阻塞合并，仅供人工判断。`,
    "",
  ];

  if (notes.length > 0) {
    parts.push("### 评审范围说明", "", ...notes.map((note) => `- ${note}`), "");
  }

  if (rest.length > 0) {
    parts.push("### 未落在本次 diff 内的意见", "");
    for (const finding of rest) {
      parts.push(
        `- ${finding.file}:${finding.line} · ${finding.title} — ${finding.message}`,
      );
    }
    parts.push("");
  }

  if (result.suppressed.length > 0) {
    parts.push("### 被抑制的意见", "");
    for (const finding of result.suppressed) {
      parts.push(
        `- ${finding.file}:${finding.line} \`${finding.ruleId}\` — ${finding.suppressionReason}`,
      );
    }
    parts.push("");
  }

  parts.push("### Agent 轨迹", "");
  for (const entry of result.trace) {
    parts.push(
      `- ${entry.label}：产出 ${entry.produced}，保留 ${entry.kept}，耗时 ${entry.durationMs} ms${
        entry.note ? `（${entry.note}）` : ""
      }`,
    );
  }
  parts.push("");

  if (summary.mode === "llm-assist") {
    parts.push(
      "> 语义模型给出的意见证据类型为 model_reason，必须人工确认后再采纳。",
      "",
    );
  }

  return parts.join("\n");
}
