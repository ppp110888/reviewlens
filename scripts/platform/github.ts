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

interface GhFile {
  filename: string;
  status: string;
  patch?: string;
}

interface GhComment {
  body?: string;
}

interface GhReview {
  id: number;
  body?: string;
}

function headers(token: string, accept = "application/vnd.github+json") {
  return {
    accept,
    authorization: `Bearer ${token}`,
    "x-github-api-version": "2022-11-28",
    "user-agent": "reviewlens-cli",
  };
}

async function gh<T>(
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
      `GitHub ${init.method ?? "GET"} ${path} 失败: ${response.status} ${detail}`,
    );
  }
  return (await response.json()) as T;
}

async function ghText(
  ref: PullRequestRef,
  path: string,
  accept: string,
): Promise<string | null> {
  const response = await fetch(`${ref.apiBase}${path}`, {
    headers: headers(ref.token, accept),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GitHub GET ${path} 失败: ${response.status}`);
  }
  return await response.text();
}

function encodedPath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export const githubPlatform: Platform = {
  async load(ref) {
    const pull = await gh<{ head: { sha: string } }>(
      ref,
      `/repos/${ref.repo}/pulls/${ref.number}`,
    );

    const pullFiles: GhFile[] = [];
    for (let page = 1; page <= 3; page += 1) {
      const batch = await gh<GhFile[]>(
        ref,
        `/repos/${ref.repo}/pulls/${ref.number}/files?per_page=100&page=${page}`,
      );
      pullFiles.push(...batch);
      if (batch.length < 100) break;
    }

    const notes: string[] = [];
    const candidates = pullFiles.filter(
      (file) =>
        file.status !== "removed" &&
        file.patch &&
        detectLanguage(file.filename) !== null,
    );
    const selected = candidates.slice(0, MAX_FILES);
    if (candidates.length > selected.length) {
      notes.push(
        `本次改动共 ${candidates.length} 个可分析文件，仅评审前 ${selected.length} 个`,
      );
    }
    const skippedNoPatch = pullFiles.filter(
      (file) => file.status !== "removed" && !file.patch,
    );
    if (skippedNoPatch.length > 0) {
      notes.push(
        `跳过 ${skippedNoPatch.length} 个没有 diff 片段的文件（二进制或改动过大）`,
      );
    }

    const files: InputFile[] = [];
    const commentable = new Map<string, Set<number>>();
    for (const file of selected) {
      const content = await ghText(
        ref,
        `/repos/${ref.repo}/contents/${encodedPath(file.filename)}?ref=${encodeURIComponent(pull.head.sha)}`,
        "application/vnd.github.raw",
      );
      if (content === null) {
        notes.push(`${file.filename} 在 head 上不存在，已跳过`);
        continue;
      }
      if (content.length > MAX_FILE_BYTES) {
        notes.push(`${file.filename} 超过 ${MAX_FILE_BYTES} 字符，已跳过`);
        continue;
      }
      files.push({ path: file.filename, content });
      commentable.set(file.filename, changedLinesFromPatch(file.patch ?? ""));
    }

    const existingMarkers = new Set<string>();
    for (let page = 1; page <= 3; page += 1) {
      const batch = await gh<GhComment[]>(
        ref,
        `/repos/${ref.repo}/pulls/${ref.number}/comments?per_page=100&page=${page}`,
      );
      for (const comment of batch) {
        const match = comment.body?.match(/<!-- reviewlens:[^>]+ -->/);
        if (match) existingMarkers.add(match[0]);
      }
      if (batch.length < 100) break;
    }

    const reviews = await gh<GhReview[]>(
      ref,
      `/repos/${ref.repo}/pulls/${ref.number}/reviews?per_page=100`,
    );
    const summaryReview = reviews.find((review) =>
      review.body?.includes(SUMMARY_MARKER)
    );

    const repoConfig = await ghText(
      ref,
      `/repos/${ref.repo}/contents/.reviewlens.json?ref=${encodeURIComponent(pull.head.sha)}`,
      "application/vnd.github.raw",
    );

    return {
      headSha: pull.head.sha,
      previousHeadSha: extractHeadMarker(summaryReview?.body),
      files,
      commentable,
      notes,
      existingMarkers,
      summaryId: summaryReview?.id ?? null,
      repoConfig,
    };
  },

  async changedFiles(ref, base, head) {
    const compare = await gh<{ files?: { filename: string }[] }>(
      ref,
      `/repos/${ref.repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`,
    );
    return (compare.files ?? []).map((file) => file.filename);
  },

  async publish(ref, context, plan): Promise<PublishOutcome> {
    const body = `${plan.body}\n${headMarker(context.headSha)}`;
    if (plan.comments.length > 0) {
      await gh(ref, `/repos/${ref.repo}/pulls/${ref.number}/reviews`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body,
          event: "COMMENT",
          comments: plan.comments.map((comment) => ({
            path: comment.path,
            line: comment.line,
            side: "RIGHT",
            body: comment.body,
          })),
        }),
      });
      return { summary: "created", inline: plan.comments.length };
    }

    if (context.summaryId !== null) {
      await gh(
        ref,
        `/repos/${ref.repo}/pulls/${ref.number}/reviews/${context.summaryId}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body }),
        },
      );
      return { summary: "updated", inline: 0 };
    }

    await gh(ref, `/repos/${ref.repo}/pulls/${ref.number}/reviews`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body, event: "COMMENT", comments: [] }),
    });
    return { summary: "created", inline: 0 };
  },
};
