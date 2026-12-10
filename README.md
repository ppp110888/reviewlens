# ReviewLens

多角色协作的确定性代码评审 Agent：三个规则 Agent 并行产出候选意见，反方复核抑制误报，汇总闸门控制评论预算，最后输出结构化结果或 PR 行级评论。

设计原则是「角色是证据生产线，不是会聊天的 persona」：每条意见都能追溯到规则 ID、证据类型和置信度，模型只作为可选的第四个生产者，且永远不会阻塞合并。

## 架构

```
文件接入 → [规范检查员 | 逻辑漏洞员 | 性能优化员] 并行 → 反方复核 → 汇总与闸门 → 输出
                    ↘ 语义复核（可选，LLM） ↗
```

- **共享黑板**：所有 Agent 读写同一份 `Finding` 结构（`functions/core/types.ts`），不做自由文本互聊。
- **反方复核**：先校验定位行与置信度阈值，再执行每条规则自带的反证逻辑；不通过就抑制并写明原因。
- **汇总闸门**：按 `文件 + 行号 + 规则 + 标题` 去重合并，按严重度排序，再用评论预算（默认 8 条）与 nit 上限（默认 2 条）裁剪。
- **语义复核**：强制为建议级、置信度固定 0.6、证据类型 `model_reason`、最多 4 条；越界行号与未知文件直接丢弃；模型失败不影响规则结果。

核心代码是零依赖的纯 TypeScript，同一份代码同时跑在 Deno 边缘函数、Node CLI / GitHub Action 和单元测试里。

## 快速开始

```bash
npm install
npm run test:core      # 71 个单元测试（核心 / 配置 / 语义 / PR 平台 / 反馈）
npm run typecheck      # 前端 + Node 侧类型检查
npm run data           # 重新生成 demo.json 与 benchmark.json
npm run build          # 数据 + 类型检查 + 生产构建
```

本地联调需要同时起边缘函数和前端：

```bash
npm run dev:function   # deno run --allow-net --allow-env dev/function-local.ts (127.0.0.1:8000)
npm run dev            # Vite 开发服务器，/functions/v1/app 代理到 8000
```

## 四种接入方式

| 形态 | 用法 |
| --- | --- |
| 边缘函数 | `POST /functions/v1/app/api/review`（可带 `config`），限制 4 个文件 / 8 万字符 / 4000 行；`GET /api/health` 返回运行模式与限额；`GET /api/rules` 返回规则目录 |
| 本地 CLI | `npm run review -- src/a.ts src/b.py [--format json] [--config 文件] [--no-config] [--exit-code]` |
| PR 评审 | `npm run review:pr -- --platform github|gitlab --repo owner/name --pr 123 [--incremental]`（需要 `GITHUB_TOKEN` / `GITLAB_TOKEN`） |
| GitHub Action | `.github/workflows/reviewlens.yml`，在 `pull_request` 事件触发 |

PR 评论带幂等标记 `<!-- reviewlens:file:line:ruleId -->`：已发过的意见不会重复发，摘要评论会被更新而不是叠加。评论事件固定为 `COMMENT`，不会阻塞合并。

摘要评论里记录了本次评审的 head commit（`<!-- reviewlens:head:<sha> -->`）。加上 `--incremental` 后，机器人只评审「上次评审的 commit 到当前 head」之间变更过的文件，重复推送不会把整份 diff 再扫一遍。

本地演练不需要任何平台凭据：

```bash
npm run review:pr -- --fixture --dry-run
```

## 规则配置

同一份配置结构被四处复用：前端「规则配置」页（存在浏览器本地）、`POST /api/review` 的 `config` 字段、CLI 的 `--config`、仓库里的 `.reviewlens.json`（PR 机器人自动读取，优先级低于 `--config`）。

| 字段 | 作用 |
| --- | --- |
| `disabledRules` | 关闭指定规则 |
| `severityOverrides` / `confidenceOverrides` | 覆盖某条规则的严重度 / 置信度 |
| `customRules` | 自定义正则规则：归属 Agent、严重度、置信度、适用语言、是否跳过测试文件 |
| `ignorePaths` | glob 匹配的路径整体跳过（支持 `**` 与 `*`） |
| `ignoreTokens` | 额外的忽略注释标记，默认已有 `reviewlens-ignore` / `rl-ignore` |
| `maxInline` / `maxNits` | 行级意见与 nit 的预算上限 |
| `minConfidence` | 反方复核的置信度门槛，默认 0.5 |

