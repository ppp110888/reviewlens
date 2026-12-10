import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CORPUS, type CorpusCase } from "../fixtures/corpus.ts";
import { collectForAgent, RULES } from "../functions/core/rules.ts";
import { verifyCandidates } from "../functions/core/aggregate.ts";
import { reviewFiles } from "../functions/core/review.ts";
import type { Finding, InputFile } from "../functions/core/types.ts";

type StageId = "raw" | "verified" | "full";

interface StageMetrics {
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  blockingFp: number;
  cleanFpPerFile: number;
  findings: number;
}

interface SplitReport {
  cases: number;
  expected: number;
  cleanCases: number;
  stages: Record<StageId, StageMetrics>;
}

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

function toFiles(item: CorpusCase): InputFile[] {
  return [{ path: item.path, content: item.code }];
}

function rawFindings(files: InputFile[]): Finding[] {
  const agents = ["style", "logic", "perf"] as const;
  return agents.flatMap((agent) =>
    collectForAgent(agent, files).map((candidate) => candidate.finding)
  );
}

function verifiedFindings(files: InputFile[]): Finding[] {
  const agents = ["style", "logic", "perf"] as const;
  const candidates = agents.flatMap((agent) => collectForAgent(agent, files));
  return verifyCandidates(candidates).kept;
}

async function fullFindings(files: InputFile[]): Promise<Finding[]> {
  const result = await reviewFiles(files);
  return result.findings;
}

