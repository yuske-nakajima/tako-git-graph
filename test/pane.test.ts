// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANGES_ID } from "../src/messages.js";
import { askText } from "../src/web/pane/ask.js";
import { Camera, MAX_SCALE, ROW } from "../src/web/pane/camera.js";
import { parsePatch, renderDiff, selectedLines } from "../src/web/pane/diff.js";
import { readLocation, writeLocation } from "../src/web/pane/location.js";
import { Model } from "../src/web/pane/model.js";

const PATCH = `diff --git a/a.txt b/a.txt
index 1..2 100644
--- a/a.txt
+++ b/a.txt
@@ -1,3 +1,3 @@ <b>x</b>
 same
--- removed
+<img src=x onerror=alert(1)>
 last
\\ No newline at end of file
`;

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("diff", () => {
  it("行番号を付けて分ける", () => {
    expect(
      parsePatch(PATCH).map((line) => [line.kind, line.old, line.new]),
    ).toEqual([
      ["hunk", null, null],
      ["same", 1, 1],
      ["removed", 2, null],
      ["added", null, 2],
      ["same", 3, 3],
      ["note", null, null],
    ]);
  });

  it("中身を HTML として解釈しない", () => {
    const view = renderDiff("a.txt", { patch: PATCH, truncated: false });
    expect(view.querySelector("img, b")).toBeNull();
    expect(view.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("選んだ文字のかかった行だけを返す", () => {
    const view = renderDiff("a.txt", { patch: PATCH, truncated: false });
    document.body.append(view);
    const lines = view.querySelectorAll(".line");
    const select = (from: number, to: number, end: number) => {
      const range = document.createRange();
      range.setStart(lines[from]?.firstChild as Node, 1);
      range.setEnd(lines[to]?.firstChild as Node, end);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return selectedLines();
    };
    expect(select(2, 4, 0)).toEqual({
      path: "a.txt",
      side: "new",
      from: 2,
      to: 2,
      lines: ["--- removed", "+<img src=x onerror=alert(1)>"],
    });
    expect(select(2, 2, 3)).toMatchObject({ side: "old", from: 2, to: 2 });
    window.getSelection()?.removeAllRanges();
    expect(selectedLines()).toBeNull();
  });
});

describe("会話に送る文", () => {
  const place = { repository: "/work/x", id: "b".repeat(40), from: null };

  it("ハッシュと範囲が入る", () => {
    expect(askText("why?", place, null)).toMatch(
      new RegExp(`^why\\?\\n[^]*/work/x[^]*${place.id}$`),
    );
    expect(askText("", { ...place, from: "a".repeat(40) }, null)).toContain(
      `${"a".repeat(40)}..${place.id}`,
    );
    expect(askText("", { ...place, id: CHANGES_ID }, null)).not.toContain(
      "changes: changes",
    );
  });

  it("選んだ行の中の ``` で、囲みが閉じない", () => {
    const text = askText("", place, {
      path: "a\nb.md",
      side: "new",
      from: 3,
      to: 4,
      lines: ["+```", "+````"],
    });
    expect(text).toContain('"a\\nb.md"');
    expect(text).toMatch(/\n`{5}diff\n\+```\n\+````\n`{5}$/);
  });
});

describe("URL に書く場所", () => {
  it("書いた場所を読み戻す", () => {
    const location = {
      repository: "/work/a b&c",
      commit: "c".repeat(40),
      from: null,
      text: "fix #1",
      path: "src/",
    };
    expect(readLocation(writeLocation(location))).toEqual(location);
  });

  it("形の違うハッシュを捨てる", () => {
    expect(readLocation("commit=--all&from=x")).toMatchObject({
      commit: null,
      from: null,
    });
    expect(readLocation(null)).toMatchObject({ repository: null, text: "" });
  });
});

describe("カメラ", () => {
  const create = () => {
    const camera = new Camera(() => {});
    Object.assign(camera, { rows: 100, columns: 2 });
    camera.resize(400, 280);
    return camera;
  };

  it("拡大しても、指した点が動かない", () => {
    const camera = create();
    camera.jump(0, 500);
    const row = (100 / camera.scale + camera.y) / ROW;
    camera.zoomAt(1.5, 0, 100);
    expect(camera.top(row)).toBeCloseTo(100);
    camera.zoomAt(100, 0, 100);
    expect(camera.scale).toBe(MAX_SCALE);
  });

  it("端より外へ動かない", () => {
    const camera = create();
    camera.moveBy(-50, -50);
    expect([camera.x, camera.y]).toEqual([0, 0]);
    camera.moveBy(0, 1e6);
    expect(camera.y).toBe(100 * ROW - 280);
    expect(camera.visible().last).toBe(99);
  });

  it("動きを減らす設定では、すぐに移る", async () => {
    const camera = create();
    camera.reducedMotion = true;
    await camera.flyTo(50, 0, { center: true });
    expect(camera.top(50.5)).toBeCloseTo(140);
    const { y } = camera;
    await camera.flyTo(51, 0);
    expect(camera.y).toBe(y);
  });
});

describe("動いている途中のカメラ", () => {
  it("画面の大きさが変わっても、目的の行に着く", async () => {
    const camera = new Camera(() => {});
    camera.resize(400, 600);
    Object.assign(camera, { rows: 1000, columns: 2 });
    const flight = camera.flyTo(500, 0, { center: true, scale: 1.5 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    camera.resize(400, 300);
    await flight;
    expect(camera.scale).toBe(1.5);
    expect(camera.top(500.5)).toBeCloseTo(150);
  });

  it("操作されたら、そこで止まる", async () => {
    const camera = new Camera(() => {});
    camera.resize(400, 300);
    Object.assign(camera, { rows: 1000, columns: 2 });
    const flight = camera.flyTo(900, 0);
    camera.moveBy(0, 10);
    await flight;
    const { y } = camera;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(camera.y).toBe(y);
    expect(y).toBeLessThan(1000);
  });
});

describe("読み込んだ履歴", () => {
  const commit = (index: number) => ({
    id: `c${index}`,
    parents: [`c${index + 1}`],
    author: "",
    email: "",
    time: 0,
    subject: "",
  });
  const page = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) => commit(from + index));
  const info = {
    snapshot: "s1",
    head: { commit: "c0", branch: "main" },
    refs: [],
    changes: 1,
    shallow: false,
  };

  /** 場所ごとに決めた返事をする、サーバーの代わり。 */
  function serve(answers: Record<string, (query: URLSearchParams) => unknown>) {
    const fetch = vi.fn(async (address: string) => {
      const url = new URL(address, "http://localhost");
      const value = await answers[url.pathname]?.(url.searchParams);
      return { ok: true, json: async () => value };
    });
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }

  it("コミット前の変更を先頭に置き、離れたコミットまで 1 度に読む", async () => {
    const fetch = serve({
      "/graph": () => ({ ...info, commits: page(0, 2), done: false }),
      "/position": () => ({ position: 9000 }),
      "/commits": (query) => ({
        commits: page(Number(query.get("skip")), Number(query.get("count"))),
        done: false,
      }),
    });
    const model = new Model();
    await model.open("/work");
    expect(model.rows.commits.map(({ id }) => id)).toEqual([
      CHANGES_ID,
      "c0",
      "c1",
    ]);
    expect(await model.loadUntil("c9000")).toBe(true);
    expect(model.rows.indexOf("c9000")).toBe(9001);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("絞り込みの途中で更新しても、絞り込みが残る", async () => {
    let snapshot = "s1";
    let release = () => {};
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    serve({
      "/graph": async () => {
        if (snapshot === "s2") await waiting;
        return { ...info, snapshot, commits: page(0, 2), done: true };
      },
      "/search": () => ({ commits: page(1, 1), truncated: false }),
    });
    const model = new Model();
    await model.open("/work");
    snapshot = "s2";
    const refreshed = model.refresh();
    expect(await model.search({ text: "x", path: "" })).toBe(true);
    release();
    expect(await refreshed).toBe(true);
    expect(model.info?.snapshot).toBe("s2");
    expect(model.rows.commits.map(({ id }) => id)).toEqual(["c1"]);
    await model.search({ text: "", path: "" });
    expect(model.rows.commits).toHaveLength(3);
  });
});
