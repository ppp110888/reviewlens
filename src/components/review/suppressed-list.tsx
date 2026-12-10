import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { SuppressedFinding } from "@/functions/core/types.ts";
import { SeverityBadge } from "./severity-badge";

export function SuppressedList({ items }: { items: SuppressedFinding[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;

  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="flex items-center gap-3">
        <h3 className="text-sm font-semibold">被抑制的意见（{items.length}）</h3>
        <Button
          variant="ghost"
          size="xs"
          className="ml-auto"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "收起" : "展开"}
        </Button>
      </div>

      {open ? (
        <ul className="mt-3 space-y-2">
          {items.map((item) => (
            <li key={item.id} className="rounded-md border px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <SeverityBadge severity={item.severity} />
                <span className="text-sm font-medium">{item.title}</span>
                <span className="ml-auto font-mono text-xs text-muted-foreground">
                  {item.file}:{item.line} · {item.ruleId}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                抑制原因：{item.suppressionReason}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">
          复核与闸门阶段丢弃的意见默认折叠，避免淹没真正需要处理的问题。
        </p>
      )}
    </section>
  );
}
