import type { Language } from "./types.ts";

export interface CodeLoop {
  start: number;
  end: number;
  header: string;
  variable: string;
  bodyStart: number;
  bodyEnd: number;
}

export function toLines(content: string): string[] {
  return content.replace(/\r\n/g, "\n").split("\n");
}

export function detectLanguage(path: string): Language | null {
  const p = path.toLowerCase();
  if (p.endsWith(".py")) return "python";
  if (p.endsWith(".ts") || p.endsWith(".tsx")) return "typescript";
  if (
    p.endsWith(".js") ||
    p.endsWith(".jsx") ||
    p.endsWith(".mjs") ||
    p.endsWith(".cjs")
  ) {
    return "javascript";
  }
  return null;
}

export function isTestPath(path: string): boolean {
  const p = path.replace(/\\/g, "/").toLowerCase();
  return (
    /(^|\/)(__tests__|tests?)\//.test(p) ||
    /\.(test|spec)\.[a-z0-9]+$/.test(p)
  );
}

export function hasIgnoreComment(
  lines: string[],
  lineIndex: number,
  tokens: string[] = [],
): boolean {
  const current = lines[lineIndex] ?? "";
  const previous = lineIndex > 0 ? lines[lineIndex - 1] ?? "" : "";
  const markers = ["reviewlens-ignore", "rl-ignore", ...tokens];
  return markers.some(
    (marker) =>
      current.toLowerCase().includes(marker) ||
      previous.toLowerCase().includes(marker),
  );
}

export function indentOf(line: string): number {
  const match = line.match(/^[ \t]*/);
  return match ? match[0].replace(/\t/g, "    ").length : 0;
}

export function maskLine(line: string): string {
  return maskLiterals(line);
}

export interface MaskState {
  inBlockComment: boolean;
}

const REGEX_ALLOWED_BEFORE = "([{,;:!&|?+-*%<>~^=";
const REGEX_ALLOWED_KEYWORDS = new Set([
  "return",
  "typeof",
  "case",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "do",
  "else",
  "yield",
  "await",
]);

function regexCanStart(prevChar: string, prevWord: string): boolean {
  if (prevChar === "") return true;
  if (REGEX_ALLOWED_BEFORE.includes(prevChar)) return true;
  return REGEX_ALLOWED_KEYWORDS.has(prevWord);
}

/**
 * 与 maskLine 一样保留字符长度，但额外把字符串、正则字面量与注释内容替换成空格，
 * 让「文本里出现 == / var / eval(」这类规则不会误报。
 * state 用于跨行跟踪未闭合的块注释。
 */
export function maskLiterals(
  line: string,
  state: MaskState = { inBlockComment: false },
): string {
  const chars = line.split("");
  let prevChar = "";
  let prevWord = "";
  let i = 0;

  while (i < chars.length) {
    const ch = chars[i];

    if (state.inBlockComment) {
      const close = line.indexOf("*/", i);
      const stop = close === -1 ? chars.length : close + 2;
      for (let k = i; k < stop; k += 1) chars[k] = " ";
      if (close === -1) break;
      state.inBlockComment = false;
      i = close + 2;
      continue;
    }

    if (ch === "/" && chars[i + 1] === "/") {
      for (let k = i; k < chars.length; k += 1) chars[k] = " ";
      break;
    }

    if (ch === "/" && chars[i + 1] === "*") {
      chars[i] = " ";
      chars[i + 1] = " ";
      state.inBlockComment = true;
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < chars.length) {
        if (chars[i] === "\\") {
          chars[i] = " ";
          if (i + 1 < chars.length) chars[i + 1] = " ";
          i += 2;
          continue;
        }
        if (chars[i] === quote) {
          i += 1;
          break;
        }
        chars[i] = " ";
        i += 1;
      }
      prevChar = quote;
      prevWord = "";
      continue;
    }

    if (ch === "/" && regexCanStart(prevChar, prevWord)) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < chars.length) {
        const c = chars[j];
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) {
          closed = true;
          break;
        }
        j += 1;
      }
      if (closed) {
        for (let k = i + 1; k < j; k += 1) chars[k] = " ";
        i = j + 1;
        while (i < chars.length && /[a-z]/i.test(chars[i])) i += 1;
        prevChar = "/";
        prevWord = "";
        continue;
      }
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let end = i;
      while (end < chars.length && /[\w$]/.test(chars[end])) end += 1;
      prevWord = chars.slice(i, end).join("");
      prevChar = chars[end - 1];
      i = end;
      continue;
    }

    if (!/\s/.test(ch)) {
      prevChar = ch;
      prevWord = "";
    }
    i += 1;
  }

  return chars.join("");
}

