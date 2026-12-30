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
  picker.set(ALL, on(branch));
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
    picker.set([...ALL, ...refs("branch", "feat/new")], on("main"));
    expect(names()).toContain("new");
    expect(active()).toBe("ui");
  });

  it("同じ内容で読み直されたら、項目を作り直さない", () => {
    const { picker, items } = start();
    const before = items();
    picker.set(
      ALL.map((ref) => ({ ...ref })),
      on("main"),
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
    picker.set([...ALL, ...refs("branch", "new")], on("main"));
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
    );
    expect(pick("MAIN")).toBe("id-main");
    expect(pick("login")).toBe("id-x/login");
    expect(pick("x/log")).toBe("id-x/login");
    expect(pick("dom")).toBe("id-fix/domain");
  });

  it("選んでいた名前が消えたら、近くの項目を選んで見せる", () => {
    const reveal = vi.fn();
    Element.prototype.scrollIntoView = reveal;
    const { picker, press, active } = start();
    for (const key of ["ArrowDown", "ArrowRight", "ArrowDown", "ArrowDown"])
      press(key);
    expect(active()).toBe("ui");
    reveal.mockClear();
    picker.set(
      ALL.filter(({ name }) => name !== "feat/ui"),
      on("main"),
    );
    expect(active()).toBe("fix");
    expect(reveal).toHaveBeenCalled();
  });

  it("当てはまるものがない間に増えたら、その名前を選ぶ", () => {
    const { picker, type, press, onPick } = start();
    type("new-api");
    picker.set([...ALL, ...refs("remote", "origin/feat/new-api")], on("main"));
    press("Enter");
    expect(onPick).toHaveBeenCalledWith("id-origin/feat/new-api");
  });

  it("ボタンに、今のブランチを出す", () => {
    const { picker, button } = start("feat/ui");
    expect(button.textContent).toBe("feat/ui");
    expect(button.title).toContain("feat/ui");
    expect(button.getAttribute("aria-label")).toContain("feat/ui");
    // 名前の一覧が同じでも、切り替えに追いつく
    picker.set(ALL, on("main"));
    expect(button.textContent).toBe("main");
    picker.set(ALL, on(null));
    expect(button.textContent).toBe("01234567");
    picker.set([], null);
    expect(button.textContent).toBe("Go to");
  });

  it("移る先がなければ、押せない", () => {
    const { picker, button, panel } = start();
    picker.set([], on(null));
    expect(button.disabled).toBe(true);
    expect(panel.hidden).toBe(true);
  });
});
