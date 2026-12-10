import type { ReviewSummary } from "@/functions/core/types.ts";

interface Tile {
  label: string;
  value: string;
  tone?: "blocking" | "suggestion" | "nit" | "muted";
}

export function SummaryMetrics({ summary }: { summary: ReviewSummary }) {
  const tiles: Tile[] = [
    { label: "文件 / 行数", value: `${summary.files} / ${summary.lines}` },
    {
      label: "阻塞",
      value: String(summary.blocking),
      tone: summary.blocking > 0 ? "blocking" : "muted",
    },
    {
      label: "建议",
      value: String(summary.suggestions),
      tone: summary.suggestions > 0 ? "suggestion" : "muted",
    },
    { label: "提示", value: String(summary.nits), tone: summary.nits > 0 ? "nit" : "muted" },
    { label: "被抑制", value: String(summary.suppressed), tone: "muted" },
    { label: "去重", value: String(summary.duplicates), tone: "muted" },
    { label: "耗时", value: `${summary.durationMs} ms`, tone: "muted" },
    {
      label: "模式",
      value: summary.mode === "llm-assist" ? "规则 + 语义模型" : "确定性规则",
      tone: "muted",
    },
  ];

  const toneColor: Record<NonNullable<Tile["tone"]>, string> = {
    blocking: "var(--sev-blocking)",
    suggestion: "var(--sev-suggestion)",
    nit: "var(--sev-nit)",
    muted: "var(--site-fg)",
  };

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
      {tiles.map((tile) => (
        <div key={tile.label} className="rounded-lg border bg-card px-3 py-2">
          <div className="text-[11px] text-muted-foreground">{tile.label}</div>
          <div
            className="mt-1 text-sm font-semibold tabular-nums"
            style={{ color: toneColor[tile.tone ?? "muted"] }}
          >
            {tile.value}
          </div>
        </div>
      ))}
    </div>
  );
}
