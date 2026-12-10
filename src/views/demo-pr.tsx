import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CodeView } from "@src/components/review/code-view";
import { ResultView } from "@src/components/review/result-view";
import demoJson from "@src/data/demo.json";
import type { ReviewResult } from "@/functions/core/types.ts";

interface DemoFile {
  path: string;
  content: string;
  changedLines: number[];
}

interface DemoData {
  pr: { title: string; repo: string; number: number; author: string };
  files: DemoFile[];
  baseline: { rawCount: number; verifiedCount: number; suppressedCount: number };
  result: ReviewResult;
}

const demo = demoJson as unknown as DemoData;

export function DemoPr() {
  const [activePath, setActivePath] = useState(demo.files[0]?.path ?? "");
  const activeFile = demo.files.find((file) => file.path === activePath) ??
    demo.files[0];
  const fileFindings = demo.result.findings.filter(
    (finding) => finding.file === activeFile?.path,
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>
            {demo.pr.repo} #{demo.pr.number} · {demo.pr.title}
          </CardTitle>
          <CardDescription>
            预置 PR 的离线评审结果，由同一套核心在构建期生成，用来展示「多产出 → 少发布」的闸门效果。
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-4">
          <div className="rounded-lg border px-3 py-2">
            <div className="text-[11px] text-muted-foreground">原始规则命中</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {demo.baseline.rawCount}
            </div>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <div className="text-[11px] text-muted-foreground">反方复核保留</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {demo.baseline.verifiedCount}
            </div>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <div className="text-[11px] text-muted-foreground">最终发布</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {demo.result.findings.length}
            </div>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <div className="text-[11px] text-muted-foreground">被抑制</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">
              {demo.baseline.suppressedCount}
            </div>
          </div>
        </CardContent>
      </Card>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">改动文件</h2>
          {demo.files.map((file) => (
            <Button
              key={file.path}
              variant={file.path === activeFile?.path ? "default" : "outline"}
              size="xs"
              className="font-mono"
              onClick={() => setActivePath(file.path)}
            >
              {file.path}
            </Button>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">
            底色标注本次改动行，行尾标注命中的规则
          </span>
        </div>

        {activeFile ? (
          <CodeView
            content={activeFile.content}
            findings={fileFindings}
            changedLines={activeFile.changedLines}
          />
        ) : null}
      </section>

      <ResultView result={demo.result} />
    </div>
  );
}
