export function changedLinesFromPatch(patch: string): Set<number> {
  const lines = new Set<number>();
  let current = 0;
  for (const raw of patch.split("\n")) {
    const header = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (header) {
      current = Number(header[1]);
      continue;
    }
    if (current === 0) continue;
    if (raw.startsWith("-") || raw.startsWith("\\")) continue;
    if (raw.startsWith("+") || raw.startsWith(" ")) {
      lines.add(current);
      current += 1;
    }
  }
  return lines;
}
