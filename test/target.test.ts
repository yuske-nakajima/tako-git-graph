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

it("印の属性と同じ、文字の changes も読む", () => {
  const text = '{"changes":"true","path":"src/a.ts"}';
  expect(parseTarget(text)).toEqual({ changes: true, path: "src/a.ts" });
});

it.each([
  '{"changes":"false","path":"a"}',
  '{"changes":1,"path":"a"}',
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
