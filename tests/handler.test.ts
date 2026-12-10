import assert from "node:assert/strict";
import test from "node:test";
import { handler } from "../functions/handler.ts";

const BASE = "http://127.0.0.1:8000";

function post(body: unknown, path = "/api/review"): Request {
  return new Request(BASE + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const N_PLUS_ONE = [
  "export async function loadOrders(ids: string[]) {",
  "  const rows = [];",
  "  for (const id of ids) {",
  '    rows.push(await db.query("select * from orders where id = ?", [id]));',
  "  }",
  "  return rows;",
  "}",
].join("\n");

test("health 在三种运行时路径前缀下都能命中", async () => {
  for (const path of [
    "/api/health",
    "/functions/v1/app/api/health",
    "/app-d0123456789abcdef0123456789abcdef/api/health",
  ]) {
    const response = await handler(new Request(BASE + path));
    assert.equal(response.status, 200, path);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.mode, "deterministic");
    assert.equal(body.limits.maxFiles, 4);
  }
});

test("review 只接受 POST", async () => {
  const response = await handler(new Request(BASE + "/api/review"));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "POST");
});

test("未知路径返回 404", async () => {
  const response = await handler(new Request(BASE + "/api/unknown"));
  assert.equal(response.status, 404);
  const body = await response.json();
  assert.equal(body.error, "not_found");
});

test("非法 JSON 返回 400", async () => {
  const response = await handler(post("{not json"));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "invalid_json");
});

test("超过文件数上限返回 413", async () => {
  const files = Array.from({ length: 5 }, (_, index) => ({
    path: `src/a${index}.ts`,
    content: "const a = 1;",
  }));
  const response = await handler(post({ files }));
  assert.equal(response.status, 413);
  assert.equal((await response.json()).error, "too_many_files");
});

test("超过字符上限返回 413", async () => {
  const response = await handler(
    post({ files: [{ path: "src/big.ts", content: "a".repeat(80_001) }] }),
  );
  assert.equal(response.status, 413);
  assert.equal((await response.json()).error, "payload_too_large");
});

test("没有受支持语言返回 422", async () => {
  const response = await handler(
    post({ files: [{ path: "README.md", content: "# hi" }] }),
  );
  assert.equal(response.status, 422);
  assert.equal((await response.json()).error, "no_supported_files");
});

test("空 files 与缺少 path/language 的片段返回 400", async () => {
  const empty = await handler(post({ files: [] }));
  assert.equal(empty.status, 400);
  const snippet = await handler(post({ code: "print(1)" }));
  assert.equal(snippet.status, 400);
  assert.equal((await snippet.json()).error, "bad_request");
});

test("正常请求返回完整评审结果", async () => {
  const response = await handler(
    post({ files: [{ path: "src/orders.ts", content: N_PLUS_ONE }] }),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.llm, "not_configured");
  assert.equal(body.summary.mode, "deterministic");
  assert.ok(
    body.findings.some((finding: { ruleId: string }) =>
      finding.ruleId === "perf/n-plus-one"
    ),
  );
  assert.ok(body.trace.length >= 5);
});

test("单片段请求按 language 推断路径", async () => {
  const response = await handler(
    post({ code: "def run():\n    return 1\n", language: "python" }),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.summary.files, 1);
  assert.equal(body.findings.length, 0);
});
