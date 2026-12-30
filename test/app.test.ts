// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { History } from "../src/git/log.js";
import { createHandler } from "../src/handler.js";
import { Places } from "../src/places.js";
import { Watcher } from "../src/watch.js";
import type { App } from "../src/web/pane/app.js";
import { TestRepository, temporaryDirectory } from "./repository.js";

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
  vi.stubGlobal("fetch", async (address: string) => {
    const response = await real(`http://127.0.0.1:${port}${address}`);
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
    ["clientHeight", 560],
  ] as const)
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get: () => value,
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
  document.querySelectorAll<HTMLInputElement>("#toolbar input")[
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
    await app.filter({ text: old, path: "" });
    await app.pick(old, false);
    await app.filter({ text: "", path: "" });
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
    await app.pick(old, false);
    await app.filter({ text: "recent", path: "" });
    await app.pick(recent, true);
    expect(title()).toBe(`${old.slice(0, 8)} to ${recent.slice(0, 8)}`);
  });

  it("絞り込みの外と中にまたがる範囲を読み込む", async () => {
    const app = await createApp();
    const { git, ids } = manyCommits(2600);
    await app.open(git.path);
    const [recent, old] = [ids[100] as string, ids[2500] as string];
    await app.filter({ text: old, path: "" });
    expect(await app.loadAll([old, recent])).toBe(true);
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

describe("失敗の知らせ", () => {
  it("次に成功したら消し、押しても消せる", async () => {
    const app = await createApp();
    const git = TestRepository.create();
    const id = git.commit("root");
    await app.open(git.path);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    app.fail(new Error("x"));
    expect(notice().hidden).toBe(false);
    await app.go(id);
    expect(notice().hidden).toBe(true);
    app.fail(new Error("x"));
    notice().querySelector("button")?.click();
    expect(notice().hidden).toBe(true);
    error.mockRestore();
  });
});

describe("指し示し", () => {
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
