// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import {
  splitTakoReference,
  type TakoViewing,
} from "@yuske-nakajima/tako-plugin-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { History } from "../src/git/log.js";
import { createHandler } from "../src/handler.js";
import { CHANGES_ID } from "../src/messages.js";
import { Places } from "../src/places.js";
import { Watcher } from "../src/watch.js";
import type { App } from "../src/web/pane/app.js";
import { listenKeys } from "../src/web/pane/keys.js";
import { writeLocation } from "../src/web/pane/location.js";
import { createRestore } from "../src/web/pane/restore.js";
import { go, pick } from "../src/web/pane/travel.js";
import { filterBy, loadAll, pickRef } from "../src/web/pane/view.js";
import { TestRepository, temporaryDirectory } from "./repository.js";

const viewing = vi.hoisted(() => vi.fn());
vi.mock("@yuske-nakajima/tako-plugin-kit", async (load) => ({
  ...(await load<typeof import("@yuske-nakajima/tako-plugin-kit")>()),
  reportTakoViewing: viewing,
}));

const HTML = readFileSync(
  path.join(import.meta.dirname, "../src/web/pane/index.html"),
  "utf8",
);
const closers: (() => void)[] = [];
/** 要求を、返す前に待たせる。 */
let hold: ((route: string) => Promise<void> | undefined) | null = null;

/** 本物のサーバーにつないだ画面を作る。描画だけを省く。 */
async function createApp(): Promise<App> {
  const server = createServer(
    createHandler({
      web: { pane: "", p5: Buffer.from("") },
      history: new History(),
      places: new Places(temporaryDirectory()),
      watcher: new Watcher(30),
    }),
  );
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  closers.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
    const origin = `http://127.0.0.1:${port}`;
    // jsdom の signal は、node の fetch に渡せない
    const response = await real(`${origin}${address}`, {
      method: init?.method ?? "GET",
      headers: { origin },
    });
    await hold?.(address);
    return response;
  });
  vi.stubGlobal(
    "EventSource",
    class extends EventTarget {
      close() {}
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
    },
  );
  Object.assign(window, { p5: class {} });
  for (const [name, value] of [
    ["clientWidth", 600],
    ["clientHeight", 0],
  ] as const)
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      // 詳細の欄が開くと、グラフの欄は縮む
      get: () =>
        value || (document.getElementById("detail")?.hidden ? 560 : 260),
    });
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(HTML)?.[1] ?? "";
  const { App: Created } = await import("../src/web/pane/app.js");
  const app = new Created();
  app.graph.reducedMotion = true;
  return app;
}

/** 1 本につながった、たくさんのコミット。 */
function manyCommits(count: number): { git: TestRepository; ids: string[] } {
  const git = TestRepository.create();
  const text = Array.from({ length: count }, (_, index) => {
    const message = `commit-${index}.`;
    return `commit refs/heads/main\ncommitter Alice <alice@tako.example> ${1_700_000_000 + index} +0000\ndata ${message.length}\n${message}\n`;
  }).join("");
  execFileSync("git", ["fast-import", "--quiet"], {
    cwd: git.path,
    input: text,
  });
  return { git, ids: git.git("rev-list", "main").split("\n") };
}

const input = (index: number) =>
  document.querySelectorAll<HTMLInputElement>("#toolbar > input")[
    index
  ] as HTMLInputElement;
const title = () => document.querySelector("#detail strong")?.textContent;
const type = (value: string) => {
  input(0).value = value;
  input(0).dispatchEvent(new Event("input"));
};
const notice = () => document.getElementById("notice") as HTMLElement;

beforeEach(() => {
  hold = null;
});
afterEach(() => {
  for (const close of closers.splice(0)) close();
  vi.unstubAllGlobals();
});

describe("絞り込み", () => {
  it("返事を待つ間に打った文字を消さない", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    git.commit("abc");
    await app.open(git.path);
    let release = () => {};
    hold = (route) =>
      route.startsWith("/search")
        ? new Promise<void>((resolve) => {
            release = resolve;
          })
        : undefined;
    type("ab");
    await new Promise((resolve) => setTimeout(resolve, 400));
    type("abc");
    release();
    await expect.poll(() => app.model.filter.text).toBe("ab");
    expect(input(0).value).toBe("abc");
  });

  it("外すと、選んでいた古いコミットに戻る", async () => {
    const app = await createApp();
    const { git, ids } = manyCommits(2600);
    await app.open(git.path);
    const old = ids[2500] as string;
    await filterBy(app, { text: old, path: "" });
    await pick(app, old, false);
    await filterBy(app, { text: "", path: "" });
    const row = app.model.rows.indexOf(old);
    expect(row).toBe(2500);
    const { first, last } = app.graph.camera.visible();
    expect(row).toBeGreaterThanOrEqual(first);
    expect(row).toBeLessThanOrEqual(last);
  });

  it("見えない起点からの範囲も、古いほうから比べる", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    const old = git.commit("old");
    const recent = git.commit("recent");
    await app.open(git.path);
    await pick(app, old, false);
    await filterBy(app, { text: "recent", path: "" });
    await pick(app, recent, true);
    expect(title()).toBe(`${old.slice(0, 8)} to ${recent.slice(0, 8)}`);
  });

  it("絞り込みの外と中にまたがる範囲を読み込む", async () => {
    const app = await createApp();
    const { git, ids } = manyCommits(2600);
    await app.open(git.path);
    const [recent, old] = [ids[100] as string, ids[2500] as string];
    await filterBy(app, { text: old, path: "" });
    expect(await loadAll(app, [old, recent])).toBe(true);
    app.select({ id: old, from: recent });
    expect(title()).toBe(`${old.slice(0, 8)} to ${recent.slice(0, 8)}`);
  });
});

describe("リポジトリの切り替え", () => {
  it("読み込み中に元へ戻すと、切り替わらない", async () => {
    const app = await createApp();
    const [one, two] = [TestRepository.create(), TestRepository.create()];
    one.commit("one");
    two.commit("two");
    await app.open(one.path);
    let release = () => {};
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    hold = (route) => (route.startsWith("/graph") ? waiting : undefined);
    const switching = app.open(two.path);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await app.open(one.path);
    release();
    await switching;
    expect(app.model.repository).toBe(one.path);
  });
});

