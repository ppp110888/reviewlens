import type { Finding, InputFile, SemanticOutcome } from "./types.ts";
import { hashId, snippetOf, toLines } from "./text.ts";

export interface SemanticItem {
  file: string;
  line: number;
  title: string;
  message: string;
  category?: string;
}

export const SEMANTIC_LIMITS = {
  maxPromptChars: 24_000,
  maxLinesPerFile: 260,
  maxFindings: 4,
  maxResponseBytes: 1_000_000,
};

export function buildSemanticPrompt(
  files: InputFile[],
  maxChars = SEMANTIC_LIMITS.maxPromptChars,
): string {
  const perFileBudget = Math.max(
    600,
    Math.floor(maxChars / Math.max(1, files.length)),
  );
  const blocks = files.map((file) => {
    const lines = toLines(file.content);
    const numbered: string[] = [];
    let used = 0;
    for (let index = 0; index < lines.length && index < SEMANTIC_LIMITS.maxLinesPerFile; index += 1) {
      const entry = `${String(index + 1).padStart(4, " ")}  ${lines[index]}`;
      if (used + entry.length > perFileBudget && numbered.length > 0) break;
      numbered.push(entry);
      used += entry.length;
    }
    const truncated = numbered.length < lines.length;
    const suffix = truncated
      ? `\n（仅展示前 ${numbered.length} 行，共 ${lines.length} 行）`
      : "";
    return `### ${file.path}\n\`\`\`\n${numbered.join("\n")}\n\`\`\`${suffix}`;
  });

  return [
    "你是代码评审里的语义复核员。只找规则引擎难以表达、但能明确说清的语义缺陷：",
    "空值解引用、错误的边界条件、状态机遗漏、异步竞态、资源未释放、明显的错误处理缺失。",
    "不要报命名、格式、性能微优化，不要猜测业务意图。",
    `最多 ${SEMANTIC_LIMITS.maxFindings} 条，每条必须有精确的文件和 1-based 行号。`,
    "只输出 JSON，不要 markdown：",
    '{"findings":[{"file":"src/a.ts","line":42,"category":"逻辑","title":"短标题","message":"为什么是问题，怎么改"}]}',
    "",
    ...blocks,
  ].join("\n");
}

export function normalizeSemantic(
  payload: unknown,
  files: InputFile[],
): { findings: Finding[]; rejected: number } {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray(
        (payload as { findings?: unknown }).findings,
      )
    ? (payload as { findings: unknown[] }).findings
    : [];

  const byPath = new Map(files.map((file) => [file.path, file]));
  const findings: Finding[] = [];
  let rejected = 0;

  for (const entry of list.slice(0, SEMANTIC_LIMITS.maxFindings + 2)) {
    if (!entry || typeof entry !== "object") {
      rejected += 1;
      continue;
    }
    const item = entry as Partial<SemanticItem>;
    const file = typeof item.file === "string" ? byPath.get(item.file) : undefined;
    const line = typeof item.line === "number" ? Math.floor(item.line) : NaN;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const message = typeof item.message === "string" ? item.message.trim() : "";
    if (!file || !Number.isFinite(line) || !title || !message) {
      rejected += 1;
      continue;
    }
    const lines = toLines(file.content);
    if (line < 1 || line > lines.length) {
      rejected += 1;
      continue;
    }
    findings.push({
      id: `semantic@${file.path}:${line}:${hashId(title + message)}`,
      ruleId: "semantic/model-review",
      agent: "semantic",
      agents: ["semantic"],
      category: item.category?.trim() || "语义",
      severity: "suggestion",
      confidence: 0.6,
      title,
      message: message.slice(0, 600),
      file: file.path,
      line,
      endLine: line,
      snippet: snippetOf(lines, line, line),
      evidence: {
        type: "model_reason",
        detail: "语义复核模型给出的推理，需人工确认",
      },
    });
  }

  return { findings: findings.slice(0, SEMANTIC_LIMITS.maxFindings), rejected };
}

export interface SemanticConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  retries?: number;
}

export function extractJsonPayload(text: string): unknown {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/, "")
    .trim();
  const firstBrace = trimmed.indexOf("{");
  const firstBracket = trimmed.indexOf("[");
  const start = firstBrace === -1
    ? firstBracket
    : firstBracket === -1
    ? firstBrace
    : Math.min(firstBrace, firstBracket);
  if (start < 0) return null;
  const end = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  if (end <= start) return null;
  try {
    return JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return null;
  }
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

async function requestCompletion(
  files: InputFile[],
  config: SemanticConfig,
  doFetch: typeof fetch,
): Promise<Response> {
  const attempts = Math.max(1, (config.retries ?? 1) + 1);
  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      config.timeoutMs ?? 20000,
    );
    try {
      const response = await doFetch(
        `${config.baseUrl.replace(/\/$/, "")}/chat/completions`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify({
            model: config.model,
            temperature: 0,
            messages: [
              { role: "system", content: "只输出 JSON，不要解释。" },
              { role: "user", content: buildSemanticPrompt(files) },
            ],
          }),
          signal: controller.signal,
          redirect: "error",
        },
      );
      const declared = Number(response.headers.get("content-length") ?? 0);
      if (Number.isFinite(declared) && declared > SEMANTIC_LIMITS.maxResponseBytes) {
        throw new Error("上游响应过大");
      }
      if (response.ok || !RETRYABLE_STATUS.has(response.status)) {
        return response;
      }
      lastError = new Error(`上游返回 ${response.status}`);
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("语义复核请求失败");
}

export async function runSemanticReview(
  files: InputFile[],
  config: SemanticConfig,
): Promise<SemanticOutcome> {
  const doFetch = config.fetchImpl ?? fetch;
  try {
    const response = await requestCompletion(files, config, doFetch);
    if (!response.ok) {
      return { status: "failed", findings: [], note: `上游返回 ${response.status}` };
    }
    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data?.choices?.[0]?.message?.content ?? "";
    const payload = extractJsonPayload(content);
    if (payload === null) {
      return { status: "failed", findings: [], note: "模型输出不是 JSON" };
    }
    const { findings, rejected } = normalizeSemantic(payload, files);
    return {
      status: "used",
      findings,
      note: rejected > 0 ? `丢弃 ${rejected} 条不合格的模型意见` : undefined,
    };
  } catch (error) {
    return {
      status: "failed",
      findings: [],
      note: error instanceof Error ? error.message : "请求失败",
    };
  }
}