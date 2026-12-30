import { describe, expect, it } from "vitest";
import type { GraphRef, RefKind } from "../src/messages.js";
import { type RefNode, refTree } from "../src/web/pane/ref-tree.js";

const refs = (kind: RefKind, ...names: string[]): GraphRef[] =>
  names.map((name) => ({ kind, name, commit: `id-${name}` }));

/** 木を、字下げした行にする。 */
const lines = (nodes: readonly RefNode[], level = 0): string[] =>
  nodes.flatMap((node) => [
    `${"  ".repeat(level)}${node.label}${node.ref ? "" : ` (${node.count})`}`,
    ...lines(node.children, level + 1),
  ]);

describe("名前の木", () => {
  it("/ ごとにまとめ、まとまりを先に、数字は大きさの順に並べる", () => {
    const tree = refTree(
      refs("branch", "main", "feat/b10", "feat/b2", "feat/ui/x", "a"),
    );
    expect(lines(tree)).toEqual([
      "feat (3)",
      "  ui (1)",
      "    x",
      "  b2",
      "  b10",
      "a",
      "main",
    ]);
  });

  it("版のタグは、先頭の数字でまとめ、新しいものを上にする", () => {
    const tree = refTree(
      refs(
        "tag",
        "v0.2.0",
        "v0.10.0",
        "v1.0.0-rc.1",
        "v1.0.0",
        "v1",
        "app-v0.1.0",
        "nightly",
      ),
    );
    expect(lines(tree)).toEqual([
      "v1 (3)",
      "  v1.0.0",
      "  v1.0.0-rc.1",
      "  v1",
      "v0 (2)",
      "  v0.10.0",
      "  v0.2.0",
      "app-v0 (1)",
      "  app-v0.1.0",
      "nightly",
    ]);
  });

  it("/ のあるタグの中でも、版をまとめる", () => {
    expect(lines(refTree(refs("tag", "app/v1.0.0", "app/v1.1.0")))).toEqual([
      "app (2)",
      "  v1 (2)",
      "    v1.1.0",
      "    v1.0.0",
    ]);
  });

  it("ブランチの版は、まとめない", () => {
    expect(lines(refTree(refs("branch", "v1.0")))).toEqual(["v1.0"]);
  });
});
