// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SAMPLES } from "../src/web/catalog/samples.js";

const PANE = path.join(import.meta.dirname, "../src/web/pane");

describe("部品の見本", () => {
  it.each(SAMPLES)("$name を描ける", ({ create }) => {
    expect(create().childElementCount).toBeGreaterThan(0);
  });
});

describe("見た目の決まり", () => {
  it("角を丸めるのは、ボタンだけにする", () => {
    const rules = readdirSync(PANE)
      .filter((name) => name.endsWith(".css"))
      .flatMap(
        (name) =>
          readFileSync(path.join(PANE, name), "utf8").match(
            /[^{}]+\{[^{}]*border-radius[^{}]*\}/g,
          ) ?? [],
      );
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatch(/^\s*button \{/);
    expect(rules[0]).toContain("var(--tako-radius-button)");
  });
});
