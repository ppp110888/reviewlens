import { pathToFileURL } from "node:url";
import { DEFAULT_CONFIG, type ReviewConfig } from "../functions/core/config.ts";
import { reviewFiles } from "../functions/core/review.ts";
import { commentMarker, findingComment } from "../functions/core/render.ts";
import type { Finding, InputFile, ReviewResult } from "../functions/core/types.ts";
import { DEMO_CHANGED_LINES, DEMO_FILES, DEMO_PR } from "../fixtures/demo.ts";
import { loadLocalConfig, parseConfigText } from "./config.ts";
import { createSemanticReviewer } from "./llm.ts";
import { buildSummaryBody } from "./platform/body.ts";
import { githubPlatform } from "./platform/github.ts";
import { gitlabPlatform } from "./platform/gitlab.ts";
import type {
  Platform,
  PublishOutcome,
  PullContext,
  PullRequestRef,
} from "./platform/types.ts";

const DEFAULT_API: Record<"github" | "gitlab", string> = {
  github: "https://api.github.com",
  gitlab: "https://gitlab.com/api/v4",
};

export interface ReviewPrOptions {
  platform: "github" | "gitlab";
  repo: string;
  number: number;
  token: string;
  apiBase?: string;
  fixture?: boolean;
  dryRun?: boolean;
  noSemantic?: boolean;
  failOnBlocking?: boolean;
  maxInline?: number;
  maxNits?: number;
  configPath?: string;
  since?: string;
  incremental?: boolean;
}

export interface ReviewPrPayload {
  platform: "github" | "gitlab";
  repo: string;
  number: number;
  dryRun: boolean;
  headSha: string;
  since: string | null;
  notes: string[];
  body: string;
  comments: { path: string; line: number; body: string }[];
  skippedExisting: string[];
  action: "publish" | "update_summary";
}

export interface ReviewPrResult {
  result: ReviewResult;
  payload: ReviewPrPayload;
  published: PublishOutcome | null;
}

function parseArgs(argv: string[]): ReviewPrOptions {
  const options: ReviewPrOptions = {
    platform: "github",
    repo: "",
    number: 0,
    token: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--platform") {
      const value = argv[++i];
      if (value !== "github" && value !== "gitlab") {
        throw new Error("--platform 只支持 github 或 gitlab");
      }
      options.platform = value;
    } else if (arg === "--repo" || arg === "--project") options.repo = argv[++i] ?? "";
    else if (arg === "--pr" || arg === "--mr") options.number = Number(argv[++i]);
    else if (arg === "--token") options.token = argv[++i] ?? "";
    else if (arg === "--api-base") options.apiBase = argv[++i] ?? "";
    else if (arg === "--config") options.configPath = argv[++i] ?? "";
    else if (arg === "--since") options.since = argv[++i] ?? "";
    else if (arg === "--incremental") options.incremental = true;
    else if (arg === "--no-incremental") options.incremental = false;
    else if (arg === "--fixture") options.fixture = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--no-semantic") options.noSemantic = true;
    else if (arg === "--fail-on-blocking") options.failOnBlocking = true;
    else if (arg === "--max-inline") options.maxInline = Number(argv[++i]);
    else if (arg === "--max-nits") options.maxNits = Number(argv[++i]);
    else throw new Error(`未知参数 ${arg}`);
  }

  if (options.fixture) {
    options.repo = options.repo || DEMO_PR.repo;
    options.number = options.number || DEMO_PR.number;
    options.dryRun = true;
    return options;
  }

  if (!options.repo || !options.number) {
    throw new Error(
      "需要 --repo owner/name（或 GitLab 项目路径）和 --pr/--mr 编号，或使用 --fixture 本地演练",
    );
  }
  if (!options.token) {
    options.token = options.platform === "github"
      ? process.env.GITHUB_TOKEN ?? ""
      : process.env.GITLAB_TOKEN ?? "";
  }
  if (!options.token) {
    throw new Error(
      options.platform === "github"
        ? "需要 GITHUB_TOKEN（或 --token）"
        : "需要 GITLAB_TOKEN（或 --token）",
    );
  }
  return options;
}