function score(
  expected: { ruleId: string; line: number }[],
  got: Finding[],
): { tp: number; fp: number; fn: number; blockingFp: number; missed: string[]; extra: string[] } {
  const used = new Set<number>();
  let tp = 0;
  const missed: string[] = [];
  for (const want of expected) {
    const index = got.findIndex(
      (finding, i) =>
        !used.has(i) &&
        finding.ruleId === want.ruleId &&
        Math.abs(finding.line - want.line) <= 1,
    );
    if (index >= 0) {
      used.add(index);
      tp += 1;
    } else {
      missed.push(`${want.ruleId}@${want.line}`);
    }
  }
  let fp = 0;
  let blockingFp = 0;
  const extra: string[] = [];
  got.forEach((finding, index) => {
    if (used.has(index)) return;
    fp += 1;
    if (finding.severity === "blocking") blockingFp += 1;
    extra.push(`${finding.ruleId}@${finding.line}`);
  });
  return {
    tp,
    fp,
    fn: expected.length - tp,
    blockingFp,
    missed,
    extra,
  };
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

async function evaluateSplit(items: CorpusCase[]): Promise<{
  report: SplitReport;
  failures: unknown[];
  ruleStats: Map<string, { expected: number; matched: number; produced: number }>;
}> {
  const stages: StageId[] = ["raw", "verified", "full"];
  const totals: Record<StageId, { tp: number; fp: number; fn: number; blockingFp: number; findings: number; cleanFp: number }> = {
    raw: { tp: 0, fp: 0, fn: 0, blockingFp: 0, findings: 0, cleanFp: 0 },
    verified: { tp: 0, fp: 0, fn: 0, blockingFp: 0, findings: 0, cleanFp: 0 },
    full: { tp: 0, fp: 0, fn: 0, blockingFp: 0, findings: 0, cleanFp: 0 },
  };
  const failures: unknown[] = [];
  const ruleStats = new Map<string, { expected: number; matched: number; produced: number }>();
  const cleanCases = items.filter((item) => item.expected.length === 0).length;

  for (const item of items) {
    const files = toFiles(item);
    const stageFindings: Record<StageId, Finding[]> = {
      raw: rawFindings(files),
      verified: verifiedFindings(files),
      full: await fullFindings(files),
    };

    for (const stage of stages) {
      const got = stageFindings[stage];
      const result = score(item.expected, got);
      const bucket = totals[stage];
      bucket.tp += result.tp;
      bucket.fp += result.fp;
      bucket.fn += result.fn;
      bucket.blockingFp += result.blockingFp;
      bucket.findings += got.length;
      if (item.expected.length === 0) bucket.cleanFp += result.fp;

      if (stage === "full") {
        for (const want of item.expected) {
          const entry = ruleStats.get(want.ruleId) ?? { expected: 0, matched: 0, produced: 0 };
          entry.expected += 1;
          if (!result.missed.includes(`${want.ruleId}@${want.line}`)) {
            entry.matched += 1;
          }
          ruleStats.set(want.ruleId, entry);
        }
        for (const finding of got) {
          const entry = ruleStats.get(finding.ruleId) ?? { expected: 0, matched: 0, produced: 0 };
          entry.produced += 1;
          ruleStats.set(finding.ruleId, entry);
        }
        if (result.missed.length > 0 || result.extra.length > 0) {
          failures.push({
            caseId: item.id,
            split: item.split,
            path: item.path,
            missed: result.missed,
            extra: result.extra,
          });
        }
      }
    }
  }

  const report: SplitReport = {
    cases: items.length,
    expected: items.reduce((sum, item) => sum + item.expected.length, 0),
    cleanCases,
    stages: {} as Record<StageId, StageMetrics>,
  };

  for (const stage of stages) {
    const bucket = totals[stage];
    report.stages[stage] = {
      tp: bucket.tp,
      fp: bucket.fp,
      fn: bucket.fn,
      precision: round(bucket.tp / Math.max(1, bucket.tp + bucket.fp)),
      recall: round(bucket.tp / Math.max(1, bucket.tp + bucket.fn)),
      blockingFp: bucket.blockingFp,
      cleanFpPerFile: round(bucket.cleanFp / Math.max(1, cleanCases), 2),
      findings: bucket.findings,
    };
  }

  return { report, failures, ruleStats };
}

async function main(): Promise<void> {
  const dev = CORPUS.filter((item) => item.split === "dev");
  const test = CORPUS.filter((item) => item.split === "test");

  const devEval = await evaluateSplit(dev);
  const testEval = await evaluateSplit(test);
  const allEval = await evaluateSplit(CORPUS);

  const latencies: number[] = [];
  for (const item of CORPUS) {
    const files = toFiles(item);
    const start = Date.now();
    await reviewFiles(files);
    latencies.push(Date.now() - start);
  }

  const mergedRules = allEval.ruleStats;
  const uncoveredRules = RULES.filter((rule) => !mergedRules.has(rule.id)).map(
    (rule) => rule.id,
  );

  const payload = {
    generatedAt: new Date().toISOString(),
    corpus: {
      cases: CORPUS.length,
      dev: dev.length,
      test: test.length,
      expectedFindings: CORPUS.reduce((sum, item) => sum + item.expected.length, 0),
      cleanCases: CORPUS.filter((item) => item.expected.length === 0).length,
      languages: ["javascript", "typescript", "python"],
    },
    stages: [
      {
        id: "raw",
        label: "原始规则命中",
        description: "三条 Agent 直接输出，不做复核、去重和闸门",
      },
      {
        id: "verified",
        label: "复核后",
        description: "反方复核抑制误报，但仍不排序、不限流",
      },
      {
        id: "full",
        label: "完整流水线",
        description: "复核 + 锚点去重 + 排序 + 评论预算闸门",
      },
    ],
    splits: {
      dev: devEval.report,
      test: testEval.report,
      all: allEval.report,
    },
    byRule: Array.from(mergedRules.entries())
      .map(([ruleId, stats]) => ({
        ruleId,
        expected: stats.expected,
        matched: stats.matched,
        produced: stats.produced,
        recall: round(stats.matched / Math.max(1, stats.expected)),
      }))
      .sort((a, b) => a.ruleId.localeCompare(b.ruleId)),
    latency: {
      avgMs: round(
        latencies.reduce((sum, value) => sum + value, 0) / latencies.length,
        2,
      ),
      maxMs: Math.max(...latencies),
      runs: latencies.length,
    },
    notes: [
      `语料为自建标注用例，覆盖 3 种语言、${mergedRules.size}/${RULES.length} 条规则与 ${
        CORPUS.filter((item) => item.expected.length === 0).length
      } 个干净文件，不是生产统计。`,
      "首轮评测在 test 集漏报 logic/raw-sql 的字符串拼接写法，修复后补了 dev 回归用例；因此 test 集不再具备严格盲测意义。",
      ...uncoveredRules.length > 0
        ? [`未被语料正例覆盖的规则：${uncoveredRules.join("、")}。`]
        : [],
    ],
    failures: [...devEval.failures, ...testEval.failures],
  };

  const target = resolve(root, "src/data/benchmark.json");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  const testReport = payload.splits.test;
  console.log("benchmark written:", target);
  for (const stage of ["raw", "verified", "full"] as StageId[]) {
    const m = testReport.stages[stage];
    console.log(
      `test/${stage}: precision=${m.precision} recall=${m.recall} fp=${m.fp} fn=${m.fn} blockingFp=${m.blockingFp} cleanFpPerFile=${m.cleanFpPerFile}`,
    );
  }
  console.log("failures:", payload.failures.length);
  for (const failure of payload.failures) {
    console.log(" -", JSON.stringify(failure));
  }
}

await main();
