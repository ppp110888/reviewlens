import { existsSync, readFileSync } from "node:fs";
import { parseConfig, type ReviewConfig } from "../functions/core/config.ts";

export const CONFIG_FILENAMES = [".reviewlens.json", "reviewlens.config.json"];

export function parseConfigText(text: string, source: string): ReviewConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`${source} 不是合法 JSON`);
  }
  const parsed = parseConfig(raw);
  if (parsed.errors.length > 0) {
    throw new Error(
      `${source} 配置不合法：${parsed.errors.slice(0, 3).join("；")}`,
    );
  }
  return parsed.config;
}

export function loadLocalConfig(path?: string): ReviewConfig | null {
  if (path) {
    if (!existsSync(path)) {
      throw new Error(`找不到配置文件 ${path}`);
    }
    return parseConfigText(readFileSync(path, "utf8"), path);
  }
  for (const name of CONFIG_FILENAMES) {
    if (existsSync(name)) {
      return parseConfigText(readFileSync(name, "utf8"), name);
    }
  }
  return null;
}
