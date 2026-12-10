import type { Finding } from "@/functions/core/types.ts";
import { SEVERITY_COLOR, severityTint } from "./severity-badge";

interface CodeViewProps {
  content: string;
  findings?: Finding[];
  changedLines?: number[];
}

export function CodeView({ content, findings = [], changedLines }: CodeViewProps) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const byLine = new Map<number, Finding>();
  for (const finding of findings) byLine.set(finding.line, finding);
  const changed = new Set(changedLines ?? []);

  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <div className="py-2 font-mono text-xs leading-5">
        {lines.map((line, index) => {
          const number = index + 1;
          const finding = byLine.get(number);
          const background = finding
            ? severityTint(finding.severity)
            : changed.has(number)
            ? "var(--code-line-changed)"
            : undefined;
          return (
            <div
              key={number}
              className="flex gap-3 px-3"
              style={background ? { background } : undefined}
            >
              <span className="w-9 shrink-0 select-none text-right tabular-nums text-muted-foreground">
                {number}
              </span>
              <span className="whitespace-pre">{line === "" ? " " : line}</span>
              {finding ? (
                <span
                  className="ml-auto shrink-0 pl-3 text-[11px]"
                  style={{ color: SEVERITY_COLOR[finding.severity] }}
                >
                  {finding.ruleId}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