describe("セッションへの追従", () => {
  const repository = (message: string) => {
    const git = TestRepository.create();
    git.commit(message);
    return git.path;
  };
  const createFollower = async () => {
    const app = await createApp();
    const { Follower } = await import("../src/web/pane/follow.js");
    const follower = new Follower(app);
    follower.started = true;
    const receive = (sessionId: string, sessionCwd?: string | null) =>
      follower.receive({ sessionId, sessionCwd });
    return { app, receive };
  };

  it("選んだセッションの場所のリポジトリに切り替える", async () => {
    const { app, receive } = await createFollower();
    const [first, second] = [repository("first"), repository("second")];
    await receive("session-1", first);
    expect(app.model.repository).toBe(first);
    await receive("session-2", second);
    expect(app.model.repository).toBe(second);
  });

  it("場所があとから届いたら、待たずに開く", async () => {
    const { app, receive } = await createFollower();
    const place = repository("root");
    const waiting = receive("session-1");
    await receive("session-1", place);
    expect(app.model.repository).toBe(place);
    await waiting;
    expect(app.model.repository).toBe(place);
  });

  it("代わりのリポジトリを開いたあとでも、場所が届いたら切り替える", async () => {
    const { app, receive } = await createFollower();
    const [other, mine] = [repository("other"), repository("mine")];
    await receive("session-1", other);
    await receive("session-1", mine);
    expect(app.model.repository).toBe(mine);
  });

  it("利用者が選んだリポジトリを保ち、一覧だけを読み直す", async () => {
    const { app, receive } = await createFollower();
    const [mine, chosen] = [repository("mine"), repository("chosen")];
    const waiting = receive("session-1");
    await app.open(chosen);
    await receive("session-1", mine);
    await waiting;
    expect(app.model.repository).toBe(chosen);
    expect(app.repositories.current).toBe(mine);
  });

  it("開けなかった場所と、開いているリポジトリの指し直しは、選んだことにしない", async () => {
    const { app, receive } = await createFollower();
    const [old, now] = [repository("old"), repository("now")];
    const waiting = receive("session-1");
    await expect(app.open(`${old}-missing`)).rejects.toThrow();
    await receive("session-1", old);
    expect(app.model.repository).toBe(old);
    await waiting;
    const next = receive("session-2");
    await app.open(old);
    await receive("session-2", now);
    await next;
    expect(app.model.repository).toBe(now);
  });

  it("開いている途中のリポジトリを、場所の知らせで取り消さない", async () => {
    const { app, receive } = await createFollower();
    const [mine, chosen] = [repository("mine"), repository("chosen")];
    const waiting = receive("session-1");
    const opening = app.open(chosen);
    await receive("session-1", mine);
    await Promise.all([opening, waiting]);
    expect(app.model.repository).toBe(chosen);
  });

  it("見つからなかった指し示しは、選んだことにしない", async () => {
    const { app, receive } = await createFollower();
    const { point } = await import("../src/web/pane/point.js");
    const [other, pointed, mine] = ["a", "b", "c"].map(repository);
    await app.follow(other as string);
    const waiting = receive("session-1");
    const isShown = await point(app, {
      type: "tako:highlight",
      version: 1,
      id: "1",
      kind: "highlight",
      target: JSON.stringify({ repository: pointed, commit: "0".repeat(40) }),
      style: "pulse",
      message: null,
    } as never);
    expect(isShown).toBe(false);
    await receive("session-1", mine);
    await waiting;
    expect(app.model.repository).toBe(mine);
  });

  it("別のセッションに移ったら、前に開き始めたリポジトリを待たない", async () => {
    const { app, receive } = await createFollower();
    const [slow, mine] = [repository("slow"), repository("mine")];
    let release = () => {};
    hold = (route) =>
      route.startsWith("/open") && route.includes(encodeURIComponent(slow))
        ? new Promise((resolve) => {
            release = resolve;
          })
        : undefined;
    const opening = app.open(slow);
    await receive("session-2", mine);
    expect(app.model.repository).toBe(mine);
    release();
    await opening;
    expect(app.model.repository).toBe(mine);
  });

  it("追従をやり直したら、前の追従も新しいほうが開くまで待つ", async () => {
    const { app, receive } = await createFollower();
    const place = repository("root");
    const waiting = receive("session-1");
    let release = () => {};
    hold = (route) =>
      route.startsWith("/open")
        ? new Promise((resolve) => {
            release = resolve;
          })
        : undefined;
    const next = receive("session-1", place);
    let isDone = false;
    void waiting.then(() => {
      isDone = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(isDone).toBe(false);
    release();
    await Promise.all([waiting, next]);
    expect(app.model.repository).toBe(place);
  });

  it("同じセッションの場所が届かなくなっても、わかっている場所を保つ", async () => {
    const { app, receive } = await createFollower();
    const place = repository("root");
    await receive("session-1", place);
    await receive("session-1", null);
    expect(app.session).toEqual({ id: "session-1", directory: place });
  });

  it("読んでいる間に場所が変わったら、新しい場所の一覧を使う", async () => {
    const { app, receive } = await createFollower();
    const [old, now] = [repository("old"), repository("now")];
    let release = () => {};
    hold = (route) =>
      route.includes(encodeURIComponent(old))
        ? new Promise((resolve) => {
            release = resolve;
          })
        : undefined;
    const first = receive("session-1", old);
    await vi.waitFor(() => expect(release.length).toBe(1));
    await receive("session-2", now);
    release();
    await first;
    expect(app.model.repository).toBe(now);
    expect(app.repositories.current).toBe(now);
  });
});

describe("詳細の欄", () => {
  it("開いてグラフが縮んでも、押した行が見えている", async () => {
    const app = await createApp();
    const { git, ids } = manyCommits(100);
    await app.open(git.path);
    await pick(app, ids[18] as string, false);
    const { camera } = app.graph;
    expect(camera.height).toBe(260);
    expect(camera.top(19)).toBeLessThanOrEqual(260);
  });

  it("読み込みに失敗したら、押し直したときに読み直す", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    const id = git.commit("the message");
    await app.open(git.path);
    hold = (route) => {
      if (route.startsWith("/commit")) throw new Error("down");
      return undefined;
    };
    await pick(app, id, false);
    const text = () => document.querySelector("#detail .body")?.textContent;
    await expect.poll(text).not.toBe("");
    expect(text()).not.toContain("the message");
    hold = null;
    await pick(app, id, false);
    await expect.poll(text).toContain("the message");
  });

  /** コミット前の変更があり、その詳細を開いた画面。 */
  async function openChanges() {
    const app = await createApp();
    const git = TestRepository.create();
    git.write("a.txt", "1\n");
    git.write("b.txt", "1\n");
    git.git("add", ".");
    git.commit("root");
    git.write("a.txt", "2\n");
    await app.open(git.path);
    await pick(app, CHANGES_ID, false);
    await expect
      .poll(() => document.querySelector("#detail .path")?.textContent)
      .toBe("a.txt");
    return { app, git };
  }

  it("読み直しと重なっても、指したファイルを開く", async () => {
    const { app } = await openChanges();
    const releases: (() => void)[] = [];
    hold = (route) =>
      route.startsWith("/changes")
        ? new Promise<void>((resolve) => releases.push(resolve))
        : undefined;
    const place = {
      repository: app.model.repository ?? "",
      id: CHANGES_ID,
      from: null,
    };
    void app.detail.show(place);
    const opening = app.detail.openFile("a.txt");
    await expect.poll(() => releases).toHaveLength(1);
    void app.detail.show(place);
    await expect.poll(() => releases).toHaveLength(2);
    for (const release of releases) release();
    const row = await opening;
    expect(row?.isConnected).toBe(true);
  });

  it("中身が変わらない読み直しでは、表示を入れ替えない", async () => {
    const { app, git } = await openChanges();
    const row = await app.detail.openFile("a.txt");
    const place = { repository: git.path, id: CHANGES_ID, from: null };
    await app.detail.show(place);
    expect(row?.isConnected).toBe(true);
    git.write("a.txt", "3\n");
    await app.detail.show(place);
    expect(row?.isConnected).toBe(false);
    expect(document.getElementById("detail")?.textContent).toContain("+3");
  });
});

describe("キーボード", () => {
  it("行を辿って選び、戻る操作の履歴には積まない", async () => {
    const app = await createApp();
    const { git, ids } = manyCommits(5);
    await app.open(git.path);
    const list = document.getElementById("list") as HTMLElement;
    listenKeys(list, app);
    const locate = vi.spyOn(app, "locate");
    const press = (key: string, shiftKey = false) =>
      list.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey }));
    press("Home");
    press("ArrowDown");
    expect(app.graph.selection).toEqual({ id: ids[1], from: null });
    press("ArrowDown", true);
    await expect
      .poll(() => app.graph.selection)
      .toEqual({ id: ids[2], from: ids[1] });
    expect(locate.mock.calls).toEqual([[true], [true], [true]]);
    await pick(app, ids[4] as string, false);
    expect(locate).toHaveBeenLastCalledWith(false);
    press("Escape");
    expect(app.graph.selection).toBeNull();
  });
});