非法配置会被直接拒绝而不是静默降级：规则 ID 不合法、正则编译失败、含嵌套量词（灾难性回溯）、数值越界都会返回 `400 invalid_config` 并说明原因。自定义正则只在去掉字符串与注释的代码上匹配。

## 人工反馈调优

在「实时评审」的结果卡片上标记「有用 / 误报」，前端会按规则统计精确率并给出关闭或降级建议（样本 ≥ 3、精确率 < 0.35 建议关闭；阻塞级规则精确率 < 0.6 建议降级为建议）。反馈只存在浏览器本地，可导出 JSON。

命令行可以直接读取 PR 上评论的 👍 / 👎 反应，生成建议配置：

```bash
npm run feedback -- --repo owner/name --pr 123 --write .reviewlens.suggested.json
npm run feedback -- --input feedback.json
```

## 规则与证据

22 条确定性规则，分属三个 Agent：规范 5 条、逻辑 10 条、性能 7 条，覆盖 TypeScript / JavaScript / Python。证据类型有四种：`rule_id`、`pattern`、`dataflow`、`model_reason`。

复核阶段会主动抑制常见误报，例如 `== null`、`typeof` 比较、注释里写明忽略（`reviewlens-ignore` / `rl-ignore`）、`RegExp.exec`、带 `Promise.all` 的循环查询。

## 评测

`npm run data` 用自建标注语料跑三段流水线（原始命中 / 复核后 / 完整流水线），结果写入 `src/data/benchmark.json`。

当前语料：29 个用例（dev 18 / test 11）、31 条期望意见、6 个干净文件，覆盖 22/22 条规则。

| 集合 | 阶段 | 精确率 | 召回率 | 阻塞级误报 | 干净文件误报/文件 |
| --- | --- | --- | --- | --- | --- |
| test | 原始命中 | 0.917 | 1.000 | 0 | 0.00 |
| test | 复核后 | 1.000 | 1.000 | 0 | 0.00 |
| test | 完整流水线 | 1.000 | 1.000 | 0 | 0.00 |
| 全部 | 原始命中 | 0.861 | 1.000 | 0 | 0.50 |
| 全部 | 完整流水线 | 1.000 | 1.000 | 0 | 0.00 |

单次评审平均耗时 0.03 ms（本地 Node 计时）。

## 可选语义模型

配置 `LLM_BASE_URL`、`LLM_API_KEY`（可选 `LLM_MODEL`）后，评审会额外调用一次 OpenAI 兼容的 `/chat/completions`，摘要里的模式从 `deterministic` 变为 `llm-assist`。未配置时完全走确定性规则。

## 诚实边界

- v1 用正则加括号/缩进扫描做结构分析，没有引入 Tree-sitter AST，跨文件与类型信息缺失，复杂控制流可能漏报。
- 评测语料是自建用例，不是生产统计；修复 SQL 拼接漏报后补了 dev 回归用例，test 集不再是严格盲测。
- GitHub 与 GitLab 的评论链路用本地 mock 服务覆盖了首次发布、幂等跳过、摘要更新、增量范围与 dry-run，但没有在真实 PR/MR 上跑过（需要平台 token）。
- 反馈调优目前只统计精确率并给建议，不会自动改配置，也不会回灌模型。
- 线上默认运行在确定性模式，语义模型未配置。

## 目录结构

```
functions/
  index.ts            Deno.serve 入口
  handler.ts          路由、参数校验、限额
  llm.ts              可选语义模型配置（Deno）
  core/               零依赖核心：规则、配置、复核、汇总、渲染、语义、反馈统计
scripts/
  review.ts           本地 CLI
  review-pr.ts        PR/MR 评审与评论发布
  feedback.ts         读取 PR 反应或本地反馈，生成规则调优建议
  config.ts           .reviewlens.json 读取
  platform/           GitHub / GitLab 适配层（加载、增量、发布）
  llm.ts              可选语义模型配置（Node）
  bench.ts            评测
  build-demo.ts       预置 PR 数据
fixtures/             标注语料与预置 PR
tests/                核心、配置、语义、路由、diff 解析、PR 平台、反馈单元测试
src/                  前端控制台（实时评审 / 规则配置 / 预置 PR / 评测报告 / 架构与边界）
```
