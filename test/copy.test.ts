// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile } from "../src/messages.js";
import {
  commitCopies,
  fileCopies,
  lineCopies,
  rangeCopies,
} from "../src/web/pane/copies.js";
import { contentOf, lineAt, renderDiff } from "../src/web/pane/diff.js";
import { showCopyMenu } from "../src/web/pane/menu.js";

const [OLD, NEW] = ["a".repeat(40), "b".repeat(40)];
const WEB = "https://github.com/alice/demo";
const SIDES = { old: OLD, new: NEW };
const file = (extra: Partial<ChangedFile> = {}): ChangedFile => ({
  path: "src/api.ts",
  from: null,
  status: "modified",
  added: 1,
  removed: 1,
  ...extra,
});
const texts = (items: { text: string }[]) => items.map(({ text }) => text);

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("コピーする内容", () => {
  it("コミットの、ハッシュ、メッセージ、付いている名前、リンク", () => {
    const refs = [
      { kind: "branch" as const, name: "main", commit: NEW },
      { kind: "tag" as const, name: "v1", commit: NEW },
      { kind: "tag" as const, name: "v0", commit: OLD },
    ];
    const items = commitCopies({ id: NEW, message: "題\n\n本文\n" }, refs, WEB);
    expect(texts(items)).toEqual([
      NEW,
      "bbbbbbbb",
      "題\n\n本文",
      "main",
      "v1",
      `${WEB}/commit/${NEW}`,
    ]);
  });

  it("範囲", () => {
    expect(texts(rangeCopies(OLD, NEW, WEB))).toEqual([
      "aaaaaaaa..bbbbbbbb",
      `${OLD}..${NEW}`,
      `${WEB}/compare/${OLD}..${NEW}`,
    ]);
  });

  it("GitHub でなければ、リンクを出さない", () => {
    expect(texts(rangeCopies(OLD, NEW, null))).toHaveLength(2);
    expect(texts(fileCopies(file(), SIDES, null))).toEqual([
      "src/api.ts",
      "bbbbbbbb:src/api.ts",
    ]);
  });

  it("変更後の行は、変更後のコミットとパスを指す", () => {
    const moved = file({ from: "old name.ts", status: "renamed" });
    expect(
      texts(lineCopies(moved, { side: "new", from: 42, to: 50 }, SIDES, WEB)),
    ).toEqual([
      "bbbbbbbb:src/api.ts:42-50",
      `${WEB}/blob/${NEW}/src/api.ts#L42-L50`,
    ]);
  });

  it("消した行は、変更前のコミットとパスを指す", () => {
    const moved = file({ from: "old name.ts", status: "renamed" });
    expect(
      texts(lineCopies(moved, { side: "old", from: 7, to: 7 }, SIDES, WEB)),
    ).toEqual([
      "aaaaaaaa:old name.ts:7",
      `${WEB}/blob/${OLD}/old%20name.ts#L7`,
    ]);
  });

  it("消したファイルは、消す前のコミットを指す", () => {
    const items = fileCopies(file({ status: "deleted" }), SIDES, WEB);
    expect(texts(items)).toEqual([
      "src/api.ts",
      "aaaaaaaa:src/api.ts",
      `${WEB}/blob/${OLD}/src/api.ts`,
    ]);
  });

  it("コミット前の行には、リビジョンもリンクも付けない", () => {
    const sides = { old: OLD, new: null };
    expect(
      texts(lineCopies(file(), { side: "new", from: 42, to: 42 }, sides, WEB)),
    ).toEqual(["src/api.ts:42"]);
    expect(texts(fileCopies(file(), sides, WEB))).toEqual(["src/api.ts"]);
  });

  it("Markdown の行は、整形しない表示へのリンクにする", () => {
    const items = lineCopies(
      file({ path: "README.md" }),
      { side: "new", from: 3, to: 3 },
      SIDES,
      WEB,
    );
    expect(texts(items).at(-1)).toBe(`${WEB}/blob/${NEW}/README.md?plain=1#L3`);
  });
});

describe("diff の行", () => {
  it("行の側と番号、印を除いた中身を返す", () => {
    const view = renderDiff("a.txt", {
      patch: "@@ -1,2 +1,2 @@\n same\n-old\n+new\n",
      truncated: false,
    });
    const rows = [...view.querySelectorAll(".line")];
    const found = rows.map((row) => lineAt(row));
    expect(found[0]).toBeNull();
    expect(found[2]).toMatchObject({ side: "old", from: 2 });
    expect(found[3]).toMatchObject({ side: "new", from: 2 });
    expect(
      contentOf({
        path: "a.txt",
        side: "new",
        from: 1,
        to: 2,
        lines: ["@@ -1,2 +1,2 @@", " same", "-old", "+new"],
      }),
    ).toBe("same\nnew");
  });
});

describe("コピーのメニュー", () => {
  const press = (key: string) =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true }),
    );
  const items = [
    { label: "A", text: "a" },
    { label: "B", text: "b" },
  ];

  it("キーボードで選んで写し、前にいたところへ戻る", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const before = document.createElement("button");
    document.body.append(before);
    before.focus();
    showCopyMenu([items, []], { x: 0, y: 0 });
    press("ArrowDown");
    press("Enter");
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("b"));
    expect(document.getElementById("menu")).toBeNull();
    expect(document.activeElement).toBe(before);
    await vi.waitFor(() =>
      expect(document.getElementById("copied")?.textContent).not.toBe(""),
    );
  });

  it("外を押すか Esc で閉じ、開き直しても 1 つしか出ない", () => {
    showCopyMenu([items], { x: 0, y: 0 });
    showCopyMenu([items], { x: 0, y: 0 });
    expect(document.querySelectorAll("#menu")).toHaveLength(1);
    press("Escape");
    expect(document.getElementById("menu")).toBeNull();
    showCopyMenu([items], { x: 0, y: 0 });
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(document.getElementById("menu")).toBeNull();
  });
});
