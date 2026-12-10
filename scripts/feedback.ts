import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  summarizeFeedback,
  type FeedbackEntry,
  type FeedbackSuggestion,
} from "../functions/core/feedback.ts";
import type { Severity } from "../functions/core/types.ts";
import { RULES } from "../functions/core/rules.ts";

export {
  summarizeFeedback,
  FEEDBACK_THRESHOLDS,
  type FeedbackEntry,
  type FeedbackSuggestion,
} from "../functions/core/feedback.ts";

interface Options {
  repo: string;
  pr: number;
  token: string;
  apiBase: string;
  input: string;
  write: string;
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    repo: "",
    pr: 0,
    token: process.env.GITHUB_TOKEN ?? "",
    apiBase: "https://api.github.com",
    input: "",
    write: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo") options.repo = argv[++i] ?? "";
    else if (arg === "--pr") options.pr = Number(argv[++i]);
    else if (arg === "--token") options.token = argv[++i] ?? "";
    else if (arg === "--api-base") options.apiBase = argv[++i] ?? "";
    else if (arg === "--input") options.input = argv[++i] ?? "";
    else if (arg === "--write") options.write = argv[++i] ?? "";
    else throw new Error(`未知参数 ${arg}`);
  }
  if (!options.input && (!options.repo || !options.pr)) {
    throw new Error("需要 --input 本地反馈文件，或 --repo 与 --pr");
  }
  if (!options.input && !options.token) {
    throw new Error("读取 PR 反馈需要 GITHUB_TOKEN（或 --token）");
  }
  return options;
}

export function parseFeedbackFile(text: string): FeedbackEntry[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("反馈文件不是合法 JSON");
  }
  const list = Array.isArray(raw)
    ? raw
    : (raw as { entries?: unknown }).entries;
  if (!Array.isArray(list)) {
    throw new Error("反馈文件需要 entries 数组");
  }
  const entries: FeedbackEntry[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const record = item as { ruleId?: unknown; verdict?: unknown };
    if (typeof record.ruleId !== "string") continue;
    if (record.verdict !== "helpful" && record.verdict !== "false_positive") {
      continue;
    }
    entries.push({ ruleId: record.ruleId, verdict: record.verdict });
  }
  return entries;
}

async function ghJson<T>(options: Options, path: string): Promise<T> {
  const response = await fetch(`${options.apiBase}${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${options.token}`,
      "x-github-api-version": "2022-11-28",
      "user-agent": "reviewlens-cli",
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub GET ${path} 失败: ${response.status}`);
  }
  return (await response.json()) as T;
}

const MARKER = /<!-- reviewlens:[^:]+:\d+:(\S+) -->/;

async function collectFromPullRequest(
  options: Options,
): Promise<FeedbackEntry[]> {
  const entries: FeedbackEntry[] = [];
  for (let page = 1; page <= 3; page += 1) {
    const comments = await ghJson<{ id: number; body?: string }[]>(
      options,
      `/repos/${options.repo}/pulls/${options.pr}/comments?per_page=100&page=${page}`,
    );
    for (const comment of comments) {
      const ruleId = comment.body?.match(MARKER)?.[1];
      if (!ruleId) continue;
      const reactions = await ghJson<{ content: string }[]>(
        options,
        `/repos/${options.repo}/pulls/comments/${comment.id}/reactions?per_page=100`,
      );
      for (const reaction of reactions) {
        if (reaction.content === "+1") {
          entries.push({ ruleId, verdict: "helpful" });
        } else if (reaction.content === "-1") {
          entries.push({ ruleId, verdict: "false_positive" });
        }
      }
    }
    if (comments.length < 100) break;
  }
  return entries;
}

function defaultSeverities(): Record<string, Severity> {
  const map: Record<string, Severity> = {};
  for (const rule of RULES) map[rule.id] = rule.severity;
  return map;
}

export function buildSuggestion(entries: FeedbackEntry[]): FeedbackSuggestion {
  return summarizeFeedback(entries, defaultSeverities());
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const entries = options.input
    ? parseFeedbackFile(readFileSync(options.input, "utf8"))
    : await collectFromPullRequest(options);

  const suggestion = buildSuggestion(entries);

  if (options.write) {
    writeFileSync(
      options.write,
      `${JSON.stringify(suggestion.config, null, 2)}\n`,
      "utf8",
    );
  }

  process.stdout.write(
    `${JSON.stringify({ entries: entries.length, ...suggestion }, null, 2)}\n`,
  );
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