describe("古い中身を残さない", () => {
  it("閉じている間に変わったファイルを、開き直したら読み直す", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    git.commit("root");
    git.write("new.txt", "before\n");
    await app.open(git.path);
    await pick(app, CHANGES_ID, false);
    const row = await app.detail.openFile("new.txt");
    expect(row?.textContent).toContain("+before");
    (row as HTMLDetailsElement).open = false;
    git.write("new.txt", "after\n");
    await app.detail.show({
      repository: git.path,
      id: CHANGES_ID,
      from: null,
    });
    const again = await app.detail.openFile("new.txt");
    expect(again?.textContent).toContain("+after");
    expect(again?.textContent).not.toContain("+before");
  });

  it("比べる親を替えたら、その親との範囲として聞く", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    const root = git.commit("root");
    const [one, two] = [
      git.commitTree("one", root),
      git.commitTree("two", root),
    ];
    const merge = git.commitTree("merge", one, two);
    git.git("reset", "--quiet", "--hard", merge);
    await app.open(git.path);
    await pick(app, merge, false);
    const find = () =>
      document.querySelector<HTMLSelectElement>("#detail .body select");
    await expect.poll(find).not.toBeNull();
    expect(app.detail.asked).toMatchObject({ id: merge, from: null });
    const select = find() as HTMLSelectElement;
    select.value = two;
    select.dispatchEvent(new Event("change"));
    await expect.poll(() => app.detail.asked?.from).toBe(two);
    await pick(app, root, false);
    expect(app.detail.asked).toMatchObject({ id: root, from: null });
  });
});

describe("URL の場所", () => {
  const query = (repository: string, commit: string, text = "") =>
    writeLocation({
      repository,
      ref: null,
      commit,
      from: null,
      pointed: false,
      text,
      path: "",
    });

  it("絞り込みに当たらないコミットを開いても、絞り込みを保つ", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    const other = git.commit("other");
    git.commit("fix");
    await app.open(git.path);
    await createRestore(app)(query(git.path, other, "fix"));
    expect(app.model.filter.text).toBe("fix");
    expect(app.model.rows.commits).toHaveLength(1);
    expect(title()).toBe(other.slice(0, 8));
  });

  it("待つ間に別のコミットを選んだら、そちらを保つ", async () => {
    const app = await createApp();
    const { git, ids } = manyCommits(2600);
    await app.open(git.path);
    let release = () => {};
    hold = (route) =>
      route.startsWith("/position")
        ? new Promise<void>((resolve) => {
            release = resolve;
          })
        : undefined;
    const restoring = createRestore(app)(query(git.path, ids[2500] as string));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await pick(app, ids[3] as string, false);
    release();
    await restoring;
    expect(title()).toBe((ids[3] as string).slice(0, 8));
    expect(app.isRestoring).toBe(false);
  });
});

describe("失敗の知らせ", () => {
  it("次に成功したら消し、押しても消せる", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    const id = git.commit("root");
    await app.open(git.path);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    app.fail(new Error("x"));
    expect(notice().hidden).toBe(false);
    await go(app, id);
    expect(notice().hidden).toBe(true);
    app.fail(new Error("x"));
    notice().querySelector("button")?.click();
    expect(notice().hidden).toBe(true);
    error.mockRestore();
  });
});

describe("指し示し", () => {
  it("場所の指定がなければ、セッションのリポジトリを開く", async () => {
    const app = await createApp();
    const [mine, other] = [TestRepository.create(), TestRepository.create()];
    const id = mine.commit("mine");
    const elsewhere = other.commit("other");
    await app.open(other.path);
    app.repositories = { ...app.repositories, current: mine.path };
    const { point } = await import("../src/web/pane/point.js");
    const ask = (target: object) =>
      point(app, {
        kind: "navigate",
        target: JSON.stringify(target),
        style: "pulse",
        message: null,
      } as Parameters<typeof point>[1]);
    expect(await ask({ branch: "main" })).toBe(true);
    expect(app.model.repository).toBe(mine.path);
    expect(title()).toBe(id.slice(0, 8));
    // ハッシュは、見ていたリポジトリのものとも取り違えない
    await app.open(other.path);
    expect(await ask({ commit: elsewhere })).toBe(true);
    expect(app.model.repository).toBe(other.path);
    expect(await ask({ branch: "none" })).toBe(false);
    expect(app.model.repository).toBe(other.path);
  });

  it("作ったばかりのブランチを開く", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    git.commit("root");
    await app.open(git.path);
    const id = git.commit("next");
    git.git("update-ref", "refs/heads/-new", id);
    const { point } = await import("../src/web/pane/point.js");
    const isShown = await point(app, {
      kind: "navigate",
      target: JSON.stringify({ branch: "-new" }),
      style: "pulse",
      message: null,
    } as Parameters<typeof point>[1]);
    expect(isShown).toBe(true);
    expect(title()).toBe(id.slice(0, 8));
  });
});

