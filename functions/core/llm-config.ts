import type { SemanticConfig } from "./semantic.ts";

export const LLM_LIMITS = {
  maxUrlLength: 200,
  maxKeyLength: 400,
  maxModelLength: 100,
  defaultModel: "gpt-4o-mini",
  timeoutMs: 20_000,
};

const MODEL_PATTERN = /^[A-Za-z0-9._:@/-]{1,100}$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export interface LlmConfigResult {
  config: SemanticConfig | null;
  errors: string[];
}

function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return true;
  }
  const ipv4 = host.match(IPV4);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (host.includes(":")) {
    return host === "::1" ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe80");
  }
  return false;
}

/**
 * 解析请求里自带的模型配置。密钥只用于这一次转发调用，不写日志、不回显。
 * baseUrl 由调用方提供，因此只允许 https 公网地址，避免函数被当作内网探测代理。
 */
export function parseLlmConfig(raw: unknown): LlmConfigResult {
  const errors: string[] = [];
  if (raw === undefined || raw === null) return { config: null, errors };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { config: null, errors: ["llm 必须是对象"] };
  }

  const input = raw as { baseUrl?: unknown; apiKey?: unknown; model?: unknown };

  const baseUrl = typeof input.baseUrl === "string" ? input.baseUrl.trim() : "";
  if (!baseUrl) {
    errors.push("llm.baseUrl 不能为空");
  } else if (baseUrl.length > LLM_LIMITS.maxUrlLength) {
    errors.push(`llm.baseUrl 不能超过 ${LLM_LIMITS.maxUrlLength} 个字符`);
  } else {
    let url: URL | null = null;
    try {
      url = new URL(baseUrl);
    } catch {
      errors.push("llm.baseUrl 不是合法 URL");
    }
    if (url) {
      if (url.protocol !== "https:") {
        errors.push("llm.baseUrl 只支持 https");
      } else if (url.username || url.password) {
        errors.push("llm.baseUrl 不能带用户名或密码");
      } else if (url.search || url.hash) {
        errors.push("llm.baseUrl 不能带查询参数或锚点");
      } else if (isPrivateHostname(url.hostname)) {
        errors.push("llm.baseUrl 不能指向本机或内网地址");
      }
    }
  }

  const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  if (!apiKey) {
    errors.push("llm.apiKey 不能为空");
  } else if (apiKey.length < 8 || apiKey.length > LLM_LIMITS.maxKeyLength) {
    errors.push(`llm.apiKey 长度需要在 8-${LLM_LIMITS.maxKeyLength} 之间`);
  } else if (/[\s\u0000-\u001f]/.test(apiKey)) {
    errors.push("llm.apiKey 不能包含空白或控制字符");
  }

  const model = typeof input.model === "string" && input.model.trim()
    ? input.model.trim()
    : LLM_LIMITS.defaultModel;
  if (!MODEL_PATTERN.test(model)) {
    errors.push("llm.model 只能包含字母、数字与 . _ : @ / -");
  }

  if (errors.length > 0) return { config: null, errors };

  return {
    config: {
      baseUrl,
      apiKey,
      model,
      timeoutMs: LLM_LIMITS.timeoutMs,
      retries: 1,
    },
    errors,
  };
}
