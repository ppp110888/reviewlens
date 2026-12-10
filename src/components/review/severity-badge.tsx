import { Badge } from "@/components/ui/badge";
import type { Severity } from "@/functions/core/types.ts";

export const SEVERITY_LABEL: Record<Severity, string> = {
  blocking: "阻塞",
  suggestion: "建议",
  nit: "提示",
};

export const SEVERITY_COLOR: Record<Severity, string> = {
  blocking: "var(--sev-blocking)",
  suggestion: "var(--sev-suggestion)",
  nit: "var(--sev-nit)",
};

const SEVERITY_TINT: Record<Severity, string> = {
  blocking: "var(--sev-blocking-tint)",
  suggestion: "var(--sev-suggestion-tint)",
  nit: "var(--sev-nit-tint)",
};

export function severityTint(severity: Severity): string {
  return SEVERITY_TINT[severity];
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <Badge
      variant="outline"
      className="font-medium"
      style={{ borderColor: SEVERITY_COLOR[severity], color: SEVERITY_COLOR[severity] }}
    >
      {SEVERITY_LABEL[severity]}
    </Badge>
  );
}