describe("コピーと選び直し", () => {
  const all = () =>
    [...document.querySelectorAll<HTMLElement>("#menu [role=menuitem]")].map(
      ({ title }) => title,
    );
  /** 場所の印が付いた項目。 */
  const marks = () =>
    all().flatMap((text) => splitTakoReference(text).reference ?? []);
  const items = () =>
    all().filter((text) => splitTakoReference(text).reference === null);
  const rightClick = (target: Element | null | undefined) => {
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 10,
      clientY: 10,
    });
    target?.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const row = (id: string) => document.getElementById(`row-${id}`);

  it("コミット、範囲、diff の行で、それぞれの内容を挙げる", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    git.write("a.txt", "one\ntwo\n");
    git.git("add", ".");
    const first = git.commit("first");
    git.write("a.txt", "one\nTWO\n");
    git.git("add", ".");
    const second = git.commit("second");
    git.git("remote", "add", "origin", "git@github.com:alice/demo.git");
    await app.open(git.path);
    const web = "https://github.com/alice/demo";

    expect(rightClick(row(second)?.querySelector(".subject"))).toBe(true);
    await vi.waitFor(() =>
      expect(items()).toEqual([
        second,
        second.slice(0, 8),
        "second",
        "main",
        `${web}/commit/${second}`,
      ]),
    );
    expect(splitTakoReference(all()[0] ?? "").reference).toEqual({
      plugin: "git-graph",
      attributes: { repository: app.model.repository, commit: second },
      text: "second",
    });

    await pick(app, first, false);
    await pick(app, second, true);
    rightClick(row(first));
    await vi.waitFor(() => expect(items()[1]).toBe(`${first}..${second}`));
    expect(marks()).toMatchObject([
      { attributes: { from: first, commit: second } },
    ]);

    await pick(app, second, false);
    await vi.waitFor(async () =>
      expect(await app.detail.openFile("a.txt")).not.toBeNull(),
    );
    rightClick(document.querySelector('.line[data-kind="removed"]'));
    expect(items()).toEqual([
      `${first.slice(0, 8)}:a.txt:2`,
      `${web}/blob/${first}/a.txt#L2`,
      "two",
      "a.txt",
      `${second.slice(0, 8)}:a.txt`,
      `${web}/blob/${second}/a.txt`,
    ]);
    expect(marks()).toMatchObject([
      {
        attributes: { commit: second, file: "a.txt", lines: "2", side: "old" },
        text: "-two",
      },
      { attributes: { commit: second, file: "a.txt" }, text: "" },
    ]);
    const press = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    document.querySelector(".copy-file")?.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    document.querySelector<HTMLElement>(".copy-file")?.click();
    expect(items()[0]).toBe("a.txt");
  });

  it("コミット前の変更の行は、消した行だけにリビジョンを付ける", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    git.write("a.txt", "one\n");
    git.git("add", ".");
    const id = git.commit("first");
    git.write("a.txt", "ONE\n");
    await app.open(git.path);
    expect(rightClick(row(CHANGES_ID))).toBe(false);
    await pick(app, CHANGES_ID, false);
    await vi.waitFor(async () =>
      expect(await app.detail.openFile("a.txt")).not.toBeNull(),
    );
    rightClick(document.querySelector('.line[data-kind="added"]'));
    expect(items()).toEqual(["a.txt:1", "ONE", "a.txt"]);
    rightClick(document.querySelector('.line[data-kind="removed"]'));
    expect(items()[0]).toBe(`${id.slice(0, 8)}:a.txt:1`);
  });

  it("一覧から選ぶと、そのリポジトリを開く", async () => {
    const app = await createApp();
    const [mine, next] = [TestRepository.create(), TestRepository.create()];
    mine.commit("mine");
    next.commit("next");
    await app.open(next.path);
    await app.open(mine.path);
    document.querySelector<HTMLElement>(".picker-button")?.click();
    const option = () =>
      [...document.querySelectorAll<HTMLElement>(".picker [role=option]")].find(
        ({ title: place }) => place === next.path,
      );
    await vi.waitFor(() => expect(option()).toBeDefined());
    option()?.click();
    await vi.waitFor(() => expect(app.model.repository).toBe(next.path));
    expect(document.querySelector<HTMLElement>(".picker-button")?.title).toBe(
      next.path,
    );
  });

  /** 1 行目を残し、2 行目を消したコミットの diff を開く。 */
  async function openRemoved() {
    const app = await createApp();
    const git = TestRepository.create();
    git.write("a.txt", "one\ntwo\nthree\n");
    git.git("add", ".");
    const first = git.commit("first");
    git.write("a.txt", "one\nthree\n");
    git.git("add", ".");
    const second = git.commit("second");
    await app.open(git.path);
    await pick(app, second, false);
    await vi.waitFor(async () =>
      expect(await app.detail.openFile("a.txt")).not.toBeNull(),
    );
    const lines = [
      ...document.querySelectorAll<HTMLElement>(
        '.line:not([data-kind="hunk"])',
      ),
    ];
    const choose = (from: number, to: number, end: number) => {
      const range = document.createRange();
      range.setStart(lines[from]?.firstChild as Node, 0);
      range.setEnd(lines[to]?.firstChild as Node, end);
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    };
    return { first, second, lines, choose };
  }

  it("消した行と変わっていない行を選ぶと、変更前の行として写す", async () => {
    const { first, lines, choose } = await openRemoved();
    choose(0, 1, 4);
    rightClick(lines[0]);
    expect(items()[0]).toBe(`${first.slice(0, 8)}:a.txt:1-2`);
    expect(items()).toContain("one\ntwo");
  });

  it("選択の端が触れただけの行を押したら、押した行を写す", async () => {
    const { second, lines, choose } = await openRemoved();
    choose(0, 2, 0);
    rightClick(lines[2]);
    expect(items()[0]).toBe(`${second.slice(0, 8)}:a.txt:2`);
    expect(items()).toContain("three");
  });

  it("比べる親を選び直しても、コミットの項目が残る", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    const root = git.commit("root");
    const side = git.commitTree("side", root);
    const other = git.commitTree("other", root);
    const merge = git.commitTree("merge", side, other);
    git.git("update-ref", "refs/heads/main", merge);
    await app.open(git.path);
    await pick(app, merge, false);
    const select = () =>
      document.querySelector<HTMLSelectElement>("#detail .body select");
    await vi.waitFor(() => expect(select()).not.toBeNull());
    (select() as HTMLSelectElement).value = other;
    select()?.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(app.detail.asked?.from).toBe(other));
    [...document.querySelectorAll<HTMLElement>("#detail header button")]
      .find(({ textContent }) => textContent === "▾")
      ?.click();
    await vi.waitFor(() => expect(items()[0]).toBe(merge));
    expect(items()).toContain("merge");
    expect(items()).toContain(`${other}..${merge}`);
    expect(marks()).toMatchObject([
      { attributes: { from: other, commit: merge } },
    ]);
  });

  it("メニューを待つ間に別の操作をしたら、開かない", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    const id = git.commit("first");
    await app.open(git.path);
    let release = () => {};
    hold = (route) =>
      route.startsWith("/message")
        ? new Promise<void>((resolve) => {
            release = resolve;
          })
        : undefined;
    rightClick(row(id));
    await new Promise((resolve) => setTimeout(resolve, 200));
    input(0).dispatchEvent(new Event("pointerdown", { bubbles: true }));
    release();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(items()).toEqual([]);
  });
});

