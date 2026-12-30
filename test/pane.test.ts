// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANGES_ID } from "../src/messages.js";
import { askText, createAsk } from "../src/web/pane/ask.js";
import { Camera, LANE, MAX_SCALE, ROW } from "../src/web/pane/camera.js";
import { parsePatch, renderDiff, selectedLines } from "../src/web/pane/diff.js";
import { copyText } from "../src/web/pane/dom.js";
import { Files } from "../src/web/pane/files.js";
import { listenGestures } from "../src/web/pane/gestures.js";
import { readLocation, writeLocation } from "../src/web/pane/location.js";
import { Model } from "../src/web/pane/model.js";
import { Toolbar } from "../src/web/pane/toolbar.js";
import { Updates } from "../src/web/pane/updates.js";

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

  it("種類の変更で 2 つに分かれた patch の、見出しを行にしない", () => {
    const patch = `diff --git a/a b/a
deleted file mode 100644
--- a/a
+++ /dev/null
@@ -1 +0,0 @@
-text
diff --git a/a b/a
new file mode 120000
index 0000000..1111111
--- /dev/null
+++ b/a
@@ -0,0 +1 @@
+target
`;
    expect(parsePatch(patch).map(({ text }) => text)).toEqual([
      "@@ -1 +0,0 @@",
      "-text",
      "@@ -0,0 +1 @@",
      "+target",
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

describe("質問の欄", () => {
  const place = { repository: "/work", id: "b".repeat(40), from: null };
  const lines = {
    path: "a.txt",
    side: "new" as const,
    from: 1,
    to: 1,
    lines: ["+a"],
  };

  /** 会話に送った文を集める。 */
  function create(getLines: () => typeof lines | null) {
    const sent: string[] = [];
    const ask = createAsk(
      () => place,
      getLines,
      async (text) => {
        sent.push(text);
        return true;
      },
    );
    document.body.append(ask.element);
    const input = ask.element.querySelector("textarea") as HTMLTextAreaElement;
    return { ask, input, sent };
  }

  it("書いている途中で欄を押し直しても、選んだ行を送る", async () => {
    let chosen: typeof lines | null = lines;
    const { ask, input, sent } = create(() => chosen);
    input.dispatchEvent(new Event("pointerdown"));
    input.focus();
    chosen = null;
    input.dispatchEvent(new Event("pointerdown"));
    ask.element.querySelector("button")?.click();
    await expect.poll(() => sent).toHaveLength(1);
    expect(sent[0]).toContain("+a");
  });

  it("更新で選んだ文字が消えても、選んでいた行を送る", async () => {
    let chosen: typeof lines | null = lines;
    const { ask, sent } = create(() => chosen);
    ask.keep();
    chosen = null;
    expect(ask.element.textContent).toContain("a.txt");
    const press = async () => {
      ask.element.querySelector("button")?.click();
      const { length } = sent;
      await expect.poll(() => sent.length).toBeGreaterThan(length - 1);
      await new Promise((resolve) => setTimeout(resolve));
      return sent.at(-1);
    };
    expect(await press()).toContain("+a");
    chosen = lines;
    ask.keep();
    chosen = null;
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(await press()).not.toContain("+a");
  });

  it("変換を確定する Enter では送らない", async () => {
    const { input, sent } = create(() => null);
    const press = (init: KeyboardEventInit) =>
      input.dispatchEvent(new KeyboardEvent("keydown", init));
    press({ key: "Enter", keyCode: 229 });
    press({ key: "Enter", isComposing: true });
    await Promise.resolve();
    expect(sent).toEqual([]);
    press({ key: "Enter" });
    await expect.poll(() => sent).toHaveLength(1);
  });
});

describe("上の欄", () => {
  it("リポジトリがなくても、ほかの場所を選べる", () => {
    document.body.innerHTML =
      '<div id="toolbar"></div><form id="other" hidden></form>';
    const toolbar = new Toolbar({
      onRepository: () => {},
      onFilter: () => {},
      onJump: () => {},
      onHead: () => {},
      onZoom: () => {},
    });
    toolbar.setRepositories(
      { current: null, directory: null, repositories: [] },
      null,
    );
    const select = document.querySelector("select") as HTMLSelectElement;
    const other = [...select.options].at(-1) as HTMLOptionElement;
    expect(other.selected).toBe(false);
    other.selected = true;
    select.dispatchEvent(new Event("change"));
    expect(document.getElementById("other")?.hidden).toBe(false);
  });
});

describe("コピー", () => {
  it("clipboard を使えない画面では、選んで写す", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: () => Promise.reject(new Error("denied")) },
    });
    let copied = "";
    Object.assign(document, {
      execCommand: () => {
        const input = document.activeElement as HTMLTextAreaElement;
        copied = input.value.slice(input.selectionStart, input.selectionEnd);
        return true;
      },
    });
    expect(await copyText("abc")).toBe(true);
    expect(copied).toBe("abc");
    expect(document.querySelector("textarea")).toBeNull();
  });
});

