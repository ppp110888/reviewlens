import { Button } from "@/components/ui/button";
import type { Finding } from "@/functions/core/types.ts";
import { recordFeedback, useFeedback } from "@src/lib/feedback-store";
import { SeverityBadge } from "./severity-badge";

export function FindingCard({ finding }: { finding: Finding }) {
  const feedback = useFeedback();
  const verdict = feedback.find((record) =>
    record.ruleId === finding.ruleId && record.file === finding.file &&
    record.line === finding.line
  )?.verdict;

  return (
    <article className="rounded-lg border bg-card p-4">
      <header className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} />
        <h3 className="text-sm font-semibold">{finding.title}</h3>
        <span className="ml-auto font-mono text-xs text-muted-foreground">
          {finding.file}:{finding.line}
        </span>
      </header>

      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {finding.message}
      </p>

      {finding.snippet ? (
        <pre className="mt-3 overflow-x-auto rounded-md border bg-muted/50 px-3 py-2 font-mono text-xs leading-5">
          {finding.snippet}
        </pre>
      ) : null}

      <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        <div>
          <dt className="inline">规则 </dt>
          <dd className="inline font-mono">{finding.ruleId}</dd>
        </div>
        <div>
          <dt className="inline">证据 </dt>
          <dd className="inline">
            {finding.evidence.type} · {finding.evidence.detail}
          </dd>
        </div>
        <div>
          <dt className="inline">置信度 </dt>
          <dd className="inline tabular-nums">{finding.confidence.toFixed(2)}</dd>
        </div>
        <div>
          <dt className="inline">Agent </dt>
          <dd className="inline">{finding.agents.join(" + ")}</dd>
        </div>
      </dl>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">这条意见：</span>
        <Button
          size="xs"
          variant={verdict === "helpful" ? "default" : "outline"}
          onClick={() =>
            recordFeedback({
              ruleId: finding.ruleId,
              verdict: "helpful",
              file: finding.file,
              line: finding.line,
            })}
        >
          有用
        </Button>
        <Button
          size="xs"
          variant={verdict === "false_positive" ? "default" : "outline"}
          onClick={() =>
            recordFeedback({
              ruleId: finding.ruleId,
              verdict: "false_positive",
              file: finding.file,
              line: finding.line,
            })}
        >
          误报
        </Button>
        {verdict ? (
          <span className="text-xs text-muted-foreground">
            已记录，统计在「规则配置」页
          </span>
        ) : null}
      </div>
    </article>
  );
}
