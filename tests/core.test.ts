import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewFiles } from "../functions/core/review.ts";
import { aggregate, verifyCandidates } from "../functions/core/aggregate.ts";
import { collectForAgent, RULES } from "../functions/core/rules.ts";
import { normalizeSemantic } from "../functions/core/semantic.ts";
import { findingComment } from "../functions/core/render.ts";
import type { Finding, InputFile } from "../functions/core/types.ts";

const checkout: InputFile = {
  path: "src/checkout.ts",
  content: [
    "export async function settle(orderId: string, db: Db) {",
    "  const items = await db.query('select * from items', [orderId]);",
    "  for (const item of items) {",
    "    await db.query('select * from products where id = ?', [item.id]);",
    "  }",
    "  if (orderId == null) {",
    "    return 0;",
    "  }",
    "  return items.length;",
    "}",
  ].join("\n"),
};

test("规则库覆盖三类 Agent 且语言齐全", () => {
  const agents = new Set(RULES.map((rule) => rule.agent));
  assert.deepEqual([...agents].sort(), ["logic", "perf", "style"]);
  const languages = new Set(RULES.flatMap((rule) => rule.languages));
  assert.ok(languages.has("python"));
  assert.ok(languages.has("typescript"));
});

test("性能 Agent 报出循环内查询", async () => {
  const result = await reviewFiles([checkout]);
  const finding = result.findings.find((item) => item.ruleId === "perf/n-plus-one");
  assert.ok(finding, "应命中 perf/n-plus-one");
  assert.equal(finding?.line, 4);
  assert.equal(finding?.severity, "blocking");
});

test("复核抑制 == null 这类惯用写法", async () => {
  const result = await reviewFiles([checkout]);
  const suppressed = result.suppressed.find(
    (item) => item.ruleId === "style/loose-equality",
  );
  assert.ok(suppressed, "宽松相等应进入抑制列表");
  assert.match(suppressed?.suppressionReason ?? "", /null/);
  assert.equal(
    result.findings.some((item) => item.ruleId === "style/loose-equality"),
    false,
  );
});

test("作者显式忽略的行不发布", async () => {
  const file: InputFile = {
    path: "src/debug.ts",
    content: [
      "export function trace() {",
      "  // reviewlens-ignore: 临时排查",
      '  console.log("trace");',
      "  return 1;",
      "}",
    ].join("\n"),
  };
  const result = await reviewFiles([file]);
  assert.equal(result.findings.length, 0);
  assert.equal(result.suppressed.length, 1);
  assert.match(result.suppressed[0].suppressionReason, /显式忽略/);
});

test("空 catch 被判为阻塞并定位到 catch 行", async () => {
  const file: InputFile = {
    path: "src/parse.ts",
    content: [
      "export function parse(text: string) {",
      "  try {",
      "    return JSON.parse(text);",
      "  } catch (error) {",
      "  }",
      "}",
    ].join("\n"),
  };
  const result = await reviewFiles([file]);
  const finding = result.findings.find((item) => item.ruleId === "logic/empty-catch");
  assert.equal(finding?.line, 4);
  assert.equal(finding?.severity, "blocking");
});

test("评论预算由闸门控制，超出部分折叠进摘要", () => {
  const findings: Finding[] = Array.from({ length: 12 }, (_, index) => ({
    id: `f-${index}`,
    ruleId: `style/rule-${index}`,
    agent: "style",
    agents: ["style"],
    category: "规范",
    severity: "suggestion",
    confidence: 0.7,
    title: `规则 ${index}`,
    message: "测试意见",
    file: "src/a.ts",
    line: index + 1,
    endLine: index + 1,
    snippet: "code",
    evidence: { type: "pattern", detail: "测试证据" },
  }));
  const result = aggregate(findings, { maxInline: 8, maxNits: 2 });
  assert.equal(result.findings.length, 8);
  assert.equal(result.suppressed.length, 4);
  assert.ok(
    result.suppressed.every((item) =>
      item.suppressionReason.includes("评论预算"),
    ),
  );
});

