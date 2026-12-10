import { reviewFiles } from "./core/review.ts";
import { parseConfig } from "./core/config.ts";
import { parseLlmConfig } from "./core/llm-config.ts";
import { ruleCatalog } from "./core/rules.ts";
import { detectLanguage } from "./core/text.ts";
import type { InputFile } from "./core/types.ts";
import { createSemanticReviewer, createSemanticReviewerFrom, semanticConfig } from "./llm.ts";

export const LIMITS = {
  maxFiles: 4,
  maxBytes: 80_000,
  maxLines: 4_000,
  maxPathLength: 200,
};

const BASE_HEADERS = { "cache-control": "no-store" };

const LANGUAGE_EXTENSIONS: Record<string, string> = {
  typescript: "snippet.ts",
  javascript: "snippet.js",
  python: "snippet.py",
};

function json(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return Response.json(body, {
    status,
    headers: { ...BASE_HEADERS, ...extraHeaders },
  });
}

function fail(error: string, status: number, message: string): Response {
  return json({ ok: false, error, message }, status);
}

export function normalizeRoute(pathname: string): string {
  const stripped = pathname.replace(
    /^\/(?:functions\/v1\/)?app(?:-d[0-9a-f]{32})?(?=\/|$)/,
    "",
  );
  return stripped || "/";
}

function collectFiles(payload: unknown): InputFile[] | Response {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return fail("bad_request", 400, "请求体必须是 JSON 对象");
  }

  const body = payload as { files?: unknown; code?: unknown; path?: unknown; language?: unknown };

  if (Array.isArray(body.files)) {
    if (body.files.length === 0) {
      return fail("bad_request", 400, "files 不能为空");
    }
    if (body.files.length > LIMITS.maxFiles) {
      return fail(
        "too_many_files",
        413,
        `一次最多评审 ${LIMITS.maxFiles} 个文件`,
      );
    }
    const files: InputFile[] = [];
    for (const entry of body.files) {
      if (!entry || typeof entry !== "object") {
        return fail("bad_request", 400, "files 的每一项必须是对象");
      }
      const item = entry as { path?: unknown; content?: unknown };
      const path = typeof item.path === "string" ? item.path.trim() : "";
      const content = typeof item.content === "string" ? item.content : "";
      if (!path || typeof item.content !== "string") {
        return fail("bad_request", 400, "每个文件需要 path 和 content 字符串");
      }
      files.push({ path, content });
    }
    return files;
  }

  if (typeof body.code === "string") {
    const path = typeof body.path === "string" && body.path.trim()
      ? body.path.trim()
      : typeof body.language === "string"
      ? LANGUAGE_EXTENSIONS[body.language.toLowerCase()]
      : undefined;
    if (!path) {
      return fail("bad_request", 400, "单文件请求需要 path 或 language");
    }
    return [{ path, content: body.code }];
  }

  return fail("bad_request", 400, "需要 files 数组或 code 字符串");
}

function validateFiles(files: InputFile[]): Response | null {
  let bytes = 0;
  let lines = 0;
  for (const file of files) {
    if (file.path.length > LIMITS.maxPathLength) {
      return fail(
        "path_too_long",
        413,
        `文件路径不能超过 ${LIMITS.maxPathLength} 个字符`,
      );
    }
    bytes += file.content.length;
    lines += file.content.split("\n").length;
  }
  if (bytes > LIMITS.maxBytes) {
    return fail(
      "payload_too_large",
      413,
      `代码总量不能超过 ${LIMITS.maxBytes} 字符`,
    );
  }
  if (lines > LIMITS.maxLines) {
    return fail(
      "too_many_lines",
      413,
      `代码总行数不能超过 ${LIMITS.maxLines} 行`,
    );
  }
  if (!files.some((file) => detectLanguage(file.path) !== null)) {
    return fail(
      "no_supported_files",
      422,
      "只支持 .ts/.tsx/.js/.jsx/.mjs/.cjs/.py 文件",
    );
  }
  return null;
}

export async function handler(request: Request): Promise<Response> {
  const route = normalizeRoute(new URL(request.url).pathname);

  if (route === "/api/health") {
    if (request.method !== "GET") {
      return json(
        { ok: false, error: "method_not_allowed", message: "仅支持 GET" },
        405,
        { allow: "GET" },
      );
    }
    return json({
      ok: true,
      service: "reviewlens",
      version: "1.0.0",
      mode: semanticConfig() ? "llm-assist" : "deterministic",
      limits: LIMITS,
    });
  }

  if (route === "/api/rules") {
    if (request.method !== "GET") {
      return json(
        { ok: false, error: "method_not_allowed", message: "仅支持 GET" },
        405,
        { allow: "GET" },
      );
    }
    return json({ ok: true, rules: ruleCatalog() });
  }

  if (route === "/api/review") {
    if (request.method !== "POST") {
      return json(
        { ok: false, error: "method_not_allowed", message: "仅支持 POST" },
        405,
        { allow: "POST" },
      );
    }
    const declaredLength = Number(request.headers.get("content-length") ?? 0);
    if (Number.isFinite(declaredLength) && declaredLength > LIMITS.maxBytes * 2) {
      return fail(
        "payload_too_large",
        413,
        `请求体不能超过 ${LIMITS.maxBytes * 2} 字节`,
      );
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return fail("invalid_json", 400, "请求体不是合法 JSON");
    }

    const files = collectFiles(payload);
    if (files instanceof Response) return files;

    const invalid = validateFiles(files);
    if (invalid) return invalid;

    const parsed = parseConfig(
      (payload as { config?: unknown }).config,
    );
    if (parsed.errors.length > 0) {
      return fail(
        "invalid_config",
        400,
        `评审配置不合法：${parsed.errors.slice(0, 3).join("；")}`,
      );
    }

    const llm = parseLlmConfig((payload as { llm?: unknown }).llm);
    if (llm.errors.length > 0) {
      return fail(
        "invalid_llm_config",
        400,
        `模型配置不合法：${llm.errors.slice(0, 3).join("；")}`,
      );
    }

    const result = await reviewFiles(files, {
      semanticReviewer: llm.config
        ? createSemanticReviewerFrom(llm.config)
        : createSemanticReviewer(),
      config: parsed.config,
    });
    return json(result);
  }

  return fail("not_found", 404, `未知路径 ${route}`);
}
