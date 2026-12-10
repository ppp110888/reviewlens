import { changedLinesFromPatch } from "../../functions/core/diff.ts";
import { detectLanguage } from "../../functions/core/text.ts";
import type { InputFile } from "../../functions/core/types.ts";
import {
  extractHeadMarker,
  headMarker,
  MAX_FILE_BYTES,
  MAX_FILES,
  SUMMARY_MARKER,
  type Platform,
  type PullContext,
  type PublishOutcome,
  type PublishPlan,
  type PullRequestRef,
} from "./types.ts";

interface GlChange {
  old_path: string;
  new_path: string;
  new_file: boolean;
  deleted_file: boolean;
  renamed_file: boolean;
  diff?: string;
}

interface GlNote {
  id: number;
  body?: string;
}

interface GlMergeRequest {
  diff_refs?: { base_sha: string; start_sha: string; head_sha: string };
  source_project_id?: number;
  target_project_id?: number;
}

function projectId(ref: PullRequestRef): string {
  return encodeURIComponent(ref.repo);
}

function headers(token: string) {
  return {
    "private-token": token,
    accept: "application/json",
    "user-agent": "reviewlens-cli",
  };
}

async function gl<T>(
  ref: PullRequestRef,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${ref.apiBase}${path}`, {
    ...init,
    headers: {
      ...headers(ref.token),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(
      `GitLab ${init.method ?? "GET"} ${path} 失败: ${response.status} ${detail}`,
    );
  }
  return (await response.json()) as T;
}

async function glText(
  ref: PullRequestRef,
  path: string,
): Promise<string | null> {
  const response = await fetch(`${ref.apiBase}${path}`, {
    headers: headers(ref.token),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GitLab GET ${path} 失败: ${response.status}`);
  }
  return await response.text();
}

function encodedFile(path: string): string {
  return encodeURIComponent(path);
}

export const gitlabPlatform: Platform = {
  async load(ref) {
    const mergeRequest = await gl<GlMergeRequest>(
      ref,
      `/projects/${projectId(ref)}/merge_requests/${ref.number}`,
    );
    const diffRefs = mergeRequest.diff_refs;
    if (!diffRefs) {
      throw new Error("GitLab 未返回 diff_refs，无法定位行级评论");
    }
    const headSha = diffRefs.head_sha;

    const changes = await gl<{ changes?: GlChange[] }>(
      ref,
      `/projects/${projectId(ref)}/merge_requests/${ref.number}/changes`,
    );

    const notes: string[] = [];
    const all = changes.changes ?? [];
    const candidates = all.filter(
      (change) =>
        !change.deleted_file &&
        change.diff &&
        detectLanguage(change.new_path) !== null,
    );
    const selected = candidates.slice(0, MAX_FILES);
    if (candidates.length > selected.length) {
      notes.push(
        `本次改动共 ${candidates.length} 个可分析文件，仅评审前 ${selected.length} 个`,
      );
    }
    const skippedNoDiff = all.filter(
      (change) => !change.deleted_file && !change.diff,
    );
    if (skippedNoDiff.length > 0) {
      notes.push(
        `跳过 ${skippedNoDiff.length} 个没有 diff 片段的文件（二进制或改动过大）`,
      );
    }

    const files: InputFile[] = [];
    const commentable = new Map<string, Set<number>>();
    for (const change of selected) {
      const content = await glText(
        ref,
        `/projects/${projectId(ref)}/repository/files/${encodedFile(change.new_path)}/raw?ref=${encodeURIComponent(headSha)}`,
      );
      if (content === null) {
        notes.push(`${change.new_path} 在 head 上不存在，已跳过`);
        continue;
      }
      if (content.length > MAX_FILE_BYTES) {
        notes.push(`${change.new_path} 超过 ${MAX_FILE_BYTES} 字符，已跳过`);
        continue;
      }
      files.push({ path: change.new_path, content });
      commentable.set(change.new_path, changedLinesFromPatch(change.diff ?? ""));
    }

    const existingMarkers = new Set<string>();
    let summaryId: number | null = null;
    let previousHeadSha: string | null = null;
    for (let page = 1; page <= 3; page += 1) {
      const batch = await gl<GlNote[]>(
        ref,
        `/projects/${projectId(ref)}/merge_requests/${ref.number}/notes?per_page=100&page=${page}`,
      );
      for (const note of batch) {
        const match = note.body?.match(/<!-- reviewlens:[^>]+ -->/);
        if (match) existingMarkers.add(match[0]);
        if (note.body?.includes(SUMMARY_MARKER)) {
          summaryId = note.id;
          previousHeadSha = extractHeadMarker(note.body) ?? previousHeadSha;
        }
      }
      if (batch.length < 100) break;
    }

    const repoConfig = await glText(
      ref,
      `/projects/${projectId(ref)}/repository/files/${encodedFile(".reviewlens.json")}/raw?ref=${encodeURIComponent(headSha)}`,
    );

    return {
      headSha,
      previousHeadSha,
      files,
      commentable,
      notes,
      existingMarkers,
      summaryId,
      repoConfig,
    };
  },

  async changedFiles(ref, base, head) {
    const compare = await gl<{ diffs?: { new_path: string }[] }>(
      ref,
      `/projects/${projectId(ref)}/repository/compare?from=${encodeURIComponent(base)}&to=${encodeURIComponent(head)}`,
    );
    return (compare.diffs ?? []).map((diff) => diff.new_path);
  },

  async publish(ref, context, plan): Promise<PublishOutcome> {
    const mergeRequest = await gl<GlMergeRequest>(
      ref,
      `/projects/${projectId(ref)}/merge_requests/${ref.number}`,
    );
    const diffRefs = mergeRequest.diff_refs;
    if (!diffRefs) {
      throw new Error("GitLab 未返回 diff_refs，无法发布行级评论");
    }

    for (const comment of plan.comments) {
      await gl(
        ref,
        `/projects/${projectId(ref)}/merge_requests/${ref.number}/discussions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            body: comment.body,
            position: {
              base_sha: diffRefs.base_sha,
              start_sha: diffRefs.start_sha,
              head_sha: diffRefs.head_sha,
              new_path: comment.path,
              new_line: comment.line,
              position_type: "text",
            },
          }),
        },
      );
    }

    const body = `${plan.body}\n${headMarker(context.headSha)}`;
    if (context.summaryId !== null) {
      await gl(
        ref,
        `/projects/${projectId(ref)}/merge_requests/${ref.number}/notes/${context.summaryId}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body }),
        },
      );
      return { summary: "updated", inline: plan.comments.length };
    }

    await gl(
      ref,
      `/projects/${projectId(ref)}/merge_requests/${ref.number}/notes`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body }),
      },
    );
    return { summary: "created", inline: plan.comments.length };
  },
};
