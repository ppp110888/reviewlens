import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ResultView } from "@src/components/review/result-view";
import { SAMPLES } from "@src/data/samples";
import type { ReviewResult } from "@/functions/core/types.ts";
import { requestReview, type HealthInfo } from "@src/lib/api";
import {
  configToPayload,
  isDefaultConfig,
  useReviewConfig,
} from "@src/lib/config-store";
import { isLlmConfigured, llmToPayload, useLlm } from "@src/lib/llm-store";

interface Draft {
  path: string;
  content: string;
}

export function LiveReview({ health }: { health: HealthInfo | null }) {
  const [drafts, setDrafts] = useState<Draft[]>([
    { path: SAMPLES[0].path, content: SAMPLES[0].code },
  ]);
  const [result, setResult] = useState<ReviewResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const config = useReviewConfig();
  const llm = useLlm();

  const maxFiles = health?.limits.maxFiles ?? 4;
  const canSubmit = drafts.some((draft) => draft.content.trim().length > 0);
  const configSummary = isDefaultConfig(config)
    ? "默认规则配置"
    : `自定义配置：关闭 ${config.disabledRules.length} 条规则，自定义规则 ${config.customRules.length} 条`;
  const llmSummary = isLlmConfigured(llm)
    ? "语义模型：已用自带 Key"
    : "语义模型：未配置";

  function updateDraft(index: number, patch: Partial<Draft>) {
    setDrafts((current) =>
      current.map((draft, position) =>
        position === index ? { ...draft, ...patch } : draft
      )
    );
  }

  function loadSample(sampleId: string) {
    const sample = SAMPLES.find((item) => item.id === sampleId);
    if (!sample) return;
    setDrafts([{ path: sample.path, content: sample.code }]);
    setResult(null);
    setError(null);
  }

  async function run() {
    setRunning(true);
    setError(null);
    try {
      setResult(
        await requestReview(drafts, configToPayload(config), llmToPayload(llm)),
      );
    } catch (cause) {
      setResult(null);
      setError(cause instanceof Error ? cause.message : "评审失败");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <Card className="h-fit">
        <CardHeader>
          <CardTitle>待评审代码</CardTitle>
          <CardDescription>
            支持 .ts / .tsx / .js / .jsx / .mjs / .cjs / .py，单次最多 {maxFiles} 个文件。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {SAMPLES.map((sample) => (
              <Button
                key={sample.id}
                variant="outline"
                size="xs"
                title={sample.expect}
                onClick={() => loadSample(sample.id)}
              >
                {sample.label}
              </Button>
            ))}
          </div>

          {drafts.map((draft, index) => (
            <div key={index} className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center gap-2">
                <Input
                  value={draft.path}
                  aria-label="文件路径"
                  placeholder="src/example.ts"
                  className="font-mono text-xs"
                  onChange={(event) =>
                    updateDraft(index, { path: event.target.value })}
                />
                {drafts.length > 1 ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      setDrafts((current) =>
                        current.filter((_, position) => position !== index)
                      )}
                  >
                    移除
                  </Button>
                ) : null}
              </div>
              <Textarea
                value={draft.content}
                aria-label="代码内容"
                rows={16}
                spellCheck={false}
                className="font-mono text-xs leading-5"
                onChange={(event) =>
                  updateDraft(index, { content: event.target.value })}
              />
            </div>
          ))}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={drafts.length >= maxFiles}
              onClick={() =>
                setDrafts((current) => [
                  ...current,
                  { path: `src/file${current.length + 1}.ts`, content: "" },
                ])}
            >
              添加文件
            </Button>
            <span className="text-xs text-muted-foreground">
              {configSummary}（在「规则配置」页调整）· {llmSummary}
            </span>
            <Button
              size="sm"
              className="ml-auto"
              disabled={running || !canSubmit}
              onClick={run}
            >
              {running ? <Spinner /> : null}
              {running ? "评审中" : "开始评审"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-4">
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>评审请求失败</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {running ? (
          <Card>
            <CardContent className="flex items-center gap-3 py-8 text-sm text-muted-foreground">
              <Spinner />
              三个规则 Agent 并行执行中，随后进入反方复核与汇总闸门。
            </CardContent>
          </Card>
        ) : null}

        {!running && result ? <ResultView result={result} /> : null}

        {!running && !result && !error ? (
          <Card>
            <CardHeader>
              <CardTitle>结果会出现在这里</CardTitle>
              <CardDescription>
                评审结果包含：发布的行级意见、被抑制的意见及原因、每个 Agent 的产出与保留数量。
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              选一个示例或粘贴自己的代码，然后点击「开始评审」。评审在边缘函数里同步完成，
              不保存任何代码内容。
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
