import { useEffect, useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fetchHealth, type HealthInfo } from "@src/lib/api";
import { Architecture } from "@src/views/architecture";
import { BenchmarkView } from "@src/views/benchmark-view";
import { DemoPr } from "@src/views/demo-pr";
import { LiveReview } from "@src/views/live-review";
import { RulesConfig } from "@src/views/rules-config";

export default function App() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchHealth()
      .then((info) => {
        if (!cancelled) setHealth(info);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setHealthError(error instanceof Error ? error.message : "健康检查失败");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const modeLabel = health
    ? health.mode === "llm-assist"
      ? "规则 + 语义模型"
      : "确定性规则"
    : healthError
    ? "接口不可用"
    : "检查中";

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-4">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">ReviewLens</h1>
            <p className="text-xs text-muted-foreground">
              多角色协作的确定性代码评审 Agent
            </p>
          </div>
          <span
            className="ml-auto rounded-full border px-2.5 py-1 text-xs text-muted-foreground"
            title={healthError ?? undefined}
          >
            运行模式：{modeLabel}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        <Tabs defaultValue="live" className="space-y-6">
          <TabsList>
            <TabsTrigger value="live">实时评审</TabsTrigger>
            <TabsTrigger value="rules">规则配置</TabsTrigger>
            <TabsTrigger value="demo">预置 PR</TabsTrigger>
            <TabsTrigger value="bench">评测报告</TabsTrigger>
            <TabsTrigger value="arch">架构与边界</TabsTrigger>
          </TabsList>

          <TabsContent value="live">
            <LiveReview health={health} />
          </TabsContent>
          <TabsContent value="rules">
            <RulesConfig />
          </TabsContent>
          <TabsContent value="demo">
            <DemoPr />
          </TabsContent>
          <TabsContent value="bench">
            <BenchmarkView />
          </TabsContent>
          <TabsContent value="arch">
            <Architecture />
          </TabsContent>
        </Tabs>
      </main>

      <footer className="border-t">
        <div className="mx-auto max-w-6xl px-4 py-4 text-xs text-muted-foreground">
          评审在边缘函数内同步完成，不保存代码内容；意见仅供人工判断，不会阻塞合并。
        </div>
      </footer>
    </div>
  );
}
