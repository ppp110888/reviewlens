// Node 侧类型检查用的最小 Deno 声明：仅覆盖 functions/llm.ts 读取环境变量所需的 API。
// 运行时类型检查以 `deno check functions/index.ts` 为准。
declare const Deno: {
  env: { get(name: string): string | undefined };
};