describe("変えたファイルの一覧", () => {
  it("diff を読めなかったら、開き直したときに読み直す", async () => {
    let ok = false;
    vi.stubGlobal("fetch", async () => ({
      ok,
      json: async () => ({ patch: PATCH, truncated: false }),
    }));
    const file = {
      path: "a.txt",
      from: null,
      status: "modified" as const,
      added: 1,
      removed: 1,
    };
    const files = new Files(
      { files: [file], total: 1, missing: false },
      {},
      new Set(),
    );
    const row = await files.open("a.txt");
    expect(row?.querySelector(".diff")).toBeNull();
    ok = true;
    await files.open("a.txt");
    expect(row?.querySelectorAll(".diff")).toHaveLength(1);
    expect(row?.querySelectorAll("p")).toHaveLength(0);
  });
});

describe("グラフの操作", () => {
  function create() {
    const viewport = document.createElement("div");
    viewport.innerHTML = '<div data-id="c1"></div>';
    viewport.setPointerCapture = () => {};
    const camera = new Camera(() => {});
    Object.assign(camera, { rows: 100, columns: 2 });
    camera.resize(400, 280);
    camera.jump(0, 500);
    const picked: string[] = [];
    listenGestures(viewport, camera, { onPick: (id) => picked.push(id) });
    const send = (type: string, init: PointerEventInit) =>
      viewport.firstElementChild?.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerId: 1, ...init }),
      );
    return { camera, picked, send };
  }

  it("押したまま動かすと、グラフが動く", () => {
    const { camera, send } = create();
    send("pointerdown", { buttons: 1 });
    send("pointermove", { buttons: 1, clientY: 100 });
    expect(camera.y).toBe(400);
  });

  it("離した知らせが届かなくても、押していないマウスでは動かない", () => {
    const { camera, picked, send } = create();
    send("pointerdown", { buttons: 1, ctrlKey: true });
    send("pointermove", { buttons: 0, clientY: 100 });
    send("pointerdown", { buttons: 1 });
    send("pointermove", { buttons: 0, clientY: 200 });
    expect(camera.y).toBe(500);
    send("pointerdown", { buttons: 1 });
    send("click", {});
    expect(picked).toEqual(["c1"]);
  });
});

