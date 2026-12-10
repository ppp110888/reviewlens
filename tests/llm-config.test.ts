import assert from "node:assert/strict";
import test from "node:test";
import { parseLlmConfig } from "../functions/core/llm-config.ts";
import { handler } from "../functions/handler.ts";

const BASE = "http://127.0.0.1:8000";

function post(body: unknown): Request {
  return new Request(BASE + "/api/review", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const CODE = [
  "export async function load(id: string) {",
  "  const user = await findUser(id);",
  "  return user.profile.name;",
  "}",
].join("\n");

const VALID = {
  baseUrl: "https://llm.test/v1",
  apiKey: "test-key-1234",
  model: "test-model",
};

test("缺省与 null 不产生配置也不报错", () => {
  for (const raw of [undefined, null]) {
    const result = parseLlmConfig(raw);
    assert.equal(result.config, null);
    assert.deepEqual(result.errors, []);
  }
});

test("合法配置解析成语义复核配置", () => {
  const result = parseLlmConfig(VALID);
  assert.deepEqual(result.errors, []);
  assert.equal(result.config?.baseUrl, "https://llm.test/v1");
  assert.equal(result.config?.apiKey, "test-key-1234");
  assert.equal(result.config?.model, "test-model");
  assert.equal(result.config?.retries, 1);
});

test("缺省模型回落到默认模型", () => {
  const result = parseLlmConfig({ baseUrl: VALID.baseUrl, apiKey: VALID.apiKey });
  assert.equal(result.config?.model, "gpt-4o-mini");
});

test("非对象与数组被拒绝", () => {
  for (const raw of ["x", 1, [], true]) {
    const result = parseLlmConfig(raw);
    assert.equal(result.config, null);
    assert.ok(result.errors.length > 0);
  }
});

test("baseUrl 必须是 https 公网地址", () => {
  const cases: [unknown, RegExp][] = [
    ["", /不能为空/],
    ["not-a-url", /合法 URL/],
    ["http://llm.test/v1", /https/],
    ["https://user:pw@llm.test/v1", /用户名或密码/],
    ["https://llm.test/v1?x=1", /查询参数/],
    ["https://localhost:8080/v1", /内网/],
    ["https://127.0.0.1/v1", /内网/],
    ["https://10.1.2.3/v1", /内网/],
    ["https://192.168.0.9/v1", /内网/],
    ["https://172.20.0.1/v1", /内网/],
    ["https://169.254.169.254/v1", /内网/],
    ["https://[::1]/v1", /内网/],
    ["https://internal.example.internal/v1", /内网/],
  ];
  for (const [baseUrl, pattern] of cases) {
    const result = parseLlmConfig({ ...VALID, baseUrl });
    assert.equal(result.config, null, String(baseUrl));
    assert.ok(
      result.errors.some((error) => pattern.test(error)),
      `${String(baseUrl)} -> ${result.errors.join("；")}`,
    );
  }
});

test("超长 baseUrl 被拒绝", () => {
  const result = parseLlmConfig({
    ...VALID,
    baseUrl: `https://llm.test/${"a".repeat(220)}`,
  });
  assert.equal(result.config, null);
  assert.ok(result.errors.some((error) => /200/.test(error)));
});

test("apiKey 长度与字符校验，且错误信息不回显密钥", () => {
  const short = parseLlmConfig({ ...VALID, apiKey: "abc" });
  assert.equal(short.config, null);
  assert.ok(short.errors.some((error) => /8-400/.test(error)));

  const spaced = parseLlmConfig({ ...VALID, apiKey: "abc def ghi" });
  assert.equal(spaced.config, null);
  assert.ok(spaced.errors.some((error) => /空白或控制字符/.test(error)));

  const long = parseLlmConfig({ ...VALID, apiKey: "k".repeat(401) });
  assert.equal(long.config, null);

  for (const result of [short, spaced, long]) {
    assert.ok(!result.errors.join("|").includes("abc"));
    assert.ok(!result.errors.join("|").includes("kkkk"));
  }
});

test("模型名只允许安全字符", () => {
  const result = parseLlmConfig({ ...VALID, model: "gpt 4o\n" });
  assert.equal(result.config, null);
  assert.ok(result.errors.some((error) => /model/.test(error)));
});

test("review 收到非法 llm 时返回 400 invalid_llm_config", async () => {
  const response = await handler(
    post({
      files: [{ path: "src/a.ts", content: CODE }],
      llm: { baseUrl: "http://127.0.0.1:11434/v1", apiKey: "local-key-123" },
    }),
  );
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error, "invalid_llm_config");
  assert.match(body.message, /https/);
});

test("review 收到合法 llm 时走请求自带的模型配置", async () => {
  const originalFetch = globalThis.fetch;
  const seen: { value: { url: string; auth: string | null } | null } = {
    value: null,
  };
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    seen.value = {
      url: String(input),
      auth: new Headers(init?.headers).get("authorization"),
    };
    return new Response(
      JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              findings: [{
                file: "src/a.ts",
                line: 3,
                title: "空值解引用",
                message: "findUser 可能返回 null。",
              }],
            }),
          },
        }],
      }),
      { headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const response = await handler(
      post({ files: [{ path: "src/a.ts", content: CODE }], llm: VALID }),
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.llm, "used");
    assert.equal(body.summary.mode, "llm-assist");
    assert.ok(
      body.findings.some(
        (finding: { ruleId: string }) =>
          finding.ruleId === "semantic/model-review",
      ),
    );
    assert.equal(seen.value?.url, "https://llm.test/v1/chat/completions");
    assert.equal(seen.value?.auth, "Bearer test-key-1234");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("模型失败不影响规则结果", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("network down");
  }) as typeof fetch;

  try {
    const response = await handler(
      post({
        files: [{
          path: "src/a.ts",
          content: "export function run() {\n  console.log('x');\n}\n",
        }],
        llm: VALID,
      }),
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.llm, "failed");
    assert.equal(body.summary.mode, "deterministic");
    assert.ok(
      body.findings.some(
        (finding: { ruleId: string }) =>
          finding.ruleId === "style/console-log",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
