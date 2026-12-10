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
git clone https://github.com/ppp110888/reviewlens.git
cd reviewlens
npm install
npm start            # 构建前端并启动本地服务（Node 22.13+ / 24+，不需要 Deno）
```

`npm start` 会在 `http://127.0.0.1:4173` 提供完整控制台与同一套 API（`/api/health`、`/api/rules`、`/api/review`），
可用 `PORT=8080 npm start` 换端口。改代码时用 `npm run dev`（Vite 开发服务器，API 需另起 `npm run dev:function`）。

```bash
npm run test:core      # 82 个单元测试（核心 / 配置 / 模型配置 / 语义 / PR 平台 / 反馈）
npm run typecheck      # 前端 + Node 侧类型检查
npm run data           # 重新生成 demo.json 与 benchmark.json
npm run build          # 数据 + 类型检查 + 生产构建
```

本地联调需要同时起边缘函数和前端：

```bash
npm run dev:function   # deno run --allow-net --allow-env dev/function-local.ts (127.0.0.1:8000)
npm run dev            # Vite 开发服务器，/functions/v1/app 代理到 8000
```

## 接入方式

| 形态 | 用法 |
| --- | --- |
| 在线站点 | 打开即用，公开访问；规则配置与模型 Key 存在浏览器本地 |
| 本地一键运行 | `npm install && npm start`，控制台与 API 都在 `http://127.0.0.1:4173` |
| 边缘函数 | `POST /functions/v1/app/api/review`（可带 `config` 与 `llm`），限制 4 个文件 / 8 万字符 / 4000 行；`GET /api/health` 返回运行模式与限额；`GET /api/rules` 返回规则目录 |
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

不配模型时完全走确定性规则：22 条规则、规则配置、PR 评论与反馈统计都不受影响，
只是不会产出 `model_reason` 这类需要模型推理的意见，摘要里的模式保持 `deterministic`。

有两种接入方式：

1. **每个使用者自带 Key（推荐）**：在前端「规则配置」页的「语义模型（自带 API Key）」里填 Base URL、API Key 和可选模型名。
   密钥只存在这台浏览器的 localStorage，随评审请求发给边缘函数，只用于这一次转发，不写日志、不回显。
   同一份配置也可以直接写进 `POST /api/review` 的 `llm` 字段：

   ```json
   { "files": [{ "path": "src/a.ts", "content": "..." }],
     "llm": { "baseUrl": "https://api.openai.com/v1", "apiKey": "sk-...", "model": "gpt-4o-mini" } }
   ```

2. **服务端统一配置**：给边缘函数或 CLI 进程设置 `LLM_BASE_URL`、`LLM_API_KEY`（可选 `LLM_MODEL`）。
   请求自带的 `llm` 优先于环境变量。线上站点没有配置服务端密钥，所有人默认都是确定性模式。

`llm` 会被严格校验，不合法直接返回 `400 invalid_llm_config`（而不是静默降级）：
只接受 https 公网地址，本机与内网地址（`localhost`、`127.0.0.0/8`、`10/8`、`172.16/12`、`192.168/16`、`169.254/16`、`::1`、`fc00::/7`、`fe80::/10`）会被拒绝，
避免把边缘函数当成内网探测代理；密钥长度需在 8–400 之间且不含空白或控制字符；错误信息不回显密钥。

模型意见强制为建议级、置信度固定 0.6、证据类型 `model_reason`、最多 4 条；越界行号与未知文件直接丢弃；
模型失败只会在轨迹里记一条错误，不影响规则结果。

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
  core/               零依赖核心：规则、配置、模型配置、复核、汇总、渲染、语义、反馈统计
scripts/
  review.ts           本地 CLI
  review-pr.ts        PR/MR 评审与评论发布
  feedback.ts         读取 PR 反应或本地反馈，生成规则调优建议
  config.ts           .reviewlens.json 读取
  platform/           GitHub / GitLab 适配层（加载、增量、发布）
  llm.ts              可选语义模型配置（Node）
  serve.ts            本地一键运行：静态前端 + 同一套 API（不需要 Deno）
  bench.ts            评测
  build-demo.ts       预置 PR 数据
fixtures/             标注语料与预置 PR
tests/                核心、配置、语义、路由、diff 解析、PR 平台、反馈单元测试
src/                  前端控制台（实时评审 / 规则配置 / 预置 PR / 评测报告 / 架构与边界）
```