describe("1 つのブランチのグラフ", () => {
  /** main と feat/ui が root から分かれたリポジトリを開いた画面。 */
  async function openBranched() {
    const app = await createApp();
    const git = TestRepository.create();
    const root = git.commit("root");
    const main = git.commit("on main");
    const ui = git.commitTree("on ui", root);
    git.git("update-ref", "refs/heads/feat/ui", ui);
    await app.open(git.path);
    const ids = () => app.model.rows.commits.map(({ id }) => id);
    return { app, git, root, main, ui, ids };
  }
  const buttonText = () =>
    document.querySelectorAll(".picker-button")[1]?.textContent;
  const UI = "branch:feat/ui";

  it("一覧から選ぶと、そのブランチだけを最初のコミットまで出す", async () => {
    const { app, ids, ui, root, main } = await openBranched();
    expect(buttonText()).toBe("All branches");
    await pick(app, main, false);
    document.querySelectorAll<HTMLElement>(".picker-button")[1]?.click();
    const choose = (name: string) =>
      [...document.querySelectorAll<HTMLElement>("[role=treeitem]")]
        .find(
          (item) => item.querySelector(".picker-name")?.textContent === name,
        )
        ?.click();
    choose("feat");
    choose("ui");
    await expect.poll(ids).toEqual([ui, root]);
    expect(buttonText()).toBe("feat/ui");
    // 出ていないコミットを、選んだままにしない
    expect(app.graph.selection).toBeNull();
    expect(app.location).toMatchObject({ ref: UI, commit: null });
  });

  it("すべてに戻しても、選んでいたコミットを保つ", async () => {
    const { app, ids, ui, main } = await openBranched();
    await pickRef(app, UI);
    await pick(app, ui, false);
    await pickRef(app, null);
    expect(ids()).toContain(main);
    expect(app.graph.selection?.id).toBe(ui);
    expect(buttonText()).toBe("All branches");
  });

  it("更新が届いても、そのブランチだけを追いかける", async () => {
    const { app, git, ids, ui, root } = await openBranched();
    await pickRef(app, UI);
    git.commit("more on main");
    await app.model.refresh();
    expect(ids()).toEqual([ui, root]);
    const next = git.commitTree("more on ui", ui);
    git.git("update-ref", "refs/heads/feat/ui", next);
    await app.model.refresh();
    expect(ids()).toEqual([next, ui, root]);
  });

  it("見ているブランチが消えたら、すべてに戻して URL も直す", async () => {
    const { app, git, ids, ui, main } = await openBranched();
    await pickRef(app, UI);
    const locate = vi.spyOn(app, "locate");
    git.git("update-ref", "-d", "refs/heads/feat/ui");
    app.refresh();
    await expect.poll(ids).toContain(main);
    expect(ids()).not.toContain(ui);
    expect(buttonText()).toBe("All branches");
    expect(app.location.ref).toBeNull();
    expect(locate).toHaveBeenCalledWith(true);
  });

  it("絞り込みと組み合わせ、外してもブランチを保つ", async () => {
    const { app, ids, ui, root } = await openBranched();
    await filterBy(app, { text: "on", path: "" });
    expect(ids()).toHaveLength(2);
    await pickRef(app, UI);
    expect(ids()).toEqual([ui]);
    await filterBy(app, { text: "", path: "" });
    expect(ids()).toEqual([ui, root]);
  });

  it("切り替えを待つ間に絞り込んでも、選んだブランチに切り替わる", async () => {
    const { app, ids, ui } = await openBranched();
    let release = () => {};
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    hold = (route) => (route.startsWith("/graph") ? waiting : undefined);
    const picking = pickRef(app, UI);
    const filtering = filterBy(app, { text: "on", path: "" });
    release();
    await Promise.all([picking, filtering]);
    expect(app.model.ref).toBe(UI);
    expect(ids()).toEqual([ui]);
  });

  it("出ていないコミットへ移るときは、すべてに戻す", async () => {
    const { app, git, main } = await openBranched();
    await pickRef(app, UI);
    await filterBy(app, { text: "ui", path: "" });
    expect(await go(app, "0".repeat(40))).toBe(false);
    expect(app.location).toMatchObject({ ref: UI, text: "ui" });
    expect(await go(app, main)).toBe(true);
    expect(app.location).toMatchObject({ ref: null, commit: main, text: "" });
    expect(input(0).value).toBe("");

    git.write("new.txt", "1\n");
    await pickRef(app, UI);
    const { point } = await import("../src/web/pane/point.js");
    const isShown = await point(app, {
      kind: "navigate",
      target: JSON.stringify({ changes: true }),
      style: "pulse",
      message: null,
    } as Parameters<typeof point>[1]);
    expect(isShown).toBe(true);
    expect(app.location).toMatchObject({ ref: null, commit: CHANGES_ID });
  });

  it("出ているコミットへ移るときは、ブランチを保つ", async () => {
    const { app, root } = await openBranched();
    await pickRef(app, UI);
    expect(await go(app, root)).toBe(true);
    expect(app.model.ref).toBe(UI);
  });

  it("URL から、ブランチと選んだコミットを戻す", async () => {
    const { app, ids, ui, root, main } = await openBranched();
    const restore = createRestore(app);
    const all = writeLocation(app.location);
    await pickRef(app, UI);
    await pick(app, root, false);
    const branch = writeLocation(app.location);
    // 戻る・進むと同じように、行き来する
    await restore(all);
    expect(ids()).toContain(main);
    expect(app.graph.selection).toBeNull();
    await restore(branch);
    expect(ids()).toEqual([ui, root]);
    expect(app.graph.selection?.id).toBe(root);
    expect(writeLocation(app.location)).toBe(branch);
  });

  /** 当てはまる要求の返事を、release を呼ぶまで待たせる。 */
  function holdUntil(matches: (route: string) => boolean): () => void {
    let release = () => {};
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    hold = (route) => (matches(route) ? waiting : undefined);
    return () => {
      hold = null;
      release();
    };
  }

  it("見ているブランチに増えたばかりのコミットでは、ブランチを保つ", async () => {
    const { app, git, ui } = await openBranched();
    await pickRef(app, UI);
    const next = git.commitTree("more on ui", ui);
    git.git("update-ref", "refs/heads/feat/ui", next);
    expect(await go(app, next)).toBe(true);
    expect(app.model.ref).toBe(UI);

    await pickRef(app, "branch:main");
    git.write("new.txt", "1\n");
    expect(await go(app, CHANGES_ID)).toBe(true);
    expect(app.model.ref).toBe("branch:main");
  });

  it("切り替えを待つ間に絞り込んでも、選択を外して履歴に積む", async () => {
    const { app, main } = await openBranched();
    await pick(app, main, false);
    const locate = vi.spyOn(app, "locate");
    const release = holdUntil((route) => route.startsWith("/graph"));
    const picking = pickRef(app, UI);
    const filtering = filterBy(app, { text: "on", path: "" }, true);
    release();
    await Promise.all([picking, filtering]);
    expect(app.model.ref).toBe(UI);
    expect(app.graph.selection).toBeNull();
    expect(document.getElementById("detail")?.hidden).toBe(true);
    expect(locate.mock.calls).toEqual([[false]]);
  });

  it("URL のコミットがなくなっていたら、前に選んだコミットを残さない", async () => {
    const { app, git, ui, root, main } = await openBranched();
    await pickRef(app, UI);
    await pick(app, ui, false);
    const branch = writeLocation(app.location);
    await pickRef(app, null);
    await pick(app, main, false);
    const next = git.commitTree("rebased", root);
    git.git("update-ref", "refs/heads/feat/ui", next);
    await createRestore(app)(branch);
    expect(app.model.ref).toBe(UI);
    expect(app.graph.selection).toBeNull();
  });

  it("ないコミットへ移ろうとしても、探している途中の絞り込みを保つ", async () => {
    const { app, ids, ui } = await openBranched();
    await pickRef(app, UI);
    const release = holdUntil((route) => route.startsWith("/search"));
    const filtering = filterBy(app, { text: "on", path: "" }, true);
    expect(await go(app, "0".repeat(40))).toBe(false);
    release();
    await filtering;
    expect(ids()).toEqual([ui]);
  });

  it("前のリポジトリで選んだブランチを、次のリポジトリに使わない", async () => {
    const { app, git } = await openBranched();
    const other = TestRepository.create();
    const root = other.commit("on root");
    other.git("update-ref", "refs/heads/feat/ui", root);
    const main = other.commit("on main");
    const release = holdUntil(
      (route) =>
        route.startsWith("/graph") &&
        route.includes(encodeURIComponent(git.path)),
    );
    const picking = pickRef(app, UI);
    await app.open(other.path);
    await filterBy(app, { text: "on", path: "" }, true);
    expect(app.model.ref).toBeNull();
    expect(app.model.rows.indexOf(main)).toBe(0);
    release();
    await picking;
    expect(app.model.ref).toBeNull();
  });

  it("移る途中で選んだブランチを、すべてに戻さない", async () => {
    const app = await createApp();
    const { git, ids } = manyCommits(2600);
    const side = git.commitTree("side");
    git.git("update-ref", "refs/heads/feat/ui", side);
    git.git("update-ref", "refs/heads/feat/api", side);
    await app.open(git.path);
    for (const [from, to] of [
      [null, UI],
      [UI, "branch:feat/api"],
    ] as const) {
      await pickRef(app, from);
      app.notice.clear("failure");
      const release = holdUntil(
        (route) => route.startsWith("/position") || route.includes("count=0"),
      );
      const going = go(app, ids[2500] as string);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const picking = pickRef(app, to);
      await new Promise((resolve) => setTimeout(resolve, 100));
      release();
      await Promise.all([going, picking]);
      expect(app.model.ref).toBe(to);
      expect(notice().hidden).toBe(true);
    }
  });

  /** たくさんのコミットのうち、at 番目を先端にした feat/ui を持つリポジトリ。 */
  async function openMany(at: number) {
    const app = await createApp();
    const { git, ids } = manyCommits(2600);
    git.git("update-ref", "refs/heads/feat/ui", ids[at] as string);
    await app.open(git.path);
    await pickRef(app, UI);
    return { app, git, ids: ids as [string, ...string[]] };
  }

  it("すべてに戻しても、選んでいた範囲の両端を並べる", async () => {
    const { app, ids } = await openMany(100);
    const [recent, old] = [ids[150] as string, ids[2500] as string];
    expect(await loadAll(app, [recent, old])).toBe(true);
    app.select({ id: recent, from: old });
    await pickRef(app, null);
    expect(app.model.rows.indexOf(old)).toBe(2500);
    expect(app.model.isOlder(old, recent)).toBe(true);
  });

  it("見ているブランチが消えても、選んでいた古いコミットを見せる", async () => {
    const { app, git, ids } = await openMany(2500);
    const old = ids[2500] as string;
    await pick(app, old, false);
    git.git("update-ref", "-d", "refs/heads/feat/ui");
    app.refresh();
    await expect.poll(() => app.model.rows.indexOf(old)).toBe(2500);
    await expect
      .poll(() => app.graph.camera.visible().first)
      .toBeGreaterThan(2400);
  });

  it("外のコミットへ移る途中で失敗しても、欄と中身を食い違わせない", async () => {
    const app = await createApp();
    const { git, ids } = manyCommits(2600);
    git.git("update-ref", "refs/heads/feat/ui", git.commitTree("side"));
    await app.open(git.path);
    await pickRef(app, UI);
    let count = 0;
    hold = (route) => {
      if (route.startsWith("/position") && ++count === 2)
        throw new Error("down");
      return undefined;
    };
    await expect(go(app, ids[2500] as string)).rejects.toThrow("down");
    expect(app.model.ref).toBeNull();
    expect(buttonText()).toBe("All branches");
  });

  it("移る途中で絞り込みが終わっても、外のコミットへ移る", async () => {
    const { app, main } = await openBranched();
    await pickRef(app, UI);
    const releases = new Map<string, () => void>();
    hold = (route) => {
      const name = ["/search", "count=2000"].find((part) =>
        route.includes(part),
      );
      if (!name) return undefined;
      return new Promise<void>((resolve) => releases.set(name, resolve));
    };
    const filtering = filterBy(app, { text: "on", path: "" }, true);
    const going = go(app, main);
    await expect.poll(() => releases.size).toBe(2);
    releases.get("/search")?.();
    await filtering;
    releases.get("count=2000")?.();
    expect(await going).toBe(true);
    expect(app.location).toMatchObject({ ref: null, commit: main, text: "" });
  });

  it("切り替えを待つ間にほかのコミットへ移ったら、そちらを優先する", async () => {
    const { app, main } = await openBranched();
    await filterBy(app, { text: "on ui", path: "" });
    const release = holdUntil((route) => route.startsWith("/graph"));
    const picking = pickRef(app, UI);
    const going = go(app, main);
    release();
    await Promise.all([picking, going]);
    expect(app.location).toMatchObject({ ref: null, commit: main, text: "" });
    expect(app.model.rows.indexOf(main)).toBeGreaterThanOrEqual(0);
  });

  it("移る途中で切り替えたら、切り替えた先を最後まで読まない", async () => {
    const app = await createApp();
    const { git, ids } = manyCommits(2600);
    const text = Array.from({ length: 6000 }, (_, index) => {
      const message = `side-${index}.`;
      return `commit refs/heads/feat/ui\ncommitter Alice <alice@tako.example> ${1_600_000_000 + index} +0000\ndata ${message.length}\n${message}\n`;
    }).join("");
    execFileSync("git", ["fast-import", "--quiet"], {
      cwd: git.path,
      input: text,
    });
    await app.open(git.path);
    const release = holdUntil((route) => route.startsWith("/commits"));
    const going = go(app, ids[2500] as string);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await pickRef(app, UI);
    release();
    await going;
    expect(app.model.ref).toBe(UI);
    expect(app.model.rows.commits.length).toBeLessThan(6000);
  });

  it("今のブランチが変わっても、URL のコミット前の変更を開く", async () => {
    const { app, git } = await openBranched();
    git.write("new.txt", "1\n");
    await pickRef(app, "branch:main");
    await pick(app, CHANGES_ID, false);
    const place = writeLocation(app.location);
    git.git("switch", "--quiet", "-c", "next");
    await app.model.refresh();
    app.select(null);
    await createRestore(app)(place);
    expect(app.location).toMatchObject({ ref: null, commit: CHANGES_ID });
  });

  const pointTo = async (app: App, target: object) => {
    const { point } = await import("../src/web/pane/point.js");
    return point(app, {
      kind: "navigate",
      target: JSON.stringify(target),
      style: "pulse",
      message: null,
    } as Parameters<typeof point>[1]);
  };

  it("切り替えを待つ間に増えたコミットを、取りこぼさない", async () => {
    const { app, git, ui, ids } = await openBranched();
    const release = holdUntil((route) => route.startsWith("/search"));
    input(0).value = "ui";
    const picking = pickRef(app, UI);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const next = git.commitTree("more ui", ui);
    git.git("update-ref", "refs/heads/feat/ui", next);
    await app.model.refresh();
    release();
    await picking;
    expect(ids()).toEqual([next, ui]);
    await filterBy(app, { text: "", path: "" });
    expect(ids()[0]).toBe(next);
  });

  it("切り替えを待つ間に、見えているコミットへ移っても取り消されない", async () => {
    const { app, main } = await openBranched();
    const release = holdUntil((route) => route.startsWith("/graph"));
    const picking = pickRef(app, UI);
    expect(await go(app, main)).toBe(true);
    release();
    await picking;
    expect(app.location).toMatchObject({ ref: null, commit: main });
  });

  it("切り替えを待つ間に URL の場所へ戻っても、取り消されない", async () => {
    const { app, root } = await openBranched();
    await pickRef(app, UI);
    await pick(app, root, false);
    const place = writeLocation(app.location);
    app.select(null);
    const release = holdUntil(
      (route) => route.startsWith("/graph") && route.includes("main"),
    );
    const picking = pickRef(app, "branch:main");
    await createRestore(app)(place);
    release();
    await picking;
    expect(writeLocation(app.location)).toBe(place);
  });

  it("別のリポジトリで見つからなければ、見ていたブランチに戻す", async () => {
    const { app, git, ids, ui } = await openBranched();
    const other = TestRepository.create();
    other.commit("other");
    await filterBy(app, { text: "ui", path: "" });
    await pickRef(app, UI);
    const target = { repository: other.path, branch: "none" };
    expect(await pointTo(app, target)).toBe(false);
    expect(app.model.repository).toBe(git.path);
    expect(ids()).toEqual([ui]);
    expect(app.location).toMatchObject({ ref: UI, text: "ui" });
  });

  it("範囲の片方がなければ、見ているブランチと絞り込みを変えない", async () => {
    const { app, git, main, ui } = await openBranched();
    const lost = git.commitTree("lost", ui);
    await pickRef(app, UI);
    await filterBy(app, { text: "ui", path: "" });
    expect(await pointTo(app, { commit: main, from: lost })).toBe(false);
    expect(app.location).toMatchObject({ ref: UI, text: "ui" });
    expect(await pointTo(app, { commit: main, from: ui })).toBe(true);
    expect(app.location).toMatchObject({ ref: null, commit: main, from: ui });
  });

  it("絞り込んだまま切り替えても、範囲の新旧を取り違えない", async () => {
    const { app, ids } = await openMany(100);
    const [recent, old] = [ids[150] as string, ids[2500] as string];
    expect(await loadAll(app, [recent, old])).toBe(true);
    await filterBy(app, { text: "commit-", path: "" });
    app.select({ id: recent, from: old });
    await pickRef(app, null);
    expect(app.model.filtering).toBe(true);
    expect(app.model.isOlder(old, recent)).toBe(true);
  });

  it("切り替えを取り消したら、待つ間に打った条件を欄に残さない", async () => {
    const { app, main, ids } = await openBranched();
    const release = holdUntil((route) => route.startsWith("/graph"));
    const picking = pickRef(app, UI);
    input(0).value = "ui";
    const filtering = filterBy(app, { text: "ui", path: "" }, true);
    expect(await go(app, main)).toBe(true);
    release();
    await Promise.all([picking, filtering]);
    expect(ids()).toHaveLength(3);
    expect(input(0).value).toBe("");
  });
});