test("nit 级意见有独立上限", () => {
  const findings: Finding[] = Array.from({ length: 5 }, (_, index) => ({
    id: `nit-${index}`,
    ruleId: "style/todo-comment",
    agent: "style",
    agents: ["style"],
    category: "规范",
    severity: "nit",
    confidence: 0.56,
    title: "遗留 TODO/FIXME",
    message: "测试意见",
    file: "src/a.ts",
    line: index + 1,
    endLine: index + 1,
    snippet: "code",
    evidence: { type: "pattern", detail: "测试证据" },
  }));
  const result = aggregate(findings, { maxInline: 8, maxNits: 2 });
  assert.equal(result.findings.length, 2);
  assert.equal(result.suppressed.length, 3);
  assert.ok(
    result.suppressed.every((item) => item.suppressionReason.includes("nit")),
  );
});

test("同一位置同一规则的重复意见被合并", () => {
  const base: Finding = {
    id: "dup-1",
    ruleId: "logic/empty-catch",
    agent: "logic",
    agents: ["logic"],
    category: "逻辑",
    severity: "blocking",
    confidence: 0.9,
    title: "catch 块为空",
    message: "异常被吞掉",
    file: "src/a.ts",
    line: 3,
    endLine: 4,
    snippet: "catch {}",
    evidence: { type: "pattern", detail: "空块" },
  };
  const twin: Finding = {
    ...base,
    id: "dup-2",
    agent: "semantic",
    agents: ["semantic"],
    confidence: 0.6,
  };
  const result = aggregate([base, twin]);
  assert.equal(result.findings.length, 1);
  assert.equal(result.duplicates, 1);
  assert.deepEqual(result.findings[0].agents.sort(), ["logic", "semantic"]);
});

test("复核会丢弃越界定位与低置信度", () => {
  const candidates = collectForAgent("style", [checkout]);
  assert.ok(candidates.length > 0, "该文件应有规范类候选");

  const outOfRange = candidates.map((candidate) => ({
    ...candidate,
    finding: { ...candidate.finding, line: 999 },
  }));
  const rangeResult = verifyCandidates(outOfRange);
  assert.equal(rangeResult.kept.length, 0);
  assert.ok(
    rangeResult.suppressed.every((item) =>
      item.suppressionReason.includes("超出文件范围"),
    ),
  );

  const lowConfidence = candidates.map((candidate) => ({
    ...candidate,
    finding: { ...candidate.finding, confidence: 0.2 },
  }));
  const confidenceResult = verifyCandidates(lowConfidence);
  assert.equal(confidenceResult.kept.length, 0);
  assert.ok(
    confidenceResult.suppressed.every((item) =>
      item.suppressionReason.includes("置信度"),
    ),
  );
});

test("语义复核输出被约束：越界丢弃、强制建议级、上限 4 条", () => {
  const files: InputFile[] = [{ path: "src/a.ts", content: "const a = 1;\nconst b = 2;\n" }];
  const { findings, rejected } = normalizeSemantic(
    {
      findings: [
        { file: "src/a.ts", line: 1, title: "边界", message: "缺少空值判断" },
        { file: "src/a.ts", line: 99, title: "越界", message: "不应通过" },
        { file: "src/other.ts", line: 1, title: "未知文件", message: "不应通过" },
        { file: "src/a.ts", line: 2, title: "竞态", message: "并发写入未加锁" },
        { file: "src/a.ts", line: 2, title: "资源", message: "句柄未释放" },
        { file: "src/a.ts", line: 2, title: "多余", message: "超过上限" },
      ],
    },
    files,
  );
  assert.equal(findings.length, 4);
  assert.equal(rejected, 2);
  for (const finding of findings) {
    assert.equal(finding.severity, "suggestion");
    assert.equal(finding.evidence.type, "model_reason");
  }
});

test("未配置语义复核时保持确定性模式", async () => {
  const result = await reviewFiles([checkout]);
  assert.equal(result.llm, "not_configured");
  assert.equal(result.summary.mode, "deterministic");
  assert.ok(result.trace.some((entry) => entry.agent === "aggregator"));
});

