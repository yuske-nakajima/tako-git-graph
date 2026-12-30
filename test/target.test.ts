import { expect, it } from "vitest";
import { parseTarget } from "../src/target.js";

it.each([
  [{ commit: "abc" }],
  [{ commit: "abc", path: "a b.txt" }],
  [{ from: "a", commit: "b", repository: "/work/x" }],
  [{ branch: "feat/x" }],
  [{ path: "src/a.ts" }],
  [{ changes: true, path: "src/a.ts" }],
])("%j を読む", (target) => {
  expect(parseTarget(JSON.stringify(target))).toEqual(target);
});

it.each([
  "",
  "abc",
  "null",
  "[]",
  "{}",
  '{"commit":1}',
  '{"commit":""}',
  '{"from":"a"}',
  '{"from":"a","path":"b"}',
  '{"commit":"a","branch":"b"}',
  '{"repository":"/work"}',
])("%s を断る", (text) => {
  expect(parseTarget(text)).toBeNull();
});