function fixtureContext(): PullContext {
  return {
    headSha: "fixture",
    previousHeadSha: null,
    files: DEMO_FILES,
    commentable: new Map(
      Object.entries(DEMO_CHANGED_LINES).map(([path, lines]) => [
        path,
        new Set(lines),
      ]),
    ),
    notes: ["本地演练数据（fixtures/demo.ts），未访问代码托管平台"],
    existingMarkers: new Set<string>(),
    summaryId: null,
    repoConfig: null,
  };
}

export async function runPullReview(
  options: ReviewPrOptions,
): Promise<ReviewPrResult> {
  const platform: Platform = options.platform === "gitlab"
    ? gitlabPlatform
    : githubPlatform;
  const ref: PullRequestRef = {
    repo: options.repo,
    number: options.number,
    token: options.token,
    apiBase: options.apiBase || DEFAULT_API[options.platform],
  };

  const context = options.fixture
    ? fixtureContext()
    : await platform.load(ref);

  const notes = [...context.notes];
  let files: InputFile[] = context.files;

  const base = options.since ??
    (options.incremental ? context.previousHeadSha : null);
  if (!options.fixture && base && base !== context.headSha) {
    const changed = await platform.changedFiles(ref, base, context.headSha);
    const changedSet = new Set(changed);
    const scoped = files.filter((file) => changedSet.has(file.path));
    const missing = changed.filter(
      (path) => !files.some((file) => file.path === path),
    );
    notes.push(
      `增量评审：仅覆盖 ${base.slice(0, 7)}..${context.headSha.slice(0, 7)} 之间变更的文件（${scoped.length} 个）`,
    );
    if (missing.length > 0) {
      notes.push(`${missing.length} 个变更文件不在本次评审范围内（无 diff 片段或超限）`);
    }
    files = scoped;
  }

  let config: ReviewConfig = DEFAULT_CONFIG;
  if (options.configPath) {
    config = loadLocalConfig(options.configPath) ?? DEFAULT_CONFIG;
  } else if (context.repoConfig) {
    config = parseConfigText(context.repoConfig, "仓库 .reviewlens.json");
  }

  const result = await reviewFiles(files, {
    semanticReviewer: options.noSemantic ? undefined : createSemanticReviewer(),
    maxInline: options.maxInline,
    maxNits: options.maxNits,
    config,
  });

  const inline: Finding[] = [];
  const rest: Finding[] = [];
  for (const finding of result.findings) {
    if (context.commentable.get(finding.file)?.has(finding.line)) inline.push(finding);
    else rest.push(finding);
  }

  const fresh = inline.filter(
    (finding) => !context.existingMarkers.has(commentMarker(finding)),
  );
  const body = buildSummaryBody(result, inline.length, rest, notes);

  const payload: ReviewPrPayload = {
    platform: options.platform,
    repo: options.repo,
    number: options.number,
    dryRun: options.dryRun === true,
    headSha: context.headSha,
    since: base && base !== context.headSha ? base : null,
    notes,
    body,
    comments: fresh.map((finding) => ({
      path: finding.file,
      line: finding.line,
      body: findingComment(finding),
    })),
    skippedExisting: inline
      .filter((finding) => context.existingMarkers.has(commentMarker(finding)))
      .map((finding) => commentMarker(finding)),
    action: fresh.length > 0 || context.summaryId === null
      ? "publish"
      : "update_summary",
  };

  if (options.dryRun || options.fixture) {
    return { result, payload, published: null };
  }

  const published = await platform.publish(ref, context, {
    body,
    comments: payload.comments,
  });
  return { result, payload, published };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const { result, payload, published } = await runPullReview(options);

  if (!published) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }

  process.stdout.write(
    `已发布评审：行级评论 ${published.inline} 条，摘要评论${
      published.summary === "created" ? "新建" : "更新"
    }\n`,
  );

  if (options.failOnBlocking && result.summary.blocking > 0) {
    process.exitCode = 1;
  }
}

const isEntry = process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntry) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
