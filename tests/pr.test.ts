import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { after, before, test } from "node:test";
import { runPullReview } from "../scripts/review-pr.ts";

interface Recorded {
  method: string;
  path: string;
  body: unknown;
}

const TS_FILE = [
  "export async function settle(orderId: string, db: Db) {",
  "  const items = await db.query('select * from items', [orderId]);",
  "  for (const item of items) {",
  "    await db.query('select * from products where id = ?', [item.id]);",
  "  }",
  "  console.log('done');",
  "  return items;",
  "}",
].join("\n");

const OTHER_FILE = [
  "export function helper() {",
  "  var value = 1;",
  "  return value;",
  "}",
].join("\n");

const PATCH_MAIN = [
  "@@ -1,3 +1,8 @@",
  " export async function settle(orderId: string, db: Db) {",
  "   const items = await db.query('select * from items', [orderId]);",
  "+  for (const item of items) {",
  "+    await db.query('select * from products where id = ?', [item.id]);",
  "+  }",
  "+  console.log('done');",
  "+  return items;",
  " }",
].join("\n");

const PATCH_OTHER = [
  "@@ -1,2 +1,4 @@",
  " export function helper() {",
  "+  var value = 1;",
  "+  return value;",
  " }",
].join("\n");

const HEAD = "a".repeat(40);
const PREV = "b".repeat(40);

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    request.on("data", (chunk) => {
      data += chunk;
    });
    request.on("end", () => resolve(data));
  });
}

function send(response: ServerResponse, status: number, body: unknown, raw = false) {
  response.statusCode = status;
  if (raw) {
    response.setHeader("content-type", "text/plain");
    response.end(String(body));
    return;
  }
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(body));
}

interface MockState {
  recorded: Recorded[];
  existingComments: { body?: string }[];
  existingReviews: { id: number; body?: string }[];
  existingNotes: { id: number; body?: string }[];
  repoConfig: string | null;
  changedFiles: string[];
}

function startMock(): Promise<{ server: Server; base: string; state: MockState }> {
  const state: MockState = {
    recorded: [],
    existingComments: [],
    existingReviews: [],
    existingNotes: [],
    repoConfig: null,
    changedFiles: [],
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    const raw = request.method === "POST" || request.method === "PUT"
      ? await readBody(request)
      : "";
    let parsed: unknown = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = raw;
      }
    }
    state.recorded.push({ method: request.method ?? "GET", path, body: parsed });

    // GitHub
    if (path === "/repos/acme/shop/pulls/7") {
      return send(response, 200, { head: { sha: HEAD } });
    }
    if (path === "/repos/acme/shop/pulls/7/files") {
      return send(response, 200, [
        { filename: "src/checkout.ts", status: "modified", patch: PATCH_MAIN },
        { filename: "src/helper.ts", status: "modified", patch: PATCH_OTHER },
      ]);
    }
    if (path === "/repos/acme/shop/pulls/7/comments") {
      return send(response, 200, state.existingComments);
    }
    if (path === "/repos/acme/shop/pulls/7/reviews") {
      if (request.method === "POST") return send(response, 200, { id: 99 });
      return send(response, 200, state.existingReviews);
    }
    if (path.startsWith("/repos/acme/shop/pulls/7/reviews/")) {
      return send(response, 200, { id: 1 });
    }
    if (path.startsWith("/repos/acme/shop/compare/")) {
      return send(response, 200, {
        files: state.changedFiles.map((filename) => ({ filename })),
      });
    }
    if (path.startsWith("/repos/acme/shop/contents/")) {
      const file = decodeURIComponent(path.replace("/repos/acme/shop/contents/", ""));
      if (file === "src/checkout.ts") return send(response, 200, TS_FILE, true);
      if (file === "src/helper.ts") return send(response, 200, OTHER_FILE, true);
      if (file === ".reviewlens.json") {
        if (state.repoConfig === null) return send(response, 404, { message: "not found" });
        return send(response, 200, state.repoConfig, true);
      }
      return send(response, 404, { message: "not found" });
    }

    // GitLab
    if (path === "/api/v4/projects/acme%2Fshop/merge_requests/7") {
      return send(response, 200, {
        diff_refs: { base_sha: "c".repeat(40), start_sha: "d".repeat(40), head_sha: HEAD },
      });
    }
    if (path === "/api/v4/projects/acme%2Fshop/merge_requests/7/changes") {
      return send(response, 200, {
        changes: [
          {
            old_path: "src/checkout.ts",
            new_path: "src/checkout.ts",
            new_file: false,
            deleted_file: false,
            renamed_file: false,
            diff: PATCH_MAIN,
          },
        ],
      });
    }
    if (path === "/api/v4/projects/acme%2Fshop/merge_requests/7/notes") {
      if (request.method === "POST") return send(response, 200, { id: 55 });
      return send(response, 200, state.existingNotes);
    }
    if (path.startsWith("/api/v4/projects/acme%2Fshop/merge_requests/7/notes/")) {
      return send(response, 200, { id: 55 });
    }
    if (path === "/api/v4/projects/acme%2Fshop/merge_requests/7/discussions") {
      return send(response, 200, { id: "discussion-1" });
    }
    if (path === "/api/v4/projects/acme%2Fshop/repository/compare") {
      return send(response, 200, {
        diffs: state.changedFiles.map((new_path) => ({ new_path })),
      });
    }
    if (path.startsWith("/api/v4/projects/acme%2Fshop/repository/files/")) {
      const file = decodeURIComponent(
        path.replace("/api/v4/projects/acme%2Fshop/repository/files/", "").replace(/\/raw$/, ""),
      );
      if (file === "src/checkout.ts") return send(response, 200, TS_FILE, true);
      if (file === ".reviewlens.json") {
        if (state.repoConfig === null) return send(response, 404, { message: "not found" });
        return send(response, 200, state.repoConfig, true);
      }
      return send(response, 404, { message: "not found" });
    }

    return send(response, 404, { message: `unhandled ${path}` });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({ server, base: `http://127.0.0.1:${port}`, state });
    });
  });
}

