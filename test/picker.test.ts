// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RepositoryChoice } from "../src/messages.js";
import { matchChoices } from "../src/web/pane/choices.js";
import { Picker } from "../src/web/pane/picker.js";

const CHOICES: RepositoryChoice[] = [
  {
    path: "/w/app",
    name: "app",
    worktree: false,
    group: "session",
    branch: "main",
  },
  {
    path: "/w/api",
    name: "api",
    worktree: false,
    group: "nearby",
    branch: "feat/login",
  },
  {
    path: "/x/old",
    name: "old",
    worktree: false,
    group: "recent",
    branch: null,
  },
];

afterEach(() => document.body.replaceChildren());

function start(load = async () => CHOICES) {
  const onPick = vi.fn();
  const picker = new Picker({ load, onPick });
  picker.show("app", "/w/app");
  document.body.append(picker.element);
  const button = picker.element.querySelector("button") as HTMLButtonElement;
  const input = picker.element.querySelector("input") as HTMLInputElement;
  const panel = picker.element.querySelector(".picker-panel") as HTMLElement;
  const options = () =>
    [...picker.element.querySelectorAll<HTMLElement>("[role=option]")].map(
      ({ title }) => title,
    );
  const type = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input"));
  };
  const press = (key: string) =>
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  return { onPick, button, input, panel, options, type, press };
}

describe("候補の絞り込み", () => {
  it("濁点を分けて保存した名前も、打った文字で見つかる", () => {
    const name = "プロジェクト".normalize("NFD");
    const choice: RepositoryChoice = {
      path: `/w/${name}`,
      name,
      worktree: false,
      group: "recent",
      branch: null,
    };
    expect(matchChoices([choice], "プロジェクト")).toEqual([choice]);
  });
});

describe("リポジトリの選択", () => {
  it("まとまりごとに並べ、開いているものに印を付ける", async () => {
    const { button, options, panel } = start();
    button.click();
    await vi.waitFor(() => expect(options()).toHaveLength(3));
    expect(options()).toEqual(["/w/app", "/x/old", "/w/api"]);
    expect(panel.querySelectorAll("[role=group]")).toHaveLength(3);
    expect(panel.querySelector<HTMLElement>("[aria-current=true]")?.title).toBe(
      "/w/app",
    );
  });

  it("名前、場所、ブランチの一部で絞り込み、Enter で開く", async () => {
    const { button, options, type, press, onPick, panel } = start();
    button.click();
    await vi.waitFor(() => expect(options()).toHaveLength(3));
    type("W LOGIN");
    expect(options()).toEqual(["/w/api"]);
    press("Enter");
    expect(onPick).toHaveBeenCalledWith("/w/api");
    expect(panel.hidden).toBe(true);
  });

  it("上下のキーは、端で反対の端へ回る", async () => {
    const { button, options, press, onPick } = start();
    button.click();
    await vi.waitFor(() => expect(options()).toHaveLength(3));
    press("ArrowUp");
    press("Enter");
    expect(onPick).toHaveBeenCalledWith("/w/api");
  });

  it("一覧にない絶対パスを、そのまま開ける", async () => {
    const { button, options, type, press, onPick } = start();
    button.click();
    await vi.waitFor(() => expect(options()).toHaveLength(3));
    type("/w");
    expect(options()[0]).toBe("/w");
    press("Enter");
    expect(onPick).toHaveBeenCalledWith("/w");
  });

  it("候補を読めなくても、絶対パスで開ける", async () => {
    const { button, type, press, onPick, panel } = start(() =>
      Promise.reject(new Error("down")),
    );
    button.click();
    await vi.waitFor(() =>
      expect(panel.querySelector(".hint")?.textContent).not.toBe(""),
    );
    type("/w/other");
    press("Enter");
    expect(onPick).toHaveBeenCalledWith("/w/other");
  });

  it("読んでいる間と、読めなかったあとは、打っても候補がないとは言わない", async () => {
    let fail = (_: Error) => {};
    const { button, type, panel } = start(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    const status = () => panel.querySelector(".hint")?.textContent;
    button.click();
    const loading = status();
    type("api");
    expect(status()).toBe(loading);
    fail(new Error("down"));
    await vi.waitFor(() => expect(status()).not.toBe(loading));
    const reason = status();
    type("ap");
    expect(status()).toBe(reason);
  });

  it("変換を確定する Enter では開かない", async () => {
    const { button, options, input, onPick } = start();
    button.click();
    await vi.waitFor(() => expect(options()).toHaveLength(3));
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
      }),
    );
    expect(onPick).not.toHaveBeenCalled();
  });

  it("Esc で閉じて、ボタンに戻る", async () => {
    const { button, press, panel } = start();
    button.click();
    press("Escape");
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(button);
  });
});
