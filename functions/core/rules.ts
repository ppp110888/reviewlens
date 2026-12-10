import type {
  AgentId,
  Finding,
  InputFile,
  Language,
  Severity,
} from "./types.ts";
import type { CustomRuleConfig, ReviewConfig } from "./config.ts";
import { DEFAULT_CONFIG } from "./config.ts";
import {
  bodyLines,
  bodyText,
  detectLanguage,
  enclosingFunctionIsAsync,
  findJsLoops,
  findPythonLoops,
  hasIgnoreComment,
  indentOf,
  isTestPath,
  maskLine,
  maskCodeLines,
  snippetOf,
  toLines,
} from "./text.ts";

export interface RuleContext {
  file: InputFile;
  lines: string[];
  maskedLines: string[];
  language: Language;
  isTest: boolean;
  ignoreTokens: string[];
}

export interface RawFinding {
  line: number;
  endLine?: number;
  message: string;
  evidence: string;
  confidence?: number;
  severity?: Severity;
  patch?: string;
  meta?: Record<string, string>;
}

export interface Rule {
  id: string;
  agent: AgentId;
  category: string;
  severity: Severity;
  confidence: number;
  deterministic: boolean;
  title: string;
  languages: Language[];
  detect(ctx: RuleContext): RawFinding[];
  verify?(finding: RawFinding, ctx: RuleContext): string | null;
}

export interface Candidate {
  finding: Finding;
  rule: Rule;
  raw: RawFinding;
  ctx: RuleContext;
}

function lineFindings(
  lines: string[],
  pattern: RegExp,
  build: (match: RegExpMatchArray, index: number, line: string) => RawFinding | null,
): RawFinding[] {
  const out: RawFinding[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(pattern);
    if (!match) continue;
    const finding = build(match, i, lines[i]);
    if (finding) out.push(finding);
  }
  return out;
}

function codeFindings(
  ctx: RuleContext,
  pattern: RegExp,
  build: (
    match: RegExpMatchArray,
    index: number,
    line: string,
    masked: string,
  ) => RawFinding | null,
): RawFinding[] {
  const out: RawFinding[] = [];
  for (let i = 0; i < ctx.lines.length; i += 1) {
    const masked = ctx.maskedLines[i];
    const match = masked.match(pattern);
    if (!match) continue;
    const finding = build(match, i, ctx.lines[i], masked);
    if (finding) out.push(finding);
  }
  return out;
}

function findBlockEnd(
  lines: string[],
  startLine: number,
  openIndex: number,
): number {
  let depth = 0;
  for (let j = startLine; j < lines.length; j += 1) {
    const segment = j === startLine
      ? maskLine(lines[j]).slice(openIndex)
      : maskLine(lines[j]);
    for (const ch of segment) {
      if (ch === "{") depth += 1;
      if (ch === "}") depth -= 1;
    }
    if (depth <= 0) return j;
  }
  return -1;
}

function blockBody(
  lines: string[],
  openLine: number,
  closeLine: number,
  openIndex: number,
): string {
  const head = lines[openLine].slice(openIndex + 1);
  const body = [head, ...lines.slice(openLine + 1, closeLine)].join("\n");
  const lastBrace = body.lastIndexOf("}");
  return lastBrace >= 0 ? body.slice(0, lastBrace) : body;
}

function stripComments(value: string): string {
  return value
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\n)\s*\/\/.*(?=\n|$)/g, "")
    .trim();
}

