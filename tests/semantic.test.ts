import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSemanticPrompt,
  runSemanticReview,
  SEMANTIC_LIMITS,
} from "../functions/core/semantic.ts";
import { reviewFiles } from "../functions/core/review.ts";
import type { InputFile } from "../functions/core/types.ts";

const files: InputFile[] = [
  {
    path: "src/a.ts",
    content: [
      "export async function load(id: string) {",
      "  const user = await findUser(id);",
      "  return user.profile.name;",
      "}",
    ].join("\n"),
  },
];

function completion(content: string, status = 200): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const baseConfig = {
  baseUrl: "https://llm.test/v1",
  apiKey: "test-key",
  model: "test-model",
  retries: 1,
};

test("语义复核解析纯 JSON 输出", async () => {
  const outcome = await runSemanticReview(files, {
    ...baseConfig,
    fetchImpl: async () =>
      completion(
        JSON.stringify({
          findings: [
            {
              file: "src/a.ts",
              line: 3,
              title: "空值解引用",
              message: "findUser 可能返回 null。",
            },
          ],
        }),
      ),
  });

  assert.equal(outcome.status, "used");
  assert.equal(outcome.findings.length, 1);
  assert.equal(outcome.findings[0]?.severity, "suggestion");
  assert.equal(outcome.findings[0]?.confidence, 0.6);
  assert.equal(outcome.findings[0]?.evidence.type, "model_reason");
  assert.equal(outcome.findings[0]?.line, 3);
});

test("语义复核解析带围栏的 JSON 输出", async () => {
  const outcome = await runSemanticReview(files, {
    ...baseConfig,
    fetchImpl: async () =>
      completion(
        '```json\n{"findings":[{"file":"src/a.ts","line":2,"title":"竞态","message":"并发写入。"}]}\n```',
      ),
  });
  assert.equal(outcome.status, "used");
  assert.equal(outcome.findings[0]?.title, "竞态");
});

test("模型输出不是 JSON 时标记失败", async () => {
  const outcome = await runSemanticReview(files, {
    ...baseConfig,
    fetchImpl: async () => completion("我看了一下，没有问题。"),
  });
  assert.equal(outcome.status, "failed");
  assert.equal(outcome.findings.length, 0);
  assert.match(outcome.note ?? "", /JSON/);
});

test("上游 500 会重试一次后失败", async () => {
  let calls = 0;
  const outcome = await runSemanticReview(files, {
    ...baseConfig,
    fetchImpl: async () => {
      calls += 1;
      return completion("{}", 500);
    },
  });
  assert.equal(calls, 2);
  assert.equal(outcome.status, "failed");
});

test("上游 429 后恢复时重试成功", async () => {
  let calls = 0;
  const outcome = await runSemanticReview(files, {
    ...baseConfig,
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return completion("{}", 429);
      return completion(
        JSON.stringify({
          findings: [
            { file: "src/a.ts", line: 2, title: "竞态", message: "并发写入。" },
          ],
        }),
      );
    },
  });
  assert.equal(calls, 2);
  assert.equal(outcome.status, "used");
  assert.equal(outcome.findings.length, 1);
});

test("请求异常时不影响规则结果", async () => {
  const outcome = await runSemanticReview(files, {
    ...baseConfig,
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  assert.equal(outcome.status, "failed");
  assert.match(outcome.note ?? "", /network down/);

  const result = await reviewFiles(files, {
    semanticReviewer: async () => outcome,
  });
  assert.equal(result.llm, "failed");
  assert.equal(result.summary.mode, "deterministic");
});

test("越界行号与未知文件被丢弃", async () => {
  const outcome = await runSemanticReview(files, {
    ...baseConfig,
    fetchImpl: async () =>
      completion(
        JSON.stringify({
          findings: [
            { file: "src/a.ts", line: 99, title: "越界", message: "x" },
            { file: "src/other.ts", line: 1, title: "未知文件", message: "x" },
            { file: "src/a.ts", line: 2, title: "缺消息" },
            { file: "src/a.ts", line: 3, title: "有效", message: "说明。" },
          ],
        }),
      ),
  });
  assert.equal(outcome.findings.length, 1);
  assert.equal(outcome.findings[0]?.title, "有效");
  assert.match(outcome.note ?? "", /丢弃 3 条/);
});

test("语义意见最多保留四条", async () => {
  const many = Array.from({ length: 8 }, (_, index) => ({
    file: "src/a.ts",
    line: (index % 4) + 1,
    title: `问题 ${index}`,
    message: `说明 ${index}`,
  }));
  const outcome = await runSemanticReview(files, {
    ...baseConfig,
    fetchImpl: async () => completion(JSON.stringify({ findings: many })),
  });
  assert.equal(outcome.findings.length, SEMANTIC_LIMITS.maxFindings);
});

test("与规则意见同定位同标题的语义意见被抑制", async () => {
  const dirty: InputFile = {
    path: "src/b.ts",
    content: [
      "export function run() {",
      "  console.log('x');",
      "}",
    ].join("\n"),
  };
  const result = await reviewFiles([dirty], {
    semanticReviewer: async () => ({
      status: "used",
      findings: [
        {
          id: "semantic@src/b.ts:2:dup",
          ruleId: "semantic/model-review",
          agent: "semantic",
          agents: ["semantic"],
          category: "语义",
          severity: "suggestion",
          confidence: 0.6,
          title: "提交了调试日志",
          message: "模型也认为这里不该打日志。",
          file: "src/b.ts",
          line: 2,
          endLine: 2,
          snippet: "console.log('x');",
          evidence: { type: "model_reason", detail: "模型推理" },
        },
      ],
    }),
  });

  assert.ok(
    result.findings.some((finding) => finding.ruleId === "style/console-log"),
  );
  assert.ok(
    !result.findings.some(
      (finding) => finding.ruleId === "semantic/model-review",
    ),
  );
  assert.ok(
    result.suppressed.some(
      (finding) => finding.ruleId === "semantic/model-review",
    ),
  );
});

test("提示词按预算截断超长文件", () => {
  const huge: InputFile = {
    path: "src/huge.ts",
    content: Array.from({ length: 2000 }, (_, index) =>
      `const value${index} = ${index};`.padEnd(60, " ")
    ).join("\n"),
  };
  const prompt = buildSemanticPrompt([huge], 4000);
  assert.ok(prompt.length <= 4000 + 2000);
  assert.match(prompt, /仅展示前/);
});
