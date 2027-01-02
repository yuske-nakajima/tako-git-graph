// @vitest-environment jsdom
import {
  isTakoReferenceAttributes,
  splitTakoReference,
  TAKO_REFERENCE_LIMIT,
} from "@yuske-nakajima/tako-plugin-kit";
import { afterEach, describe, expect, it } from "vitest";
import { CHANGES_ID } from "../src/messages.js";
import { renderDiff } from "../src/web/pane/diff.js";
import { markOf, selectionOf } from "../src/web/pane/reference.js";
import { SelectedText } from "../src/web/pane/selected-text.js";

const place = { repository: "/work/demo", id: "b".repeat(40), from: null };
const lines = {
  path: "src/a.txt",
  side: "new" as const,
  from: 3,
  to: 4,
  lines: [" a", "+b"],
};

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

describe("チャットに添える内容", () => {
  it("コミット", () => {
    expect(selectionOf(place, { text: "題" })).toEqual({
      label: "demo bbbbbbbb",
      attributes: { repository: "/work/demo", commit: place.id },
      text: "題",
    });
  });

  it("範囲とコミット前の変更", () => {
    const from = "a".repeat(40);
    expect(selectionOf({ ...place, from })).toMatchObject({
      label: "demo aaaaaaaa..bbbbbbbb",
      attributes: { from, commit: place.id },
    });
    const { attributes } = selectionOf({ ...place, id: CHANGES_ID });
    expect(attributes).toEqual({ repository: "/work/demo", changes: "true" });
  });

  it("選んだ行は、ファイルと行の範囲と中身を渡す", () => {
    expect(selectionOf(place, { lines })).toEqual({
      label: "demo bbbbbbbb a.txt:3-4",
      attributes: {
        repository: "/work/demo",
        commit: place.id,
        file: "src/a.txt",
        lines: "3-4",
      },
      text: " a\n+b",
    });
    expect(
      selectionOf(place, { lines: { ...lines, side: "old", to: 3 } }),
    ).toMatchObject({ attributes: { lines: "3", side: "old" } });
  });

  it("長いパスは本文に移し、tako が受け取れる形を保つ", () => {
    const path = `${"d/".repeat(600)}${"x".repeat(250)}`;
    const { label, attributes, text } = selectionOf(place, {
      lines: { ...lines, path },
    });
    expect(label.length).toBeLessThanOrEqual(TAKO_REFERENCE_LIMIT.label);
    expect(isTakoReferenceAttributes(attributes)).toBe(true);
    expect(attributes.overflow).toBe("file");
    expect(text).toBe(`file: ${path}\n a\n+b`);
  });

  it("コピーする印から、同じ場所を読み戻せる", () => {
    const selection = selectionOf(place, { lines });
    expect(splitTakoReference(markOf(selection)).reference).toEqual({
      plugin: "git-graph",
      attributes: selection.attributes,
      text: selection.text,
    });
  });
});

describe("選んだ diff の行", () => {
  function create() {
    const patch = "@@ -1 +1,2 @@\n same\n+added\n";
    const view = renderDiff("a.txt", { patch, truncated: false });
    document.body.append(view);
    let changes = 0;
    const selected = new SelectedText(() => {
      changes += 1;
    });
    const choose = () => {
      const row = view.querySelectorAll(".line")[2] as Element;
      window.getSelection()?.selectAllChildren(row);
      document.dispatchEvent(new Event("selectionchange"));
    };
    return { view, selected, choose, count: () => changes };
  }

  it("選ぶと知らせ、外すと消す", () => {
    const { selected, choose, count } = create();
    choose();
    expect(selected.lines).toMatchObject({ path: "a.txt", from: 2, to: 2 });
    const before = count();
    expect(before).toBeGreaterThan(0);
    window.getSelection()?.removeAllRanges();
    document.dispatchEvent(new Event("selectionchange"));
    expect(selected.lines).toBeNull();
    expect(count()).toBeGreaterThan(before);
  });

  it("diff を入れ替えて選択が外れても、押すまで残す", () => {
    const { view, selected, choose } = create();
    choose();
    selected.keep();
    view.remove();
    window.getSelection()?.removeAllRanges();
    document.dispatchEvent(new Event("selectionchange"));
    expect(selected.lines).toMatchObject({ path: "a.txt" });
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(selected.lines).toBeNull();
  });

  it("別の場所に移ったら、残さない", () => {
    const { selected, choose } = create();
    choose();
    selected.keep();
    window.getSelection()?.removeAllRanges();
    selected.reset();
    expect(selected.lines).toBeNull();
  });
});
