import assert from "node:assert/strict";
import test from "node:test";
import { changedLinesFromPatch } from "../functions/core/diff.ts";

test("changedLinesFromPatch 提取可评论的新文件行号", () => {
  const patch = [
    "@@ -1,4 +1,4 @@",
    " const a = 1;",
    "-const b = 2;",
    "+const b = 3;",
    "+const c = 4;",
    " const d = 5;",
    "\\ No newline at end of file",
  ].join("\n");
  assert.deepEqual([...changedLinesFromPatch(patch)].sort((a, b) => a - b), [
    1,
    2,
    3,
    4,
  ]);
});

test("changedLinesFromPatch 支持多个 hunk 并忽略 hunk 之前的头部", () => {
  const patch = [
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -10,2 +10,2 @@",
    " a",
    "-b",
    "+c",
    "@@ -30,1 +31,2 @@",
    " d",
    "+e",
  ].join("\n");
  assert.deepEqual([...changedLinesFromPatch(patch)].sort((a, b) => a - b), [
    10,
    11,
    31,
    32,
  ]);
});

test("changedLinesFromPatch 对空 patch 返回空集合", () => {
  assert.equal(changedLinesFromPatch("").size, 0);
});
