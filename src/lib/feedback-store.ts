import { useSyncExternalStore } from "react";
import type { FeedbackEntry, Verdict } from "@/functions/core/feedback.ts";

export interface FeedbackRecord extends FeedbackEntry {
  file: string;
  line: number;
  at: string;
}

const STORAGE_KEY = "reviewlens.feedback.v1";

let cached: FeedbackRecord[] | null = null;
const listeners = new Set<() => void>();

function read(): FeedbackRecord[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    if (!text) return [];
    const raw = JSON.parse(text);
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is FeedbackRecord =>
      typeof item === "object" && item !== null &&
      typeof (item as FeedbackRecord).ruleId === "string" &&
      ((item as FeedbackRecord).verdict === "helpful" ||
        (item as FeedbackRecord).verdict === "false_positive")
    );
  } catch {
    return [];
  }
}

function notify(): void {
  for (const listener of listeners) listener();
}

export function getFeedback(): FeedbackRecord[] {
  if (!cached) cached = read();
  return cached;
}

function persist(records: FeedbackRecord[]): void {
  cached = records;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // 写入失败时反馈只在本次会话内保留。
  }
  notify();
}

export function recordFeedback(input: {
  ruleId: string;
  verdict: Verdict;
  file: string;
  line: number;
}): void {
  const current = getFeedback();
  const rest = current.filter((record) =>
    !(record.ruleId === input.ruleId && record.file === input.file &&
      record.line === input.line)
  );
  persist([...rest, { ...input, at: new Date().toISOString() }]);
}

export function clearFeedback(): void {
  persist([]);
}

export function exportFeedback(): {
  entries: FeedbackEntry[];
  records: FeedbackRecord[];
} {
  const records = getFeedback();
  return {
    entries: records.map((record) => ({
      ruleId: record.ruleId,
      verdict: record.verdict,
    })),
    records,
  };
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useFeedback(): FeedbackRecord[] {
  return useSyncExternalStore(subscribe, getFeedback, getFeedback);
}