let mock: { server: Server; base: string; state: MockState };

before(async () => {
  mock = await startMock();
});

after(() => {
  mock.server.close();
});

function reset(): void {
  mock.state.recorded = [];
  mock.state.existingComments = [];
  mock.state.existingReviews = [];
  mock.state.existingNotes = [];
  mock.state.repoConfig = null;
  mock.state.changedFiles = [];
}

const githubOptions = {
  platform: "github" as const,
  repo: "acme/shop",
  number: 7,
  token: "test-token",
  noSemantic: true,
};

test("GitHub 首次评审会创建带行级评论的 review", async () => {
  reset();
  const { result, payload, published } = await runPullReview({
    ...githubOptions,
    apiBase: mock.base,
  });

  assert.ok(result.findings.length > 0);
  assert.equal(published?.summary, "created");
  assert.equal(published?.inline, payload.comments.length);
  assert.ok(payload.comments.length > 0);
  for (const comment of payload.comments) {
    assert.match(comment.body, /<!-- reviewlens:/);
  }

  const created = mock.state.recorded.find(
    (entry) => entry.method === "POST" && entry.path === "/repos/acme/shop/pulls/7/reviews",
  );
  assert.ok(created, "应调用创建 review 接口");
  const body = created?.body as { event: string; comments: unknown[]; body: string };
  assert.equal(body.event, "COMMENT");
  assert.equal(body.comments.length, payload.comments.length);
  assert.match(body.body, /<!-- reviewlens:summary -->/);
  assert.match(body.body, new RegExp(`reviewlens:head:${HEAD}`));
});