const consoleLog: Rule = {
  id: "style/console-log",
  agent: "style",
  category: "规范",
  severity: "suggestion",
  confidence: 0.74,
  deterministic: true,
  title: "提交了调试日志",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    return codeFindings(
      ctx,
      /\bconsole\.(log|debug)\s*\(/,
      (match, index) => ({
        line: index + 1,
        message: `提交了 console.${match[1]}，生产环境会污染日志和输出。`,
        evidence: `命中 console.${match[1]}( 调用`,
        meta: { call: match[1] },
      }),
    );
  },
  verify(finding, ctx) {
    if (ctx.isTest) return "测试/基准文件允许调试输出";
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const looseEquality: Rule = {
  id: "style/loose-equality",
  agent: "style",
  category: "规范",
  severity: "suggestion",
  confidence: 0.68,
  deterministic: true,
  title: "使用了宽松相等",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    return codeFindings(
      ctx,
      /(^|[^=!<>])([=!]=)(?!=)/,
      (match, index, line) => {
        const after = line.slice((match.index ?? 0) + match[0].length);
        return {
          line: index + 1,
          message: `使用了 ${match[2]}，可能触发隐式类型转换。`,
          evidence: `操作符 ${match[2]}，右侧表达式为 ${after.trim() || "空"}`,
          meta: { after: after.trim() },
        };
      },
    );
  },
  verify(finding, ctx) {
    const after = finding.meta?.after ?? "";
    if (/^(null|undefined)\b/.test(after)) {
      return "与 null/undefined 比较时宽松相等是常见写法";
    }
    const line = ctx.lines[finding.line - 1] ?? "";
    if (/typeof\s+[^=!<>]*$/.test(line.slice(0, line.indexOf("==")))) {
      return "typeof 比较的惯用写法";
    }
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const varDeclaration: Rule = {
  id: "style/var-declaration",
  agent: "style",
  category: "规范",
  severity: "suggestion",
  confidence: 0.82,
  deterministic: true,
  title: "使用 var 声明",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    return codeFindings(
      ctx,
      /\bvar\s+([A-Za-z_$][\w$]*)/,
      (match, index) => ({
        line: index + 1,
        message: `var ${match[1]} 存在变量提升和函数作用域问题，建议 const/let。`,
        evidence: "命中 var 声明",
      }),
    );
  },
  verify(finding, ctx) {
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const todoComment: Rule = {
  id: "style/todo-comment",
  agent: "style",
  category: "规范",
  severity: "nit",
  confidence: 0.56,
  deterministic: true,
  title: "遗留 TODO/FIXME",
  languages: ["javascript", "typescript", "python"],
  detect(ctx) {
    return lineFindings(
      ctx.lines,
      /\b(TODO|FIXME)\b/,
      (match, index) => ({
        line: index + 1,
        message: `代码中仍有 ${match[1]}，确认是否可以随本次改动关闭。`,
        evidence: `命中 ${match[1]} 注释`,
      }),
    );
  },
};

const emptyCatch: Rule = {
  id: "logic/empty-catch",
  agent: "logic",
  category: "逻辑",
  severity: "blocking",
  confidence: 0.9,
  deterministic: true,
  title: "catch 块为空",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    const out: RawFinding[] = [];
    for (let i = 0; i < ctx.lines.length; i += 1) {
      const line = ctx.lines[i];
      const match = line.match(/\bcatch\s*(?:\([^)]*\))?\s*\{/);
      if (!match) continue;
      const openIndex = line.indexOf("{", match.index ?? 0);
      const closeLine = findBlockEnd(ctx.lines, i, openIndex);
      if (closeLine < 0) continue;
      const rawBody = blockBody(ctx.lines, i, closeLine, openIndex);
      if (stripComments(rawBody) !== "") continue;
      out.push({
        line: i + 1,
        endLine: closeLine + 1,
        message: "catch 块为空，异常被静默吞掉，线上问题会失去线索。",
        evidence: "catch 块内没有可执行语句",
        meta: { bodyComment: rawBody.trim() },
      });
    }
    return out;
  },
  verify(finding, ctx) {
    const comment = finding.meta?.bodyComment ?? "";
    if (/ignore|intentional|expected|best effort|允许/i.test(comment)) {
      return "注释说明该异常为预期行为";
    }
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const assignmentInCondition: Rule = {
  id: "logic/assignment-in-condition",
  agent: "logic",
  category: "逻辑",
  severity: "blocking",
  confidence: 0.86,
  deterministic: true,
  title: "条件表达式里赋值",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    return codeFindings(
      ctx,
      /\b(if|while)\s*\(([^)]*)\)/,
      (match, index, line) => {
        const cleaned = match[2].replace(/=>|===|!==|==|!=|<=|>=/g, "");
        if (!/(^|[^=<>!])=(?!=)/.test(cleaned)) return null;
        const original = line.match(/\b(if|while)\s*\(([^)]*)\)/);
        return {
          line: index + 1,
          message: "条件中使用了赋值 =，通常应为比较 ===。",
          evidence: `条件表达式：${(original?.[2] ?? match[2]).trim()}`,
        };
      },
    );
  },
  verify(finding, ctx) {
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const unhandledPromise: Rule = {
  id: "logic/unhandled-promise",
  agent: "logic",
  category: "逻辑",
  severity: "suggestion",
  confidence: 0.58,
  deterministic: false,
  title: "Promise 可能未处理",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    return lineFindings(
      ctx.lines,
      /^\s*(fetch|axios\.(?:get|post|put|delete))\s*\(/,
      (match, index, line) => {
        if (/\.then\s*\(|\.catch\s*\(|await\b|return\b|void\b/.test(line)) {
          return null;
        }
        return {
          line: index + 1,
          message: `${match[1]} 的 Promise 没有 await/return/catch，失败时可能变成 unhandled rejection。`,
          evidence: "表达式语句以异步调用开头，未见错误处理",
          severity: "suggestion",
        };
      },
    );
  },
  verify(finding, ctx) {
    const line = ctx.lines[finding.line - 1] ?? "";
    if (/\.then\s*\(|\.catch\s*\(|await\b|return\b|void\b/.test(line)) {
      return "当前行已处理 Promise";
    }
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const unsafeEval: Rule = {
  id: "logic/unsafe-eval",
  agent: "logic",
  category: "安全",
  severity: "blocking",
  confidence: 0.95,
  deterministic: true,
  title: "动态执行字符串",
  languages: ["javascript", "typescript", "python"],
  detect(ctx) {
    return codeFindings(
      ctx,
      /\b(?:eval|exec)\s*\(|\bnew\s+Function\s*\(/,
      (match, index) => ({
        line: index + 1,
        message: "eval/exec/new Function 会执行动态字符串，存在代码注入风险。",
        evidence: "命中动态代码执行调用",
      }),
    );
  },
  verify(finding, ctx) {
    const line = ctx.lines[finding.line - 1] ?? "";
    if (
      /\.exec\s*\(/.test(line) &&
      !/\beval\s*\(|\bnew\s+Function\s*\(/.test(line)
    ) {
      return "RegExp.exec 不属于动态代码执行";
    }
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const rawSqlJs: Rule = {
  id: "logic/raw-sql",
  agent: "logic",
  category: "安全",
  severity: "blocking",
  confidence: 0.88,
  deterministic: true,
  title: "SQL 字符串拼接/插值",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    const template = lineFindings(
      ctx.lines,
      /(?:execute|query|raw|exec)\s*\(\s*`[^`]*\$\{/,
      (_match, index) => ({
        line: index + 1,
        message: "SQL 语句包含模板插值，存在注入风险，请改用参数化查询。",
        evidence: "SQL 调用参数中出现 ${} 插值",
      }),
    );
    const concatenated = lineFindings(
      ctx.lines,
      /(?:execute|query|raw|exec)\s*\([^;]*\b(?:select|insert|update|delete)\b[^;]*["']\s*\+\s*[A-Za-z_$]/i,
      (_match, index) => ({
        line: index + 1,
        message: "SQL 语句由字符串拼接变量而成，存在注入风险，请改用参数化查询。",
        evidence: "SQL 调用参数中出现字符串 + 变量拼接",
      }),
    );
    return [...template, ...concatenated];
  },
  verify(finding, ctx) {
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const hardcodedSecret: Rule = {
  id: "logic/hardcoded-secret",
  agent: "logic",
  category: "安全",
  severity: "suggestion",
  confidence: 0.76,
  deterministic: false,
  title: "疑似硬编码凭据",
  languages: ["javascript", "typescript", "python"],
  detect(ctx) {
    return lineFindings(
      ctx.lines,
      /\b(api[_-]?key|secret|token|password|passwd)\b\s*[:=]\s*["'][^"']{8,}["']/i,
      (match, index) => ({
        line: index + 1,
        message: `${match[1]} 看起来是硬编码凭据，建议移到环境变量或密钥管理。`,
        evidence: "变量名含凭据语义，且赋值为字符串字面量",
      }),
    );
  },
  verify(finding, ctx) {
    if (ctx.isTest) return "测试文件中的固定凭据不作为生产问题";
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const nPlusOneJs: Rule = {
  id: "perf/n-plus-one",
  agent: "perf",
  category: "性能",
  severity: "blocking",
  confidence: 0.86,
  deterministic: true,
  title: "循环内逐条查询",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    const out: RawFinding[] = [];
    for (const loop of findJsLoops(ctx.lines)) {
      for (let j = loop.bodyStart; j <= loop.bodyEnd; j += 1) {
        let line = ctx.maskedLines[j] ?? "";
        if (j === loop.start) {
          const close = line.indexOf(")");
          line = close >= 0 ? line.slice(close + 1) : line;
        }
        const match = line.match(
          /\b(query|findOne|findUnique|findFirst|findMany|fetch|axios\.(?:get|post|put|delete))\s*\(/,
        );
        if (!match) continue;
        const parallel = /Promise\.all/.test(bodyText(loop, ctx.lines));
        out.push({
          line: j + 1,
          endLine: loop.end + 1,
          message: `${loop.variable ? `循环变量 ${loop.variable} ` : ""}驱动了 ${match[1]} 调用，数据量上来会退化成 N+1。`,
          evidence: `循环体（第 ${loop.start + 1}-${loop.end + 1} 行）内出现 ${match[1]}( 调用`,
          severity: parallel ? "suggestion" : "blocking",
          meta: { loopVar: loop.variable, parallel: String(parallel) },
        });
      }
    }
    return out;
  },
  verify(finding, ctx) {
    const loopVar = finding.meta?.loopVar ?? "";
    if (!loopVar) return null;
    const line = ctx.lines[finding.line - 1] ?? "";
    const nearby = ctx.lines
      .slice(Math.max(0, finding.line - 3), finding.line + 1)
      .join("\n");
    if (!nearby.includes(loopVar) && !line.includes(loopVar)) {
      return "循环变量没有进入查询参数，更像固定查询";
    }
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const concatInLoop: Rule = {
  id: "perf/string-concat-in-loop",
  agent: "perf",
  category: "性能",
  severity: "suggestion",
  confidence: 0.7,
  deterministic: true,
  title: "循环内字符串拼接",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    const out: RawFinding[] = [];
    for (const loop of findJsLoops(ctx.lines)) {
      for (let j = loop.bodyStart; j <= loop.bodyEnd; j += 1) {
        const line = ctx.maskedLines[j] ?? "";
        if (
          !/\w+\s*\+=\s*(?:["'`]|String\()/.test(line) &&
          !/\.concat\s*\(/.test(line)
        ) {
          continue;
        }
        out.push({
          line: j + 1,
          endLine: loop.end + 1,
          message: "循环内反复拼接字符串会产生大量中间对象，建议收集后 join。",
          evidence: "循环体内命中 += 字符串或 .concat(",
        });
      }
    }
    return out;
  },
};

const syncIoInAsync: Rule = {
  id: "perf/sync-io-in-async",
  agent: "perf",
  category: "性能",
  severity: "suggestion",
  confidence: 0.8,
  deterministic: true,
  title: "async 中使用同步 IO",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    return lineFindings(
      ctx.lines,
      /\b(readFileSync|writeFileSync|appendFileSync|execSync|spawnSync|readdirSync|statSync)\s*\(/,
      (match, index) => ({
        line: index + 1,
        message: `${match[1]} 会阻塞事件循环，async 流程里应使用异步版本。`,
        evidence: `命中同步 API ${match[1]}(`,
      }),
    );
  },
  verify(finding, ctx) {
    if (!enclosingFunctionIsAsync(ctx.lines, finding.line - 1)) {
      return "不在 async 函数内，不构成本规则关注的问题";
    }
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const linearSearchInLoop: Rule = {
  id: "perf/linear-search-in-loop",
  agent: "perf",
  category: "性能",
  severity: "suggestion",
  confidence: 0.66,
  deterministic: true,
  title: "循环内线性查找",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    const out: RawFinding[] = [];
    for (const loop of findJsLoops(ctx.lines)) {
      for (let j = loop.bodyStart; j <= loop.bodyEnd; j += 1) {
        const line = ctx.maskedLines[j] ?? "";
        const match = line.match(/\.(includes|indexOf)\s*\(([^)]*)\)/);
        if (!match) continue;
        out.push({
          line: j + 1,
          endLine: loop.end + 1,
          message: "循环内对数组做 includes/indexOf，数据量大时会退化成 O(n²)。",
          evidence: `循环体内命中 .${match[1]}(，参数为 ${match[2].trim()}`,
          meta: { loopVar: loop.variable, arg: match[2] },
        });
      }
    }
    return out;
  },
  verify(finding, ctx) {
    const loopVar = finding.meta?.loopVar ?? "";
    const arg = finding.meta?.arg ?? "";
    if (loopVar && !arg.includes(loopVar)) {
      return "查找参数与循环变量无关，暂不构成 O(n²)";
    }
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const regexInLoop: Rule = {
  id: "perf/regex-in-loop",
  agent: "perf",
  category: "性能",
  severity: "suggestion",
  confidence: 0.66,
  deterministic: true,
  title: "循环内构造正则",
  languages: ["javascript", "typescript"],
  detect(ctx) {
    const out: RawFinding[] = [];
    for (const loop of findJsLoops(ctx.lines)) {
      for (let j = loop.bodyStart; j <= loop.bodyEnd; j += 1) {
        if (!/new\s+RegExp\s*\(/.test(ctx.maskedLines[j] ?? "")) continue;
        out.push({
          line: j + 1,
          endLine: loop.end + 1,
          message: "循环内重复构造 RegExp，建议提到循环外复用。",
          evidence: "循环体内命中 new RegExp(",
        });
      }
    }
    return out;
  },
};

const pyExceptPass: Rule = {
  id: "py/except-pass",
  agent: "logic",
  category: "逻辑",
  severity: "blocking",
  confidence: 0.9,
  deterministic: true,
  title: "except 块只有 pass",
  languages: ["python"],
  detect(ctx) {
    const out: RawFinding[] = [];
    for (let i = 0; i < ctx.lines.length; i += 1) {
      const line = ctx.lines[i];
      const sameLine = line.match(/^(\s*)except\b.*:\s*pass\s*(?:#.*)?$/);
      if (sameLine) {
        out.push({
          line: i + 1,
          message: "except 块只有 pass，异常被静默吞掉。",
          evidence: "命中 except ...: pass",
        });
        continue;
      }
      const header = line.match(/^(\s*)except\b[^:]*:\s*(?:#.*)?$/);
      if (!header) continue;
      const baseIndent = indentOf(line);
      let j = i + 1;
      while (j < ctx.lines.length && !ctx.lines[j].trim()) j += 1;
      if (j >= ctx.lines.length) continue;
      if (ctx.lines[j].trim() !== "pass" || indentOf(ctx.lines[j]) <= baseIndent) {
        continue;
      }
      const after = j + 1;
      let k = after;
      while (k < ctx.lines.length && !ctx.lines[k].trim()) k += 1;
      if (k < ctx.lines.length && indentOf(ctx.lines[k]) > baseIndent) continue;
      out.push({
        line: i + 1,
        endLine: j + 1,
        message: "except 块只有 pass，异常被静默吞掉。",
        evidence: "except 块内唯一语句是 pass",
      });
    }
    return out;
  },
  verify(finding, ctx) {
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const pyBareExcept: Rule = {
  id: "py/bare-except",
  agent: "logic",
  category: "规范",
  severity: "suggestion",
  confidence: 0.7,
  deterministic: true,
  title: "裸 except",
  languages: ["python"],
  detect(ctx) {
    return lineFindings(
      ctx.lines,
      /^\s*except\s*:/,
      (_match, index) => ({
        line: index + 1,
        message: "裸 except 会捕获包括 KeyboardInterrupt 在内的所有异常，建议指定类型。",
        evidence: "命中 except: 无异常类型",
      }),
    );
  },
};

const pyEqNone: Rule = {
  id: "py/eq-none",
  agent: "style",
  category: "规范",
  severity: "suggestion",
  confidence: 0.75,
  deterministic: true,
  title: "用 == 比较 None",
  languages: ["python"],
  detect(ctx) {
    return lineFindings(
      ctx.lines,
      /(?:==|!=)\s*None\b/,
      (match, index) => ({
        line: index + 1,
        message: "比较 None 应使用 is / is not。",
        evidence: `命中 ${match[0]}`,
      }),
    );
  },
};

const pyRawSql: Rule = {
  id: "py/raw-sql",
  agent: "logic",
  category: "安全",
  severity: "blocking",
  confidence: 0.88,
  deterministic: true,
  title: "SQL 字符串插值",
  languages: ["python"],
  detect(ctx) {
    return lineFindings(
      ctx.lines,
      /execute\s*\(\s*f["']|execute\s*\([^)]*\.format\s*\(|execute\s*\([^)]*%\s*\(/,
      (_match, index) => ({
        line: index + 1,
        message: "SQL 使用 f-string/format/百分号插值，存在注入风险，请使用参数化查询。",
        evidence: "execute() 参数包含字符串插值",
      }),
    );
  },
};

const pyNPlusOne: Rule = {
  id: "py/n-plus-one",
  agent: "perf",
  category: "性能",
  severity: "blocking",
  confidence: 0.84,
  deterministic: true,
  title: "循环内逐条请求/查询",
  languages: ["python"],
  detect(ctx) {
    const out: RawFinding[] = [];
    for (const loop of findPythonLoops(ctx.lines)) {
      for (let j = loop.bodyStart; j <= loop.bodyEnd; j += 1) {
        const line = ctx.lines[j] ?? "";
        const match = line.match(
          /(requests\.(?:get|post|put|delete)|session\.(?:get|post)|\.query\s*\(|\.filter\s*\(|\.find\s*\()/,
        );
        if (!match) continue;
        out.push({
          line: j + 1,
          endLine: loop.end + 1,
          message: `循环内调用 ${match[1]}，数据量上来会退化成 N+1。`,
          evidence: `循环体（第 ${loop.start + 1}-${loop.end + 1} 行）内出现 ${match[1]} 调用`,
          meta: { loopVar: loop.variable },
        });
      }
    }
    return out;
  },
  verify(finding, ctx) {
    const loopVar = finding.meta?.loopVar ?? "";
    if (!loopVar) return null;
    const line = ctx.lines[finding.line - 1] ?? "";
    if (!line.includes(loopVar)) {
      return "循环变量没有进入查询参数，更像固定查询";
    }
    if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) return "作者显式忽略";
    return null;
  },
};

const pyMutableDefault: Rule = {
  id: "py/mutable-default",
  agent: "logic",
  category: "逻辑",
  severity: "suggestion",
  confidence: 0.72,
  deterministic: true,
  title: "可变对象作为默认参数",
  languages: ["python"],
  detect(ctx) {
    return lineFindings(
      ctx.lines,
      /def\s+\w+\s*\([^)]*=\s*(\[\]|\{\})/,
      (match, index) => ({
        line: index + 1,
        message: `默认参数使用 ${match[1]} 会在多次调用间共享，建议改为 None 再初始化。`,
        evidence: "函数签名中包含可变默认值",
      }),
    );
  },
};

const pyOpenWithoutWith: Rule = {
  id: "py/open-without-with",
  agent: "perf",
  category: "资源",
  severity: "suggestion",
  confidence: 0.6,
  deterministic: false,
  title: "open 未使用 with",
  languages: ["python"],
  detect(ctx) {
    return lineFindings(
      ctx.lines,
      /=\s*open\s*\(/,
      (_match, index, line) => {
        if (/^\s*with\b/.test(line)) return null;
        return {
          line: index + 1,
          message: "open() 未使用 with，异常路径下文件句柄可能泄漏。",
          evidence: "赋值表达式直接调用 open(",
        };
      },
    );
  },
};

export const RULES: Rule[] = [
  consoleLog,
  looseEquality,
  varDeclaration,
  todoComment,
  emptyCatch,
  assignmentInCondition,
  unhandledPromise,
  unsafeEval,
  rawSqlJs,
  hardcodedSecret,
  nPlusOneJs,
  concatInLoop,
  syncIoInAsync,
  linearSearchInLoop,
  regexInLoop,
  pyExceptPass,
  pyBareExcept,
  pyEqNone,
  pyRawSql,
  pyNPlusOne,
  pyMutableDefault,
  pyOpenWithoutWith,
];

function compileCustomRule(config: CustomRuleConfig): Rule {
  const pattern = new RegExp(config.pattern, config.flags);
  return {
    id: config.id,
    agent: config.agent,
    category: config.category,
    severity: config.severity,
    confidence: config.confidence,
    deterministic: true,
    title: config.title,
    languages: config.languages,
    detect(ctx) {
      if (config.skipTests && ctx.isTest) return [];
      return codeFindings(ctx, pattern, (match, index, line) => ({
        line: index + 1,
        message: config.message,
        evidence: `${config.evidence}：${line.trim().slice(0, 120)}`,
      }));
    },
    verify(finding, ctx) {
      if (hasIgnoreComment(ctx.lines, finding.line - 1, ctx.ignoreTokens)) {
        return "作者显式忽略";
      }
      return null;
    },
  };
}

export function rulesFor(
  agent: AgentId,
  language: Language,
  config: ReviewConfig = DEFAULT_CONFIG,
): Rule[] {
  const disabled = new Set(config.disabledRules);
  const builtin = RULES.filter(
    (rule) =>
      rule.agent === agent &&
      rule.languages.includes(language) &&
      !disabled.has(rule.id),
  );
  const custom = config.customRules
    .filter(
      (rule) =>
        rule.agent === agent &&
        rule.languages.includes(language) &&
        !disabled.has(rule.id),
    )
    .map(compileCustomRule);
  return [...builtin, ...custom];
}

export interface RuleDescriptor {
  id: string;
  agent: AgentId;
  category: string;
  title: string;
  severity: Severity;
  confidence: number;
  languages: Language[];
}

export function ruleCatalog(config: ReviewConfig = DEFAULT_CONFIG): RuleDescriptor[] {
  const disabled = new Set(config.disabledRules);
  return [
    ...RULES.map((rule) => ({
      id: rule.id,
      agent: rule.agent,
      category: rule.category,
      title: rule.title,
      severity: config.severityOverrides[rule.id] ?? rule.severity,
      confidence: config.confidenceOverrides[rule.id] ?? rule.confidence,
      languages: rule.languages,
    })),
    ...config.customRules.map((rule) => ({
      id: rule.id,
      agent: rule.agent,
      category: rule.category,
      title: rule.title,
      severity: rule.severity,
      confidence: rule.confidence,
      languages: rule.languages,
    })),
  ].filter((rule) => !disabled.has(rule.id));
}

export function makeContext(
  file: InputFile,
  config: ReviewConfig = DEFAULT_CONFIG,
): RuleContext | null {
  const language = detectLanguage(file.path);
  if (!language) return null;
  const lines = toLines(file.content);
  return {
    file,
    lines,
    maskedLines: maskCodeLines(lines),
    language,
    isTest: isTestPath(file.path),
    ignoreTokens: config.ignoreTokens,
  };
}

export function toFinding(
  rule: Rule,
  ctx: RuleContext,
  raw: RawFinding,
  config: ReviewConfig = DEFAULT_CONFIG,
): Finding {
  const endLine = Math.max(raw.line, raw.endLine ?? raw.line);
  return {
    id: `${rule.id}@${ctx.file.path}:${raw.line}`,
    ruleId: rule.id,
    agent: rule.agent,
    agents: [rule.agent],
    category: rule.category,
    severity: config.severityOverrides[rule.id] ?? raw.severity ?? rule.severity,
    confidence: config.confidenceOverrides[rule.id] ?? raw.confidence ?? rule.confidence,
    title: rule.title,
    message: raw.message,
    file: ctx.file.path,
    line: raw.line,
    endLine,
    snippet: raw.meta?.snippet ?? snippetOf(ctx.lines, raw.line, endLine),
    evidence: {
      type: raw.meta?.evidenceType === "dataflow" ? "dataflow" : "pattern",
      detail: raw.evidence,
    },
    patch: raw.patch,
  };
}

export function collectForAgent(
  agent: AgentId,
  files: InputFile[],
  config: ReviewConfig = DEFAULT_CONFIG,
): Candidate[] {
  const out: Candidate[] = [];
  for (const file of files) {
    const ctx = makeContext(file, config);
    if (!ctx) continue;
    const rules = rulesFor(agent, ctx.language, config);
    for (const rule of rules) {
      let raws: RawFinding[] = [];
      try {
        raws = rule.detect(ctx);
      } catch {
        raws = [];
      }
      for (const raw of raws) {
        out.push({ finding: toFinding(rule, ctx, raw, config), rule, raw, ctx });
      }
    }
  }
  return out;
}

export function unsupportedFiles(files: InputFile[]): string[] {
  return files.filter((file) => !detectLanguage(file.path)).map((file) => file.path);
}

export function countLines(files: InputFile[]): number {
  return files.reduce((sum, file) => sum + toLines(file.content).length, 0);
}

export { bodyLines };