describe("チャットに知らせる場所", () => {
  it("リポジトリと選んだコミットを知らせ、閉じると外す", async () => {
    const reported: TakoViewing[] = [];
    viewing.mockImplementation((value: TakoViewing) => reported.push(value));
    const app = await createApp();
    const git = TestRepository.create();
    const id = git.commit("題名");
    await app.open(git.path);
    expect(reported.at(-1)).toEqual({
      cwd: app.model.repository,
      selection: null,
    });
    app.select({ id, from: null });
    expect(reported.at(-1)?.selection).toMatchObject({
      attributes: { repository: app.model.repository, commit: id },
      text: "題名",
    });
    app.select({ id, from: null });
    const { length } = reported;
    app.viewing.report();
    expect(reported).toHaveLength(length);
    app.select(null);
    expect(reported.at(-1)?.selection).toBeNull();
  });

  it("絞り込みを外して一覧から消えても、題名を保つ", async () => {
    const reported: TakoViewing[] = [];
    viewing.mockImplementation((value: TakoViewing) => reported.push(value));
    const app = await createApp();
    const { git, ids } = manyCommits(2600);
    await app.open(git.path);
    const old = ids[2500] as string;
    await filterBy(app, { text: old, path: "" });
    await pick(app, old, false);
    const before = reported.length;
    expect(reported.at(-1)?.selection?.text).toBe("commit-99.");
    await filterBy(app, { text: "", path: "" });
    expect(reported).toHaveLength(before);
  });

  it("URL の場所を戻す間は知らせず、戻してから 1 度だけ知らせる", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    const id = git.commit("題名");
    app.repositories = {
      current: null,
      directory: null,
      repositories: [{ path: git.path, name: "demo", worktree: false }],
    };
    const reported: TakoViewing[] = [];
    viewing.mockImplementation((value: TakoViewing) => reported.push(value));
    await createRestore(app)(
      writeLocation({
        repository: git.path,
        ref: null,
        commit: id,
        from: null,
        pointed: false,
        text: "",
        path: "",
      }),
    );
    expect(reported).toHaveLength(1);
    expect(reported[0]?.selection?.attributes).toMatchObject({ commit: id });
  });

  const record = () => {
    const reported: TakoViewing[] = [];
    viewing.mockImplementation((value: TakoViewing) => reported.push(value));
    return reported;
  };
  const openAt = async (...repositories: TestRepository[]) => {
    const app = await createApp();
    app.repositories = {
      current: null,
      directory: null,
      repositories: repositories.map(({ path }) => ({
        path,
        name: "demo",
        worktree: false,
      })),
    };
    return app;
  };
  const at = (repository: string, commit: string | null, text = "") =>
    writeLocation({
      repository,
      ref: null,
      commit,
      from: null,
      pointed: false,
      text,
      path: "",
    });

  const pointing = async (app: App) => {
    const { point } = await import("../src/web/pane/point.js");
    return (target: object) =>
      point(app, {
        kind: "navigate",
        target: JSON.stringify(target),
        style: "pulse",
        message: null,
      } as Parameters<typeof point>[1]);
  };

  it("URL の場所を戻す途中で失敗しても、替わったリポジトリを知らせる", async () => {
    const [a, b] = [TestRepository.create(), TestRepository.create()];
    const id = a.commit("a");
    b.commit("b");
    const reported = record();
    const app = await openAt(a, b);
    await app.open(a.path);
    app.select({ id, from: null });
    app.repositories.repositories = [
      { path: b.path, name: "b", worktree: false },
    ];
    app.listRepositories = () => Promise.reject(new Error("down"));
    await expect(createRestore(app)(at(b.path, null))).rejects.toThrow();
    expect(reported.at(-1)).toEqual({ cwd: b.path, selection: null });
  });

  it("diff の行の選択を外しただけで、コミットを添え直さない", async () => {
    const git = TestRepository.create();
    git.write("a.txt", "1\n");
    git.git("add", "a.txt");
    const id = git.commit("題名");
    const reported = record();
    const app = await openAt(git);
    await app.open(git.path);
    app.select({ id, from: null });
    await app.detail.openFile("a.txt");
    const line = await vi.waitFor(() => {
      const found = document.querySelectorAll("#detail .line")[1];
      if (!found) throw new Error("行がない");
      return found;
    });
    const change = () => document.dispatchEvent(new Event("selectionchange"));
    const { length } = reported;
    change();
    expect(reported).toHaveLength(length);
    window.getSelection()?.selectAllChildren(line);
    change();
    expect(reported.at(-1)?.selection?.attributes.lines).toBe("1");
    window.getSelection()?.removeAllRanges();
    change();
    expect(reported.at(-1)?.selection).toBeNull();
    app.select({ id, from: null });
    expect(reported.at(-1)?.selection?.text).toBe("題名");
  });

  it("絞り込みの外のコミットを URL から開いて絞り込みを外しても、添え直さない", async () => {
    const git = TestRepository.create();
    const id = git.commit("first");
    git.commit("second");
    const app = await openAt(git);
    const reported = record();
    await createRestore(app)(at(git.path, id, "second"));
    expect(reported.at(-1)?.selection?.attributes.commit).toBe(id);
    const { length } = reported;
    await filterBy(app, { text: "", path: "" });
    expect(reported).toHaveLength(length);
  });

  it("Claude が指した場所で、利用者が選んだものを置き換えない", async () => {
    const [a, b] = [TestRepository.create(), TestRepository.create()];
    const mine = a.commit("mine");
    const pointed = a.commit("pointed");
    const other = b.commit("other");
    const reported = record();
    const app = await openAt(a, b);
    await app.open(a.path);
    const pointTo = await pointing(app);
    expect(await pointTo({ commit: pointed })).toBe(true);
    expect(reported.at(-1)?.selection).toBeNull();
    app.select({ id: mine, from: null });
    expect(await pointTo({ commit: pointed })).toBe(true);
    expect(app.graph.selection?.id).toBe(pointed);
    expect(reported.at(-1)?.selection?.attributes.commit).toBe(mine);
    const since = reported.length;
    expect(await pointTo({ repository: b.path, commit: other })).toBe(true);
    expect(reported.at(-1)).toMatchObject({
      cwd: b.path,
      selection: { attributes: { commit: mine } },
    });
    expect(reported.slice(since).every(({ selection }) => selection)).toBe(
      true,
    );
  });

  it("bare リポジトリでは、git のディレクトリーを作業の場所にしない", async () => {
    const [source, parent] = [TestRepository.create(), TestRepository.create()];
    source.commit("a");
    const bare = path.join(parent.path, "proj", ".git");
    source.git("clone", "--quiet", "--bare", source.path, bare);
    const reported = record();
    const app = await openAt();
    await app.open(bare);
    expect(app.model.repository).not.toBeNull();
    expect(reported.at(-1)?.cwd).toBeNull();
  });

  it("Claude が指した場所を URL から戻しても、添えない", async () => {
    const git = TestRepository.create();
    const mine = git.commit("mine");
    const pointed = git.commit("pointed");
    const app = await openAt(git);
    await app.open(git.path);
    app.select({ id: mine, from: null });
    await (await pointing(app))({ commit: pointed });
    const place = writeLocation(app.location);
    const reported = record();
    vi.unstubAllGlobals();
    const next = await openAt(git);
    await createRestore(next)(place);
    expect(next.graph.selection?.id).toBe(pointed);
    expect(reported.at(-1)?.selection).toBeNull();
    next.select({ id: pointed, from: null });
    expect(reported.at(-1)?.selection?.text).toBe("pointed");
    expect(writeLocation(next.location)).not.toBe(place);
  });

  it("指された場所が見つからなければ、利用者が選んだ場所に戻す", async () => {
    const [a, b] = [TestRepository.create(), TestRepository.create()];
    const mine = a.commit("mine");
    b.commit("other");
    const app = await openAt(a, b);
    await app.open(a.path);
    app.select({ id: mine, from: null });
    const reported = record();
    const pointTo = await pointing(app);
    const target = { repository: b.path, commit: "0".repeat(40) };
    expect(await pointTo(target)).toBe(false);
    expect(app.graph.selection).toEqual({ id: mine, from: null });
    expect(app.detail.place?.id).toBe(mine);
    expect(reported).toEqual([]);
  });

  it("送った札を、絞り込みの外のコミットの読み直しで出し直さない", async () => {
    const git = TestRepository.create();
    const id = git.commit("first");
    git.commit("second");
    const reported = record();
    const app = await openAt(git);
    await app.open(git.path);
    app.select({ id, from: null });
    await filterBy(app, { text: "second", path: "" });
    const sent = reported.at(-1)?.selection;
    vi.unstubAllGlobals();
    const next = await openAt(git);
    await createRestore(next)(writeLocation(app.location));
    expect(reported.at(-1)?.selection).toEqual(sent);
  });

  it("URL の場所を戻す間に利用者が選んだものを、すぐに知らせる", async () => {
    const git = TestRepository.create();
    const [first, second] = [git.commit("first"), git.commit("second")];
    const app = await openAt(git);
    await app.open(git.path);
    app.select({ id: second, from: null });
    const reported = record();
    let release = () => {};
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    let isOpening = false;
    hold = (route) => {
      if (!route.startsWith("/open")) return undefined;
      isOpening = true;
      return blocked;
    };
    const restoring = createRestore(app)(at(git.path, second));
    await vi.waitFor(() => expect(isOpening).toBe(true));
    app.select({ id: first, from: null });
    expect(reported.at(-1)?.selection?.attributes.commit).toBe(first);
    release();
    await restoring;
    expect(app.graph.selection?.id).toBe(first);
  });

  it("親を選んだ直後に別のコミットへ移ったら、その親と組み合わせない", async () => {
    const git = TestRepository.create();
    const root = git.commit("root");
    const side = git.commitTree("side", root);
    const other = git.commit("main");
    const merge = git.commitTree("merge", other, side);
    git.git("update-ref", "HEAD", merge);
    const reported = record();
    const app = await openAt(git);
    await app.open(git.path);
    app.select({ id: merge, from: null });
    const select = await vi.waitFor(() => {
      const found = document.querySelector<HTMLSelectElement>("#detail select");
      if (!found) throw new Error("欄がない");
      return found;
    });
    const release: Record<string, () => void> = {};
    hold = (route) => {
      const name = route.slice(1).split("?")[0] ?? "";
      if (!["comparison", "commit"].includes(name)) return undefined;
      return new Promise<void>((resolve) => {
        release[name] = resolve;
      });
    };
    select.value = side;
    select.dispatchEvent(new Event("change"));
    app.select({ id: root, from: null });
    await vi.waitFor(() => {
      if (!release.comparison || !release.commit) throw new Error("まだ");
    });
    release.comparison?.();
    await new Promise((resolve) => setTimeout(resolve, 50));
    release.commit?.();
    expect(app.detail.asked).toMatchObject({ id: root, from: null });
    expect(reported.at(-1)?.selection?.attributes.from).toBeUndefined();
  });
});
