import { readFileSync } from "node:fs";
import { reviewFiles } from "../functions/core/review.ts";
import { summaryMarkdown } from "../functions/core/render.ts";
import type { InputFile } from "../functions/core/types.ts";
import { loadLocalConfig } from "./config.ts";
import { createSemanticReviewer } from "./llm.ts";

interface CliOptions {
  paths: string[];
  format: "markdown" | "json";
  maxInline?: number;
  maxNits?: number;
  semantic: boolean;
  exitCode: boolean;
  configPath?: string;
  noConfig: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    paths: [],
    format: "markdown",
    semantic: true,
    exitCode: false,
    noConfig: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--format") {
      const value = argv[++i];
      if (value !== "json" && value !== "markdown") {
        throw new Error("--format 只支持 json 或 markdown");
      }
      options.format = value;
    } else if (arg === "--max-inline") {
      options.maxInline = Number(argv[++i]);
    } else if (arg === "--max-nits") {
      options.maxNits = Number(argv[++i]);
    } else if (arg === "--config") {
      options.configPath = argv[++i];
    } else if (arg === "--no-config") {
      options.noConfig = true;
    } else if (arg === "--no-semantic") {
      options.semantic = false;
    } else if (arg === "--exit-code") {
      options.exitCode = true;
    } else if (arg.startsWith("--")) {
      throw new Error(`未知参数 ${arg}`);
    } else {
      options.paths.push(arg);
    }
  }
  if (options.paths.length === 0) {
    throw new Error(
      "用法: tsx scripts/review.ts [--format json|markdown] [--config 文件] [--no-config] [--max-inline N] [--max-nits N] [--no-semantic] [--exit-code] <文件...>",
    );
  }
  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const files: InputFile[] = options.paths.map((path) => ({
    path,
    content: readFileSync(path, "utf8"),
  }));

  const result = await reviewFiles(files, {
    semanticReviewer: options.semantic ? createSemanticReviewer() : undefined,
    maxInline: options.maxInline,
    maxNits: options.maxNits,
    config: options.noConfig
      ? undefined
      : loadLocalConfig(options.configPath) ?? undefined,
  });

  if (options.format === "json") {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`${summaryMarkdown(result)}\n`);
  }

  if (options.exitCode && result.summary.blocking > 0) {
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