export function maskCodeLines(lines: string[]): string[] {
  const state: MaskState = { inBlockComment: false };
  return lines.map((line) => maskLiterals(line, state));
}

export function extractLoopVariable(header: string): string {
  const each = header.match(
    /\.(?:forEach|map|filter|reduce|some|every)\s*\(\s*(?:async\s*)?\(?\s*([A-Za-z_$][\w$]*)/,
  );
  if (each) return each[1];

  const declared = header.match(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/,
  );
  if (declared) return declared[1];

  const forOf = header.match(
    /\bfor\s*\(\s*([A-Za-z_$][\w$]*)\s+(?:of|in)\s+/,
  );
  if (forOf) return forOf[1];
  return "";
}

export function findJsLoops(lines: string[]): CodeLoop[] {
  const loops: CodeLoop[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const header = lines[i];
    const isFor = /\bfor\s*\(/.test(header);
    const isEach = /\.(?:forEach|map|filter|reduce|some|every)\s*\(/.test(header);
    if (!isFor && !isEach) continue;

    const variable = extractLoopVariable(header);
    const openIndex = header.indexOf("{");
    let end = i;

    if (openIndex >= 0) {
      let depth = 0;
      let found = false;
      for (let j = i; j < lines.length; j += 1) {
        const segment = j === i ? maskLine(lines[j]).slice(openIndex) : maskLine(lines[j]);
        for (const ch of segment) {
          if (ch === "{") depth += 1;
          if (ch === "}") depth -= 1;
        }
        if (depth <= 0) {
          end = j;
          found = true;
          break;
        }
      }
      if (!found) end = i;
    } else {
      const next = lines[i + 1];
      if (next && next.trim() && indentOf(next) > indentOf(header)) {
        end = i + 1;
      }
    }

    loops.push({
      start: i,
      end,
      header,
      variable,
      bodyStart: i,
      bodyEnd: end,
    });
  }
  return loops;
}

export function findPythonLoops(lines: string[]): CodeLoop[] {
  const loops: CodeLoop[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const header = lines[i];
    const match = header.match(/^(\s*)(for|while)\s+(.+?):\s*(?:#.*)?$/);
    if (!match) continue;
    const baseIndent = indentOf(header);
    const variable = (() => {
      const forMatch = match[3].match(
        /^(?:const\s+)?([A-Za-z_][\w]*)\s+in\b/,
      );
      return forMatch ? forMatch[1] : "";
    })();

    let end = i;
    for (let j = i + 1; j < lines.length; j += 1) {
      const trimmed = lines[j].trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("#")) continue;
      if (indentOf(lines[j]) <= baseIndent) break;
      end = j;
    }

    loops.push({
      start: i,
      end,
      header,
      variable,
      bodyStart: i + 1,
      bodyEnd: end,
    });
  }
  return loops;
}

export function bodyLines(loop: CodeLoop, lines: string[]): string[] {
  return lines.slice(loop.bodyStart, loop.bodyEnd + 1);
}

export function bodyText(loop: CodeLoop, lines: string[]): string {
  return bodyLines(loop, lines).join("\n");
}

export function enclosingFunctionIsAsync(
  lines: string[],
  lineIndex: number,
): boolean {
  const start = Math.max(0, lineIndex - 80);
  for (let i = lineIndex; i >= start; i -= 1) {
    const line = lines[i];
    if (/\basync\s+(?:function\b|\(|[A-Za-z_$][\w$]*\s*\()/.test(line)) {
      return true;
    }
    if (/=\s*async\s*\(/.test(line) || /=\s*async\s+[A-Za-z_$]/.test(line)) {
      return true;
    }
    if (/\bfunction\b/.test(line) && !/\basync\b/.test(line)) {
      return false;
    }
  }
  return false;
}

export function snippetOf(
  lines: string[],
  startLine: number,
  endLine: number,
): string {
  const start = Math.max(0, startLine - 1);
  const end = Math.min(lines.length, endLine);
  return lines.slice(start, end).join("\n").trim();
}

export function hashId(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function normalizeMessage(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}