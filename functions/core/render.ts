import type { Finding, ReviewResult } from "./types.ts";
import { severityLabel } from "./aggregate.ts";

export function commentMarker(finding: Finding): string {
  return `<!-- reviewlens:${finding.file}:${finding.line}:${finding.ruleId} -->`;
}

export function findingComment(finding: Finding): string {
  const lines = [
    commentMarker(finding),
    `**${severityLabel(finding.severity)}** · ${finding.title}`,
    "",
    finding.message,
    "",
    `- 规则：\`${finding.ruleId}\``,
    `- 证据（${finding.evidence.type}）：${finding.evidence.detail}`,
    `- 置信度：${finding.confidence.toFixed(2)}`,
    `- 责任 Agent：${finding.agents.join(" + ")}`,
  ];
  if (finding.patch) {
    lines.push("", "```suggestion", finding.patch, "```");
  }
  return lines.join("\n");
}

export function summaryMarkdown(result: ReviewResult): string {
  const { summary } = result;
  const rows = [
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
    "## ReviewLens 评审摘要",
    "",
    "| 指标 | 值 |",
    "| --- | --- |",
    ...rows.map(([label, value]) => `| ${label} | ${value} |`),
    "",
    "### 行级意见",
    "",
  ];

  if (result.findings.length === 0) {
    parts.push("本次改动没有需要发布的意见。", "");
  } else {
    for (const finding of result.findings) {
      parts.push(
        `#### ${finding.file}:${finding.line} · ${severityLabel(finding.severity)} · ${finding.title}`,
        "",
        finding.message,
        "",
        `- 规则：\`${finding.ruleId}\``,
        `- 证据：${finding.evidence.detail}`,
        "",
      );
    }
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

  return parts.join("\n");
}
