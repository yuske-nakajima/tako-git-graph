// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphRef, RefKind } from "../src/messages.js";
import { RefPicker } from "../src/web/pane/ref-picker.js";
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

afterEach(() => document.body.replaceChildren());

const ALL = [
  ...refs("branch", "main", "feat/ui", "feat/api", "fix/a"),
  ...refs("remote", "origin/main", "origin/feat/ui"),
  ...refs("tag", "v0.1.0"),
];

function start(branch: string | null = "main") {
  const onPick = vi.fn();
  const picker = new RefPicker(onPick);
  picker.set(ALL, branch);
  document.body.append(picker.element);
  const button = picker.element.querySelector("button") as HTMLButtonElement;
  const input = picker.element.querySelector("input") as HTMLInputElement;
  const panel = picker.element.querySelector(".picker-panel") as HTMLElement;
  const items = () => [
    ...picker.element.querySelectorAll<HTMLElement>("[role=treeitem]"),
  ];
  const names = () =>
    items().map((item) => item.querySelector(".picker-name")?.textContent);
  const active = () =>
    panel.querySelector("[aria-selected=true] .picker-name")?.textContent;
  const press = (key: string) => {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const type = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input"));
  };
  button.click();
  return { picker, onPick, button, panel, items, names, active, press, type };
}

describe("移る先の一覧", () => {
  it("今のブランチに印を付けて一番上に出し、まとまりは閉じておく", () => {
    const { names, items } = start();
    expect(names()).toEqual(["main", "feat", "fix", "origin", "v0"]);
    expect(items().map((item) => item.getAttribute("aria-current"))).toEqual([
      "true",
      null,
      null,
      null,
      null,
    ]);
  });

  it("/ を含む今のブランチを、まとまりに隠さない", () => {
    expect(start("feat/ui").names()).toEqual([
      "feat/ui",
      "feat",
      "fix",
      "main",
      "origin",
      "v0",
    ]);
  });

  it("ブランチから離れていれば、印を付けない", () => {
    const { panel } = start(null);
    expect(panel.querySelector("[aria-current]")).toBeNull();
  });

  it("まとまりを押すと開け閉めし、名前を押すとそのコミットへ移る", () => {
    const { items, names, onPick, panel } = start();
    items()[1]?.click();
    expect(names().slice(0, 4)).toEqual(["main", "feat", "api", "ui"]);
    expect(items()[1]?.getAttribute("aria-expanded")).toBe("true");
    items()[1]?.click();
    expect(names()).toHaveLength(5);
    expect(panel.hidden).toBe(false);
    items()[1]?.click();
    items()[2]?.click();
    expect(onPick).toHaveBeenCalledWith("id-feat/api");
    expect(panel.hidden).toBe(true);
  });

  it("左右のキーで開け閉めし、上のまとまりへ戻る", () => {
    const { press, names, active } = start();
    press("ArrowDown");
    press("ArrowRight");
    expect(names()).toContain("api");
    expect(active()).toBe("feat");
    press("ArrowRight");
    expect(active()).toBe("api");
    press("ArrowDown");
    press("ArrowLeft");
    expect(active()).toBe("feat");
    press("ArrowLeft");
    expect(names()).not.toContain("api");
  });

  it("打った文字に当てはまるものだけを、開いて出す", () => {
    const { type, names, press, onPick } = start();
    type("FEAT ui");
    expect(names()).toEqual(["feat", "ui", "origin", "feat", "ui"]);
    // 打った文字の中を動けるようにする
    expect(press("ArrowLeft")).toBe(false);
    type("nothing");
    expect(names()).toEqual([]);
    type("v0.1");
    press("Enter");
    expect(onPick).toHaveBeenCalledWith("id-v0.1.0");
  });

  it("検索では、Enter ですぐ移れるよう、最初の名前を選んでおく", () => {
    const { type, press, onPick } = start();
    type("api");
    press("Enter");
    expect(onPick).toHaveBeenCalledWith("id-feat/api");
  });

  it("開いている間に増えても、開け閉めと選んだ項目を保つ", () => {
    const { picker, press, active, names } = start();
    press("ArrowDown");
    press("ArrowRight");
    press("ArrowDown");
    press("ArrowDown");
    expect(active()).toBe("ui");
    picker.set([...ALL, ...refs("branch", "feat/new")], "main");
    expect(names()).toContain("new");
    expect(active()).toBe("ui");
  });

  it("移る先がなければ、押せない", () => {
    const { picker, button, panel } = start();
    picker.set([], null);
    expect(button.disabled).toBe(true);
    expect(panel.hidden).toBe(true);
  });
});
