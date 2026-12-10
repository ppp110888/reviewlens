import assert from "node:assert/strict";
import { test } from "node:test";
import { parseConfig } from "../functions/core/config.ts";
import { reviewFiles } from "../functions/core/review.ts";
import { handler } from "../functions/handler.ts";
import type { InputFile } from "../functions/core/types.ts";

const dirty: InputFile = {
  path: "src/app.ts",
  content: [
    "export function run(input: string) {",
    "  var total = 0;",
    "  console.log(input);",
    "  return total;",
    "}",
  ].join("\n"),
};

function config(raw: unknown) {
  const parsed = parseConfig(raw);
  assert.deepEqual(parsed.errors, []);
  return parsed.config;
}

test("默认配置不改变既有结果", async () => {
  const baseline = await reviewFiles([dirty]);
  const withConfig = await reviewFiles([dirty], { config: config({}) });
  assert.deepEqual(
    withConfig.findings.map((finding) => finding.ruleId),
    baseline.findings.map((finding) => finding.ruleId),
  );
});

test("disabledRules 关闭指定规则", async () => {
  const result = await reviewFiles([dirty], {
    config: config({ disabledRules: ["style/console-log"] }),
  });
  assert.ok(
    !result.findings.some((finding) => finding.ruleId === "style/console-log"),
  );
  assert.ok(
    result.findings.some((finding) => finding.ruleId === "style/var-declaration"),
  );
});

test("severityOverrides 改写严重度", async () => {
  const result = await reviewFiles([dirty], {
    config: config({ severityOverrides: { "style/console-log": "blocking" } }),
  });
  const finding = result.findings.find(
    (item) => item.ruleId === "style/console-log",
  );
  assert.equal(finding?.severity, "blocking");
});

test("minConfidence 与 confidenceOverrides 决定是否发布", async () => {
  const result = await reviewFiles([dirty], {
    config: config({
      confidenceOverrides: { "style/console-log": 0.2 },
      minConfidence: 0.5,
    }),
  });
  assert.ok(
    !result.findings.some((finding) => finding.ruleId === "style/console-log"),
  );
  assert.ok(
    result.suppressed.some(
      (finding) =>
        finding.ruleId === "style/console-log" &&
        finding.suppressionReason.includes("置信度"),
    ),
  );
});

test("自定义规则命中并在忽略注释下被抑制", async () => {
  const file: InputFile = {
    path: "src/pay.ts",
    content: [
      "export function pay() {",
      "  const el = $('#pay');",
      "  // reviewlens-ignore",
      "  const other = $('.other');",
      "  return el;",
      "}",
    ].join("\n"),
  };
  const result = await reviewFiles([file], {
    config: config({
      customRules: [
        {
          id: "no-jquery",
          agent: "style",
          title: "禁用 jQuery",
          message: "团队规范禁止引入 jQuery 选择器。",
          pattern: "\\$\\(",
          severity: "nit",
          confidence: 0.8,
        },
      ],
    }),
  });

  const hits = result.findings.filter(
    (finding) => finding.ruleId === "custom/no-jquery",
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.line, 2);
  assert.equal(hits[0]?.severity, "nit");
  assert.ok(
    result.suppressed.some(
      (finding) =>
        finding.ruleId === "custom/no-jquery" && finding.line === 4,
    ),
  );
});

test("自定义规则默认跳过测试文件时需要显式开启", async () => {
  const file: InputFile = {
    path: "tests/pay.test.ts",
    content: ["test('x', () => {", "  const el = $('#pay');", "});"].join("\n"),
  };
  const skip = await reviewFiles([file], {
    config: config({
      customRules: [
        {
          id: "no-jquery",
          agent: "style",
          title: "禁用 jQuery",
          message: "禁止 jQuery。",
          pattern: "\\$\\(",
          severity: "nit",
          skipTests: true,
        },
      ],
    }),
  });
  assert.equal(
    skip.findings.filter((finding) => finding.ruleId === "custom/no-jquery")
      .length,
    0,
  );

  const keep = await reviewFiles([file], {
    config: config({
      customRules: [
        {
          id: "no-jquery",
          agent: "style",
          title: "禁用 jQuery",
          message: "禁止 jQuery。",
          pattern: "\\$\\(",
          severity: "nit",
        },
      ],
    }),
  });
  assert.equal(
    keep.findings.filter((finding) => finding.ruleId === "custom/no-jquery")
      .length,
    1,
  );
});

test("ignorePaths 跳过文件并写入轨迹", async () => {
  const result = await reviewFiles(
    [dirty, { path: "src/generated/api.ts", content: "var a = 1;\n" }],
    { config: config({ ignorePaths: ["src/generated/**"] }) },
  );
  assert.equal(result.summary.files, 1);
  const ingest = result.trace.find((entry) => entry.agent === "ingest");
  assert.match(ingest?.note ?? "", /src\/generated\/api\.ts/);
});

test("ignoreTokens 扩展忽略标记", async () => {
  const file: InputFile = {
    path: "src/app.ts",
    content: [
      "export function run() {",
      "  // team-ok",
      "  console.log('debug');",
      "}",
    ].join("\n"),
  };
  const result = await reviewFiles([file], {
    config: config({ ignoreTokens: ["team-ok"] }),
  });
  assert.ok(
    !result.findings.some((finding) => finding.ruleId === "style/console-log"),
  );
});

test("配置里的评论预算生效", async () => {
  const result = await reviewFiles([dirty], {
    config: config({ maxInline: 1, maxNits: 0 }),
  });
  assert.equal(result.findings.length, 1);
  assert.ok(result.suppressed.length > 0);
});

test("非法配置被拒绝", () => {
  const parsed = parseConfig({
    customRules: [
      {
        id: "bad",
        agent: "style",
        title: "t",
        message: "m",
        pattern: "(a+)+",
        severity: "nit",
      },
    ],
    maxInline: 999,
    severityOverrides: { "style/console-log": "fatal" },
  });
  assert.ok(parsed.errors.some((error) => error.includes("嵌套量词")));
  assert.ok(parsed.errors.some((error) => error.includes("maxInline")));
  assert.ok(parsed.errors.some((error) => error.includes("severityOverrides")));
});

test("接口拒绝非法配置并暴露规则目录", async () => {
  const invalid = await handler(
    new Request("https://example.test/functions/v1/app/api/review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ files: [dirty], config: { maxInline: 999 } }),
    }),
  );
  assert.equal(invalid.status, 400);
  const body = (await invalid.json()) as { error: string };
  assert.equal(body.error, "invalid_config");

  const rules = await handler(
    new Request("https://example.test/functions/v1/app/api/rules"),
  );
  assert.equal(rules.status, 200);
  const catalog = (await rules.json()) as { rules: { id: string }[] };
  assert.ok(catalog.rules.length >= 22);
  assert.ok(catalog.rules.some((rule) => rule.id === "style/console-log"));
});

test("接口接受合法配置并应用自定义规则", async () => {
  const response = await handler(
    new Request("https://example.test/functions/v1/app/api/review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        files: [
          { path: "src/pay.ts", content: "export const el = $('#pay');\n" },
        ],
        config: {
          customRules: [
            {
              id: "no-jquery",
              agent: "style",
              title: "禁用 jQuery",
              message: "禁止 jQuery。",
              pattern: "\\$\\(",
              severity: "nit",
            },
          ],
        },
      }),
    }),
  );
  assert.equal(response.status, 200);
  const result = (await response.json()) as {
    findings: { ruleId: string }[];
  };
  assert.ok(result.findings.some((finding) => finding.ruleId === "custom/no-jquery"));
});
