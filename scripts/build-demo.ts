import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEMO_CHANGED_LINES, DEMO_FILES, DEMO_PR } from "../fixtures/demo.ts";
import { collectForAgent } from "../functions/core/rules.ts";
import { verifyCandidates } from "../functions/core/aggregate.ts";
import { reviewFiles } from "../functions/core/review.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

async function main(): Promise<void> {
  const agents = ["style", "logic", "perf"] as const;
  const candidates = agents.flatMap((agent) => collectForAgent(agent, DEMO_FILES));
  const verified = verifyCandidates(candidates);
  const result = await reviewFiles(DEMO_FILES);

  const payload = {
    generatedAt: new Date().toISOString(),
    pr: DEMO_PR,
    files: DEMO_FILES.map((file) => ({
      path: file.path,
      content: file.content,
      changedLines: DEMO_CHANGED_LINES[file.path] ?? [],
    })),
    baseline: {
      rawCount: candidates.length,
      verifiedCount: verified.kept.length,
      suppressedCount: verified.suppressed.length,
    },
    result,
  };

  const target = resolve(root, "src/data/demo.json");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  console.log("demo written:", target);
  console.log(
    `raw=${candidates.length} verified=${verified.kept.length} final=${result.findings.length} suppressed=${result.suppressed.length}`,
  );
  for (const finding of result.findings) {
    console.log(
      `  [${finding.severity}] ${finding.file}:${finding.line} ${finding.ruleId}`,
    );
  }
  for (const finding of result.suppressed) {
    console.log(
      `  (suppressed) ${finding.file}:${finding.line} ${finding.ruleId} — ${finding.suppressionReason}`,
    );
  }
}

await main();