test("语义复核失败不影响规则结果", async () => {
  const result = await reviewFiles([checkout], {
    semanticReviewer: async () => {
      throw new Error("upstream timeout");
    },
  });
  assert.equal(result.llm, "failed");
  assert.equal(result.summary.mode, "deterministic");
  assert.ok(result.findings.length > 0);
  const semanticTrace = result.trace.find((entry) => entry.agent === "semantic");
  assert.equal(semanticTrace?.status, "error");
});

test("不支持的文件类型被跳过并记录轨迹", async () => {
  const result = await reviewFiles([
    { path: "README.md", content: "# 文档" },
    checkout,
  ]);
  assert.equal(result.summary.files, 1);
  const ingest = result.trace.find((entry) => entry.agent === "ingest");
  assert.equal(ingest?.status, "skipped");
  assert.match(ingest?.note ?? "", /README\.md/);
});

test("行级评论带幂等标记", async () => {
  const result = await reviewFiles([checkout]);
  const finding = result.findings[0];
  const body = findingComment(finding);
  assert.match(body, /<!-- reviewlens:/);
  assert.match(body, /规则：/);
});

test("正则字面量与字符串里的 == / var / eval 不应误报", async () => {
  const file: InputFile = {
    path: "src/matcher.ts",
    content: [
      "export function check(line: string) {",
      '  const pattern = /(^|[^=!<>])([=!]=)(?!=)/;',
      '  const keyword = "var token = eval(input)";',
      "  if (/typeof\s+[^=!<>]*$/.test(line)) {",
      "    return pattern.test(line) && keyword.length > 0;",
      "  }",
      "  return false;",
      "}",
    ].join("\n"),
  };
  const result = await reviewFiles([file]);
  const ruleIds = new Set(result.findings.map((finding) => finding.ruleId));
  assert.ok(!ruleIds.has("style/loose-equality"));
  assert.ok(!ruleIds.has("style/var-declaration"));
  assert.ok(!ruleIds.has("logic/unsafe-eval"));
  assert.ok(!ruleIds.has("logic/assignment-in-condition"));
});

test("条件里真实赋值仍然会被报出", async () => {
  const file: InputFile = {
    path: "src/auth.ts",
    content: [
      "export function login(user: User) {",
      '  if (user.role = "admin") {',
      "    return true;",
      "  }",
      "  return false;",
      "}",
    ].join("\n"),
  };
  const result = await reviewFiles([file]);
  const finding = result.findings.find(
    (item) => item.ruleId === "logic/assignment-in-condition",
  );
  assert.ok(finding, "应命中 logic/assignment-in-condition");
  assert.equal(finding?.line, 2);
});

test("块注释里的代码样例不应误报", async () => {
  const file: InputFile = {
    path: "src/doc.ts",
    content: [
      "export function doc() {",
      "  /**",
      "   * 反例：if (user.role = \"admin\") { eval(input); }",
      "   * 另见 var token == other;",
      "   */",
      "  return true;",
      "}",
    ].join("\n"),
  };
  const result = await reviewFiles([file]);
  const ruleIds = new Set(result.findings.map((finding) => finding.ruleId));
  assert.ok(!ruleIds.has("style/loose-equality"));
  assert.ok(!ruleIds.has("style/var-declaration"));
  assert.ok(!ruleIds.has("logic/unsafe-eval"));
  assert.ok(!ruleIds.has("logic/assignment-in-condition"));
});

test("循环体里的正则字面量不应误报性能规则", async () => {
  const file: InputFile = {
    path: "src/scan.ts",
    content: [
      "export function scan(lines: string[]) {",
      "  for (const line of lines) {",
      "    if (/new\s+RegExp\s*\(/.test(line)) continue;",
      "    if (/\.concat\s*\(/.test(line)) continue;",
      "  }",
      "}",
    ].join("\n"),
  };
  const result = await reviewFiles([file]);
  const ruleIds = new Set(result.findings.map((finding) => finding.ruleId));
  assert.ok(!ruleIds.has("perf/regex-in-loop"));
  assert.ok(!ruleIds.has("perf/string-concat-in-loop"));
});
