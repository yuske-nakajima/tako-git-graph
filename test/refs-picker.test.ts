// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphRef, Head, RefKind } from "../src/messages.js";
import { RefPicker } from "../src/web/pane/ref-picker.js";

const refs = (kind: RefKind, ...names: string[]): GraphRef[] =>
  names.map((name) => ({ kind, name, commit: `id-${name}` }));

const on = (branch: string | null): Head => ({
  commit: "0123456789abcdef",
  branch,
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
  picker.set(ALL, on(branch), null);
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

describe("ブランチとタグの一覧", () => {
  it("今のブランチに印を付けて一番上に出し、まとまりは閉じておく", () => {
    const { names, items } = start();
    expect(names()).toEqual([
      "All branches",
      "main",
      "feat",
      "fix",
      "origin",
      "v0",
    ]);
    expect(items().map((item) => item.getAttribute("aria-current"))).toEqual([
      null,
      "true",
      null,
      null,
      null,
      null,
    ]);
  });

  it("/ を含む今のブランチを、まとまりに隠さない", () => {
    expect(start("feat/ui").names()).toEqual([
      "All branches",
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

  it("まとまりを押すと開け閉めし、名前を押すとそのブランチを選ぶ", () => {
    const { items, names, onPick, panel } = start();
    items()[2]?.click();
    expect(names().slice(1, 5)).toEqual(["main", "feat", "api", "ui"]);
    expect(items()[2]?.getAttribute("aria-expanded")).toBe("true");
    items()[2]?.click();
    expect(names()).toHaveLength(6);
    expect(panel.hidden).toBe(false);
    items()[2]?.click();
    items()[3]?.click();
    expect(onPick).toHaveBeenCalledWith("branch:feat/api");
    expect(panel.hidden).toBe(true);
  });

  it("左右のキーで開け閉めし、上のまとまりへ戻る", () => {
    const { press, names, active } = start();
    press("ArrowDown");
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
    expect(onPick).toHaveBeenCalledWith("tag:v0.1.0");
  });

  it("検索では、Enter ですぐ選べるよう、最初の名前を選んでおく", () => {
    const { type, press, onPick } = start();
    type("api");
    press("Enter");
    expect(onPick).toHaveBeenCalledWith("branch:feat/api");
  });

  it("検索では、すべてのブランチより、当てはまる名前を先に選ぶ", () => {
    const { picker, type, press, onPick } = start();
    picker.set(refs("branch", "main", "feat/branch-graph"), on("main"), null);
    type("branch");
    press("Enter");
    expect(onPick).toHaveBeenCalledWith("branch:feat/branch-graph");
  });

  it("開いている間に増えても、開け閉めと選んだ項目を保つ", () => {
    const { picker, press, active, names } = start();
    press("ArrowDown");
    press("ArrowDown");
    press("ArrowRight");
    press("ArrowDown");
    press("ArrowDown");
    expect(active()).toBe("ui");
    picker.set([...ALL, ...refs("branch", "feat/new")], on("main"), null);
    expect(names()).toContain("new");
    expect(active()).toBe("ui");
  });

  it("同じ内容で読み直されたら、項目を作り直さない", () => {
    const { picker, items } = start();
    const before = items();
    picker.set(
      ALL.map((ref) => ({ ...ref })),
      on("main"),
      null,
    );
    expect(items().every((item, index) => item === before[index])).toBe(true);
  });

  it("開いている間に増えても、見ている位置を動かさない", () => {
    const reveal = vi.fn();
    Element.prototype.scrollIntoView = reveal;
    const { picker, panel, names, press } = start();
    const list = panel.querySelector(".picker-list") as HTMLElement;
    list.scrollTop = 120;
    reveal.mockClear();
    picker.set([...ALL, ...refs("branch", "new")], on("main"), null);
    expect(names()).toContain("new");
    expect(list.scrollTop).toBe(120);
    expect(reveal).not.toHaveBeenCalled();
    press("ArrowDown");
    expect(reveal).toHaveBeenCalled();
  });

  it("打った名前と同じもの、その名前で終わるもの、始まるものの順に選ぶ", () => {
    const { picker, type, press, onPick, button } = start("feat/ui");
    const pick = (text: string) => {
      type(text);
      press("Enter");
      button.click();
      return onPick.mock.lastCall?.[0];
    };
    picker.set(
      refs("branch", "fix/domain", "a/main", "main", "a/pre-login", "x/login"),
      on(null),
      null,
    );
    expect(pick("MAIN")).toBe("branch:main");
    expect(pick("login")).toBe("branch:x/login");
    expect(pick("x/log")).toBe("branch:x/login");
    expect(pick("dom")).toBe("branch:fix/domain");
  });

  it("選んでいた名前が消えたら、近くの項目を選んで見せる", () => {
    const reveal = vi.fn();
    Element.prototype.scrollIntoView = reveal;
    const { picker, press, active } = start();
    for (const key of [
      "ArrowDown",
      "ArrowDown",
      "ArrowRight",
      "ArrowDown",
      "ArrowDown",
    ])
      press(key);
    expect(active()).toBe("ui");
    reveal.mockClear();
    picker.set(
      ALL.filter(({ name }) => name !== "feat/ui"),
      on("main"),
      null,
    );
    expect(active()).toBe("fix");
    expect(reveal).toHaveBeenCalled();
  });

  it("当てはまるものがない間に増えたら、その名前を選ぶ", () => {
    const { picker, type, press, onPick } = start();
    type("new-api");
    picker.set(
      [...ALL, ...refs("remote", "origin/feat/new-api")],
      on("main"),
      null,
    );
    press("Enter");
    expect(onPick).toHaveBeenCalledWith("remote:origin/feat/new-api");
  });

  it("一番上の項目で、すべてのブランチに戻す", () => {
    const { items, onPick, type, names } = start();
    items()[0]?.click();
    expect(onPick).toHaveBeenCalledWith(null);
    type("all");
    expect(names()).toEqual(["All branches"]);
  });

  it("ボタンに、見ているグラフの名前を出す", () => {
    const { picker, button } = start("feat/ui");
    expect(button.textContent).toBe("All branches");
    picker.set(ALL, on("main"), "remote:origin/feat/ui");
    expect(button.textContent).toBe("origin/feat/ui");
    expect(button.title).toContain("origin/feat/ui");
    expect(button.getAttribute("aria-label")).toContain("origin/feat/ui");
  });

  it("開くと、見ているブランチのまとまりを開いて選んでおく", () => {
    const { picker, button, active } = start();
    for (const [key, name] of [
      ["branch:feat/api", "api"],
      ["tag:v0.1.0", "v0.1.0"],
    ] as const) {
      button.click();
      picker.set(ALL, on("main"), key);
      button.click();
      expect(active()).toBe(name);
    }
  });

  it("ブランチもタグもなければ、押せない", () => {
    const { picker, button, panel } = start();
    picker.set([], on(null), null);
    expect(button.disabled).toBe(true);
    expect(panel.hidden).toBe(true);
  });
});