describe("変化の受け取り", () => {
  it("更新に失敗したら、少し待って読み直す", async () => {
    vi.stubGlobal("EventSource", EventTarget);
    let failures = 2;
    const [onUpdate, onError] = [vi.fn(), vi.fn()];
    onUpdate.mockImplementation(async () => {
      if (failures-- > 0) throw new Error("x");
    });
    const updates = new Updates({ onUpdate, onError, onConnection() {} }, 1);
    updates.request();
    await expect.poll(() => onUpdate.mock.calls.length).toBe(3);
    expect(onError).toHaveBeenCalledTimes(2);
    failures = Number.POSITIVE_INFINITY;
    updates.request();
    await new Promise((resolve) => setTimeout(resolve, 100));
    // 直らない誤りを、いつまでも繰り返さない
    expect(onUpdate.mock.calls.length).toBeLessThan(10);
  });

  it("見えていない間は、接続を閉じる", () => {
    const open = new Set<EventTarget>();
    vi.stubGlobal(
      "EventSource",
      class extends EventTarget {
        constructor() {
          super();
          open.add(this);
        }
        close() {
          open.delete(this);
        }
      },
    );
    const updates = new Updates({
      onUpdate: async () => {},
      onError: () => {},
      onConnection: () => {},
    });
    updates.watch("/work");
    expect(open.size).toBe(1);
    const show = (state: string) => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue(
        state as DocumentVisibilityState,
      );
      document.dispatchEvent(new Event("visibilitychange"));
    };
    show("hidden");
    expect(open.size).toBe(0);
    updates.watch("/other");
    expect(open.size).toBe(0);
    show("visible");
    expect(open.size).toBe(1);
    vi.restoreAllMocks();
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

  it("拡大しながら移っても、目的の列が見える", async () => {
    const camera = create();
    Object.assign(camera, { columns: 15, reducedMotion: true });
    await camera.flyTo(50, 12, { center: true, scale: 1.5 });
    const x = (13 * LANE - camera.x) * camera.scale;
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(camera.gutter);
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

  it("切り替えや絞り込みの途中に届いた更新を、新しい表示に混ぜない", async () => {
    let release = () => {};
    let waiting: Promise<void> | null = null;
    serve({
      "/graph": async (query) => {
        const [repository, count] = [
          query.get("repository"),
          query.get("count"),
        ];
        const isOld = repository === "/old";
        if (isOld && waiting && count === "0") await waiting;
        return {
          ...info,
          snapshot: waiting && isOld ? "s2" : repository,
          changes: 0,
          commits: isOld ? page(0, 2) : page(50, 2),
          done: true,
        };
      },
    });
    const model = new Model();
    await model.open("/old");
    waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const opening = model.open("/new");
    const refreshing = model.refresh();
    expect(await opening).toBe(true);
    release();
    await refreshing;
    expect(model.repository).toBe("/new");
    expect(model.rows.commits.map(({ id }) => id)).toEqual(["c50", "c51"]);
  });

  it("サーバーが 1 度に返す数より深く読んでいても、更新で縮まない", async () => {
    let snapshot = "s1";
    serve({
      "/graph": (query) => ({
        ...info,
        snapshot,
        commits: page(0, Math.min(3, Number(query.get("count")))),
        done: false,
      }),
      "/commits": (query) => ({
        commits: page(Number(query.get("skip")), 3),
        done: false,
      }),
    });
    const model = new Model();
    await model.open("/work");
    await model.loadMore();
    await model.loadMore();
    snapshot = "s2";
    await model.refresh();
    expect(model.info?.snapshot).toBe("s2");
    expect(model.rows.indexOf("c8")).toBe(9);
  });

  it("更新を待つ間に読み足した履歴を、縮めない", async () => {
    let snapshot = "s1";
    let release = () => {};
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    serve({
      "/graph": async (query) => {
        const count = Number(query.get("count"));
        if (snapshot === "s2" && count > 0) await waiting;
        return { ...info, snapshot, commits: page(0, count), done: false };
      },
      "/position": () => ({ position: 9000 }),
      "/commits": (query) => ({
        commits: page(Number(query.get("skip")), Number(query.get("count"))),
        done: false,
      }),
    });
    const model = new Model();
    await model.open("/work");
    snapshot = "s2";
    const refreshing = model.refresh();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await model.loadUntil("c9000");
    release();
    await refreshing;
    expect(model.info?.snapshot).toBe("s2");
    expect(model.rows.indexOf("c9000")).toBe(9001);
  });

  it("次の条件で探し始めたら、前の検索を中断する", async () => {
    serve({
      "/graph": () => ({ ...info, commits: page(0, 2), done: true }),
    });
    const model = new Model();
    await model.open("/work");
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      "fetch",
      (_: string, { signal }: { signal: AbortSignal }) =>
        new Promise((resolve, reject) => {
          signals.push(signal);
          signal.addEventListener("abort", () => reject(new Error("aborted")));
          if (signals.length === 2)
            resolve({
              ok: true,
              json: async () => ({ commits: page(1, 1), truncated: false }),
            });
        }),
    );
    const first = model.search({ text: "a", path: "" });
    const second = model.search({ text: "ab", path: "" });
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
  });

  it("サーバーが並びを忘れていたら、読み直してから探す", async () => {
    let isStale = true;
    const model = new Model();
    vi.stubGlobal("fetch", async (address: string) => {
      const url = new URL(address, "http://localhost");
      const reply = (value: unknown, ok = true) => ({
        ok,
        json: async () => value,
      });
      if (url.pathname === "/graph") {
        if (url.searchParams.get("count") === "0") isStale = false;
        return reply({ ...info, commits: page(0, 2), done: false });
      }
      if (isStale) return reply({ code: "stale", message: "" }, false);
      return url.pathname === "/position"
        ? reply({ position: 5 })
        : reply({ commits: page(2, 10), done: true });
    });
    await model.open("/work");
    expect(await model.loadUntil("c5")).toBe(true);
  });
});
