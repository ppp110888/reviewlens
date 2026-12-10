import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import benchmarkJson from "@src/data/benchmark.json";

type StageId = "raw" | "verified" | "full";
type SplitId = "dev" | "test" | "all";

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

interface Benchmark {
  generatedAt: string;
  corpus: {
    cases: number;
    dev: number;
    test: number;
    expectedFindings: number;
    cleanCases: number;
    languages: string[];
  };
  stages: { id: StageId; label: string; description: string }[];
  splits: Record<SplitId, SplitReport>;
  byRule: {
    ruleId: string;
    expected: number;
    matched: number;
    produced: number;
    recall: number;
  }[];
  latency: { avgMs: number; maxMs: number; runs: number };
  notes: string[];
  failures: { id?: string; ruleId?: string; reason?: string }[];
}

const benchmark = benchmarkJson as unknown as Benchmark;

const SPLIT_LABEL: Record<SplitId, string> = {
  test: "test 集",
  dev: "dev 集",
  all: "全部用例",
};

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function BenchmarkView() {
  const [split, setSplit] = useState<SplitId>("test");
  const report = benchmark.splits[split];

  const metricRows: { label: string; render: (metrics: StageMetrics) => string }[] = [
    { label: "命中（TP）", render: (m) => String(m.tp) },
    { label: "误报（FP）", render: (m) => String(m.fp) },
    { label: "漏报（FN）", render: (m) => String(m.fn) },
    { label: "精确率", render: (m) => percent(m.precision) },
    { label: "召回率", render: (m) => percent(m.recall) },
    { label: "阻塞级误报", render: (m) => String(m.blockingFp) },
    { label: "干净文件误报 / 文件", render: (m) => m.cleanFpPerFile.toFixed(2) },
    { label: "产出条数", render: (m) => String(m.findings) },
  ];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>自建标注语料</CardTitle>
          <CardDescription>
            语料与指标由 <code className="font-mono">npm run data</code> 复现，
            数字来自本地运行，不是生产统计。
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border px-3 py-2">
            <div className="text-[11px] text-muted-foreground">用例</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {benchmark.corpus.cases}
            </div>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <div className="text-[11px] text-muted-foreground">dev / test</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {benchmark.corpus.dev} / {benchmark.corpus.test}
            </div>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <div className="text-[11px] text-muted-foreground">期望意见</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {benchmark.corpus.expectedFindings}
            </div>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <div className="text-[11px] text-muted-foreground">干净文件</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {benchmark.corpus.cleanCases}
            </div>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <div className="text-[11px] text-muted-foreground">语言</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {benchmark.corpus.languages.length}
            </div>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <div className="text-[11px] text-muted-foreground">平均耗时</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {benchmark.latency.avgMs} ms
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>三段流水线对比</CardTitle>
          <CardDescription>
            {SPLIT_LABEL[split]}：{report.cases} 个用例，{report.expected} 条期望意见，
            {report.cleanCases} 个干净文件。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(Object.keys(SPLIT_LABEL) as SplitId[]).map((id) => (
              <Button
                key={id}
                size="xs"
                variant={id === split ? "default" : "outline"}
                onClick={() => setSplit(id)}
              >
                {SPLIT_LABEL[id]}
              </Button>
            ))}
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>指标</TableHead>
                {benchmark.stages.map((stage) => (
                  <TableHead key={stage.id} title={stage.description}>
                    {stage.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {metricRows.map((row) => (
                <TableRow key={row.label}>
                  <TableCell className="font-medium">{row.label}</TableCell>
                  {benchmark.stages.map((stage) => (
                    <TableCell key={stage.id} className="tabular-nums">
                      {row.render(report.stages[stage.id])}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <p className="text-xs text-muted-foreground">
            {benchmark.stages.map((stage) => `${stage.label}：${stage.description}`).join("；")}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>按规则召回</CardTitle>
          <CardDescription>
            期望命中数来自标注语料，产出条数包含未被标注覆盖的额外命中。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>规则</TableHead>
                <TableHead className="text-right">期望</TableHead>
                <TableHead className="text-right">命中</TableHead>
                <TableHead className="text-right">产出</TableHead>
                <TableHead className="text-right">召回</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {benchmark.byRule.map((rule) => (
                <TableRow key={rule.ruleId}>
                  <TableCell className="font-mono text-xs">{rule.ruleId}</TableCell>
                  <TableCell className="text-right tabular-nums">{rule.expected}</TableCell>
                  <TableCell className="text-right tabular-nums">{rule.matched}</TableCell>
                  <TableCell className="text-right tabular-nums">{rule.produced}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {percent(rule.recall)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>口径与已知问题</CardTitle>
          <CardDescription>评测结果的可信边界写在这里，避免把自测数字当成生产效果。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {benchmark.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
          {benchmark.failures.length === 0 ? (
            <p className="text-sm">
              当前未通过用例：<span className="font-semibold">0</span>
            </p>
          ) : (
            <ul className="space-y-1 text-sm">
              {benchmark.failures.map((failure, index) => (
                <li key={index} className="font-mono text-xs">
                  {failure.id ?? failure.ruleId ?? "unknown"} — {failure.reason ?? ""}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
