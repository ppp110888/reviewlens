import type { InputFile } from "../../functions/core/types.ts";

export interface PullRequestRef {
  /** GitHub: owner/name；GitLab: 项目路径或数字 ID */
  repo: string;
  /** GitHub: PR 编号；GitLab: MR iid */
  number: number;
  token: string;
  apiBase: string;
}

export interface PullContext {
  headSha: string;
  previousHeadSha: string | null;
  files: InputFile[];
  commentable: Map<string, Set<number>>;
  notes: string[];
  existingMarkers: Set<string>;
  summaryId: number | null;
  repoConfig: string | null;
}

export interface InlineComment {
  path: string;
  line: number;
  body: string;
}

export interface PublishPlan {
  body: string;
  comments: InlineComment[];
}

export interface PublishOutcome {
  summary: "created" | "updated";
  inline: number;
}

export interface Platform {
  load(ref: PullRequestRef): Promise<PullContext>;
  changedFiles(
    ref: PullRequestRef,
    base: string,
    head: string,
  ): Promise<string[]>;
  publish(
    ref: PullRequestRef,
    context: PullContext,
    plan: PublishPlan,
  ): Promise<PublishOutcome>;
}

export const MAX_FILES = 25;
export const MAX_FILE_BYTES = 120_000;
export const SUMMARY_MARKER = "<!-- reviewlens:summary -->";

export function headMarker(sha: string): string {
  return `<!-- reviewlens:head:${sha} -->`;
}

export function extractHeadMarker(body: string | undefined): string | null {
  const match = body?.match(/<!-- reviewlens:head:([0-9a-f]{7,40}) -->/);
  return match ? match[1] : null;
}
