import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FEEDBACK_THRESHOLDS,
  summarizeFeedback,
  type FeedbackEntry,
} from "../functions/core/feedback.ts";
import { buildSuggestion, parseFeedbackFile } from "../scripts/feedback.ts";

function entries(
  ruleId: string,
  helpful: number,
  falsePositive: number,
): FeedbackEntry[] {
  return [
    ...Array.from({ length: helpful }, () => ({
      ruleId,
      verdict: "helpful" as const,
    })),
    ...Array.from({ length: falsePositive }, () => ({
      ruleId,
      verdict: "false_positive" as const,
    })),
  ];
}

test("没有反馈时只给出提示", () => {
  const suggestion = summarizeFeedback([]);
  assert.equal(suggestion.stats.length, 0);
  assert.deepEqual(suggestion.config, {
    disabledRules: [],
    severityOverrides: {},
  });
  assert.ok(suggestion.notes.some((note) => note.includes("没有可用的反馈数据")));
});

test("样本不足的规则不会被调整", () => {
  const suggestion = summarizeFeedback(entries("style/console-log", 0, 2), {
    "style/console-log": "blocking",
  });
  assert.equal(suggestion.stats[0]?.total, 2);
  assert.equal(suggestion.config.disabledRules.length, 0);
  assert.deepEqual(suggestion.config.severityOverrides, {});
  assert.ok(suggestion.notes.some((note) => note.includes("样本不足")));
});

test("精确率过低的规则建议关闭", () => {
  const suggestion = summarizeFeedback(entries("style/todo-comment", 1, 5), {
    "style/todo-comment": "nit",
  });
  assert.deepEqual(suggestion.config.disabledRules, ["style/todo-comment"]);
  assert.equal(suggestion.stats[0]?.precision, 0.167);
  assert.deepEqual(suggestion.config.severityOverrides, {});
});

test("阻塞规则精确率偏低时建议降级为建议", () => {
  const suggestion = summarizeFeedback(entries("logic/empty-catch", 2, 2), {
    "logic/empty-catch": "blocking",
  });
  assert.deepEqual(suggestion.config.disabledRules, []);
  assert.deepEqual(suggestion.config.severityOverrides, {
    "logic/empty-catch": "suggestion",
  });
});

test("非阻塞规则不会因为精确率偏低而降级", () => {
  const suggestion = summarizeFeedback(entries("style/console-log", 2, 2), {
    "style/console-log": "suggestion",
  });
  assert.deepEqual(suggestion.config.severityOverrides, {});
});

test("精确率达标时不做任何调整", () => {
  const suggestion = summarizeFeedback(entries("perf/n-plus-one", 9, 1), {
    "perf/n-plus-one": "blocking",
  });
  assert.equal(suggestion.stats[0]?.precision, 0.9);
  assert.deepEqual(suggestion.config, {
    disabledRules: [],
    severityOverrides: {},
  });
});

test("统计按规则 ID 排序并覆盖未知规则", () => {
  const suggestion = summarizeFeedback([
    ...entries("style/var-declaration", 1, 1),
    ...entries("custom/team-rule", 0, 4),
  ]);
  assert.deepEqual(
    suggestion.stats.map((stat) => stat.ruleId),
    ["custom/team-rule", "style/var-declaration"],
  );
  assert.ok(suggestion.config.disabledRules.includes("custom/team-rule"));
});

test("阈值低于样本下限时不产生建议", () => {
  assert.ok(FEEDBACK_THRESHOLDS.disableBelow < FEEDBACK_THRESHOLDS.downgradeBelow);
  const suggestion = summarizeFeedback(entries("logic/raw-sql", 0, 2), {
    "logic/raw-sql": "blocking",
  });
  assert.equal(suggestion.config.disabledRules.length, 0);
});

test("本地反馈文件解析会过滤非法条目", () => {
  const parsed = parseFeedbackFile(
    JSON.stringify({
      entries: [
        { ruleId: "style/console-log", verdict: "helpful" },
        { ruleId: "style/console-log", verdict: "false_positive" },
        { ruleId: "style/console-log", verdict: "maybe" },
        { verdict: "helpful" },
        null,
        "string",
      ],
    }),
  );
  assert.deepEqual(parsed, [
    { ruleId: "style/console-log", verdict: "helpful" },
    { ruleId: "style/console-log", verdict: "false_positive" },
  ]);
});

test("本地反馈文件支持顶层数组，非法 JSON 直接报错", () => {
  assert.equal(
    parseFeedbackFile(JSON.stringify([{ ruleId: "a/b", verdict: "helpful" }]))
      .length,
    1,
  );
  assert.throws(() => parseFeedbackFile("{"), /不是合法 JSON/);
  assert.throws(() => parseFeedbackFile('{"entries":{}}'), /entries 数组/);
});

test("CLI 建议使用规则内置严重度判断降级", () => {
  const suggestion = buildSuggestion(entries("logic/empty-catch", 2, 2));
  assert.deepEqual(suggestion.config.severityOverrides, {
    "logic/empty-catch": "suggestion",
  });
  const nonBlocking = buildSuggestion(entries("style/console-log", 2, 2));
  assert.deepEqual(nonBlocking.config.severityOverrides, {});
});