test("已存在的评论不会重复发布，摘要改为更新", async () => {
  reset();
  const first = await runPullReview({ ...githubOptions, apiBase: mock.base });
  const markers = first.payload.comments.map(
    (comment) => comment.body.match(/<!-- reviewlens:[^>]+ -->/)?.[0] ?? "",
  );
  assert.ok(markers.length > 0);

  reset();
  mock.state.existingComments = markers.map((body) => ({ body }));
  mock.state.existingReviews = [
    { id: 42, body: `<!-- reviewlens:summary -->\n旧摘要\n<!-- reviewlens:head:${PREV} -->` },
  ];

  const { payload, published } = await runPullReview({
    ...githubOptions,
    apiBase: mock.base,
  });

  assert.equal(payload.comments.length, 0);
  assert.equal(payload.action, "update_summary");
  assert.equal(published?.summary, "updated");
  assert.ok(payload.skippedExisting.length > 0);
  const updated = mock.state.recorded.find(
    (entry) => entry.method === "PUT" && entry.path === "/repos/acme/shop/pulls/7/reviews/42",
  );
  assert.ok(updated, "应更新已有摘要 review");
});

test("仓库里的 .reviewlens.json 会生效", async () => {
  reset();
  mock.state.repoConfig = JSON.stringify({
    disabledRules: ["style/console-log", "style/var-declaration"],
  });

  const { result } = await runPullReview({
    ...githubOptions,
    apiBase: mock.base,
  });

  assert.ok(
    !result.findings.some((finding) => finding.ruleId === "style/console-log"),
  );
  assert.ok(
    !result.findings.some((finding) => finding.ruleId === "style/var-declaration"),
  );
});

test("增量评审只覆盖上次评审之后的变更文件", async () => {
  reset();
  mock.state.existingReviews = [
    { id: 42, body: `<!-- reviewlens:summary -->\n<!-- reviewlens:head:${PREV} -->` },
  ];
  mock.state.changedFiles = ["src/helper.ts"];

  const { result, payload } = await runPullReview({
    ...githubOptions,
    apiBase: mock.base,
    incremental: true,
  });

  assert.equal(payload.since, PREV);
  assert.equal(result.summary.files, 1);
  assert.ok(
    result.findings.every((finding) => finding.file === "src/helper.ts"),
  );
  assert.ok(payload.notes.some((note) => note.includes("增量评审")));
});

test("GitLab 会发布带 position 的讨论并新建摘要", async () => {
  reset();
  const { payload, published } = await runPullReview({
    platform: "gitlab",
    repo: "acme/shop",
    number: 7,
    token: "test-token",
    apiBase: `${mock.base}/api/v4`,
    noSemantic: true,
  });

  assert.equal(published?.summary, "created");
  assert.ok(payload.comments.length > 0);

  const discussions = mock.state.recorded.filter(
    (entry) => entry.method === "POST" && entry.path.endsWith("/discussions"),
  );
  assert.equal(discussions.length, payload.comments.length);
  const first = discussions[0]?.body as {
    position: { new_path: string; new_line: number; head_sha: string };
  };
  assert.equal(first.position.head_sha, HEAD);
  assert.ok(first.position.new_line > 0);

  const note = mock.state.recorded.find(
    (entry) => entry.method === "POST" && entry.path.endsWith("/notes"),
  );
  assert.ok(note, "应创建摘要 note");
});

test("GitLab 已有摘要时改为更新", async () => {
  reset();
  mock.state.existingNotes = [
    { id: 55, body: `<!-- reviewlens:summary -->\n旧摘要` },
  ];

  const { published } = await runPullReview({
    platform: "gitlab",
    repo: "acme/shop",
    number: 7,
    token: "test-token",
    apiBase: `${mock.base}/api/v4`,
    noSemantic: true,
  });

  assert.equal(published?.summary, "updated");
  const updated = mock.state.recorded.find(
    (entry) => entry.method === "PUT" && entry.path.endsWith("/notes/55"),
  );
  assert.ok(updated, "应更新已有摘要 note");
});

test("dry-run 不发起写请求", async () => {
  reset();
  const { published, payload } = await runPullReview({
    ...githubOptions,
    apiBase: mock.base,
    dryRun: true,
  });

  assert.equal(published, null);
  assert.equal(payload.dryRun, true);
  assert.equal(
    mock.state.recorded.filter((entry) => entry.method !== "GET").length,
    0,
  );
});
