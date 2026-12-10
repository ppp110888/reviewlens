import type { TraceEntry } from "@/functions/core/types.ts";

const STATUS_LABEL: Record<TraceEntry["status"], string> = {
  completed: "完成",
  skipped: "跳过",
  error: "失败",
};

const STATUS_COLOR: Record<TraceEntry["status"], string> = {
  completed: "var(--sev-nit)",
  skipped: "var(--site-muted)",
  error: "var(--sev-blocking)",
};

export function TracePanel({ trace }: { trace: TraceEntry[] }) {
  const maxDuration = Math.max(1, ...trace.map((entry) => entry.durationMs));

  return (
    <ol className="space-y-2">
      {trace.map((entry) => {
        const ratio = entry.produced === 0
          ? 0
          : Math.min(1, entry.kept / entry.produced);
        return (
          <li key={`${entry.agent}-${entry.label}`} className="rounded-lg border bg-card px-3 py-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span
                className="size-2 rounded-full"
                style={{ background: STATUS_COLOR[entry.status] }}
                aria-hidden
              />
              <span className="font-medium">{entry.label}</span>
              <span className="text-xs text-muted-foreground">
                {STATUS_LABEL[entry.status]}
              </span>
              <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                产出 {entry.produced} → 保留 {entry.kept} · {entry.durationMs} ms
              </span>
            </div>

            <div className="mt-2 flex items-center gap-2">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.round(ratio * 100)}%`,
                    background: "var(--site-accent)",
                  }}
                />
              </div>
              <div
                className="h-1 w-16 overflow-hidden rounded-full bg-muted"
                title={`耗时 ${entry.durationMs} ms`}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.round((entry.durationMs / maxDuration) * 100)}%`,
                    background: "var(--site-muted)",
                  }}
                />
              </div>
            </div>

            {entry.note ? (
              <p className="mt-2 text-xs text-muted-foreground">{entry.note}</p>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
