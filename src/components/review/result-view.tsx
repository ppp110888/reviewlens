import type { ReviewResult } from "@/functions/core/types.ts";
import { FindingCard } from "./finding-card";
import { SuppressedList } from "./suppressed-list";
import { SummaryMetrics } from "./summary-metrics";
import { TracePanel } from "./trace-panel";

export function ResultView({ result }: { result: ReviewResult }) {
  return (
    <div className="space-y-6">
      <SummaryMetrics summary={result.summary} />

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">
          发布的意见（{result.findings.length}）
        </h2>
        {result.findings.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            本次改动没有需要发布的意见。
          </p>
        ) : (
          result.findings.map((finding) => (
            <FindingCard key={finding.id} finding={finding} />
          ))
        )}
      </section>

      <SuppressedList items={result.suppressed} />

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Agent 轨迹</h2>
        <TracePanel trace={result.trace} />
      </section>
    </div>
  );
}
