import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const PIPELINE = [
  {
    step: "01",
    name: "文件接入",
    detail: "过滤不支持的类型并在轨迹里留痕，避免把二进制或配置文件的噪声带进下游。",
  },
  {
    step: "02",
    name: "三个生产者并行",
    detail:
      "规范检查员、逻辑漏洞员、性能优化员各自只跑自己的规则集，产出带规则与原始上下文的候选意见。",
  },
  {
    step: "03",
    name: "反方复核",
    detail:
      "先校验定位行与置信度阈值，再执行每条规则自带的反证逻辑；不通过就抑制并写明原因。",
  },
  {
    step: "04",
    name: "汇总与闸门",
    detail:
      "按 文件+行号+规则+标题 去重合并，按严重度排序，再用评论预算与 nit 上限控制发布数量。",
  },
  {
    step: "05",
    name: "输出",
    detail: "结构化 JSON、PR 行级评论（带幂等标记）与摘要评论，三种形态共用同一份结果。",
  },
];

const BOUNDARIES = [
  "v1 用正则加括号/缩进扫描做结构分析，没有引入 Tree-sitter AST，跨文件与类型信息缺失，复杂控制流可能漏报。",
  "评测语料是 29 个自建标注用例，不是生产统计；修复 SQL 拼接漏报后补了 dev 回归用例，test 集不再是严格盲测。",
  "GitHub 与 GitLab 的评论链路用本地 mock 服务覆盖了首次发布、幂等跳过、摘要更新、增量范围与 dry-run，但没有在真实 PR/MR 上跑过。",
  "反馈调优只按规则统计精确率并给出关闭或降级建议，不会自动改配置，也不会回灌模型。",
  "语义模型默认未配置，线上运行在确定性模式；使用者可以在「规则配置」页自带 API Key，模型意见即使开启也强制为建议级并标注 model_reason。",
];

const INTEGRATIONS = [
  {
    name: "在线站点",
    usage: "公开访问，打开即用；规则配置与自带模型 Key 存在浏览器本地。",
  },
  {
    name: "本地一键运行",
    usage: "npm install && npm start（控制台与 API 都在 127.0.0.1:4173，不需要 Deno）",
  },
  {
    name: "边缘函数",
    usage: "POST /functions/v1/app/api/review（可带 config 与 llm），另有 /api/health 与 /api/rules。",
  },
  {
    name: "本地 CLI",
    usage: "npm run review -- src/a.ts src/b.py --config .reviewlens.json",
  },
  {
    name: "PR / MR 评审",
    usage: "npm run review:pr -- --platform github|gitlab --repo owner/name --pr 123 --incremental",
  },
  {
    name: "GitHub Action",
    usage: ".github/workflows/reviewlens.yml 在 pull_request 事件触发。",
  },
  {
    name: "规则配置",
    usage: "前端「规则配置」页 / 仓库 .reviewlens.json，字段完全一致。",
  },
  {
    name: "反馈调优",
    usage: "npm run feedback -- --repo owner/name --pr 123 --write 建议配置.json",
  },
];

export function Architecture() {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>流水线</CardTitle>
          <CardDescription>
            角色是证据生产线，不是会聊天的 persona：每个 Agent 只对自己能证明的问题负责。
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-5">
          {PIPELINE.map((item) => (
            <div key={item.step} className="rounded-lg border p-3">
              <div className="font-mono text-xs text-muted-foreground">{item.step}</div>
              <div className="mt-1 text-sm font-semibold">{item.name}</div>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {item.detail}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>通信机制</CardTitle>
            <CardDescription>共享类型化黑板，而不是自由文本互聊。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>
              所有 Agent 读写同一份 <code className="font-mono">Finding</code> 结构：
              规则 ID、责任 Agent、严重度、置信度、定位行、代码片段与证据类型。
            </p>
            <p>
              因为意见是结构化的，复核可以机械地反证，闸门可以按预算裁剪，PR 评论可以带幂等标记，
              每条结论都能追溯到规则和证据。
            </p>
            <p>
              语义模型是可选的第四个生产者：输出强制为建议级、置信度固定 0.6、证据类型为
              <code className="font-mono"> model_reason</code>，最多 4 条，越界行号与未知文件直接丢弃；
              模型失败不影响规则结果。
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>诚实边界</CardTitle>
            <CardDescription>没做到的事情写清楚，比夸大效果更有说服力。</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
              {BOUNDARIES.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>接入方式</CardTitle>
          <CardDescription>同一套核心代码，多种运行形态。</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {INTEGRATIONS.map((item) => (
            <div key={item.name} className="rounded-lg border p-3">
              <div className="text-sm font-semibold">{item.name}</div>
              <p className="mt-2 font-mono text-xs leading-relaxed text-muted-foreground">
                {item.usage}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
