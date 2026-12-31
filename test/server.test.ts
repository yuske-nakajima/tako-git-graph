import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApi } from "../src/api.js";
import { History } from "../src/git/log.js";
import { createHandler } from "../src/handler.js";
import { Places } from "../src/places.js";
import { Watcher } from "../src/watch.js";
import { TestRepository, temporaryDirectory } from "./repository.js";

const PANE = "<script>first()</script><script src='/p5.min.js'></script>";
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

async function start() {
  const places = new Places(temporaryDirectory());
  const server = createServer(
    createHandler({
      web: { pane: PANE, p5: Buffer.from("p5") },
      history: new History(),
      places,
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
  const origin = `http://127.0.0.1:${port}`;
  const get = async (route: string, query: Record<string, string> = {}) => {
    const response = await fetch(
      `${origin}${route}?${new URLSearchParams(query)}`,
    );
    return { status: response.status, body: await response.json() };
  };
  const open = (query: Record<string, string>, sender = origin) =>
    fetch(`${origin}/open?${new URLSearchParams(query)}`, {
      method: "POST",
      headers: { origin: sender },
    });
  return { origin, port, get, open, places };
}

function statusOf(
  port: number,
  route: string,
  headers: Record<string, string>,
  method = "GET",
): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    httpRequest(
      { host: "127.0.0.1", port, path: route, headers, method },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    )
      .on("error", reject)
      .end();
  });
}

describe("入口の検証", () => {
  it("Host、ほかのサイト、GET でない要求を断る", async () => {
    const { port } = await start();
    const route = "/repositories";
    const host = `127.0.0.1:${port}`;
    expect(await statusOf(port, route, { host })).toBe(200);
    expect(await statusOf(port, route, { host: "evil.example" })).toBe(403);
    expect(await statusOf(port, "/pane", { host: "evil.example" })).toBe(403);
    for (const site of ["cross-site", "same-site", "none"])
      expect(
        await statusOf(port, route, { host, "sec-fetch-site": site }),
        site,
      ).toBe(403);
    expect(await statusOf(port, route, { host }, "POST")).toBe(405);
    expect(await statusOf(port, "/none", { host })).toBe(400);
  });

  it("画面では、埋め込んだスクリプトと p5.js だけが動く", async () => {
    const { origin } = await start();
    const response = await fetch(`${origin}/pane`);
    const policy = response.headers.get("content-security-policy") ?? "";
    expect(policy).toMatch(/script-src 'self' 'sha256-[\w+/=]+';/);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("frame-ancestors http://127.0.0.1:*");
    expect(policy).not.toContain("unsafe-eval");
    expect(await (await fetch(`${origin}/p5.min.js`)).text()).toBe("p5");
  });
});

describe("書き込む要求", () => {
  it("同じ場所からの POST だけを受け、最近の一覧に残す", async () => {
    const { get, open, places } = await start();
    const git = TestRepository.create();
    const query = { repository: git.path };
    expect((await get("/open", query)).status).toBe(405);
    expect((await open(query, "http://evil.example")).status).toBe(403);
    expect((await open(query, "http://127.0.0.1:1")).status).toBe(403);
    expect(await places.recent()).toEqual([]);
    expect((await open(query)).status).toBe(200);
    await expect.poll(() => places.recent()).toEqual([git.path]);
  });
});

describe("履歴", () => {
  it("続きを、途中でブランチが動いても同じ並びで返す", async () => {
    const { get } = await start();
    const git = TestRepository.create();
    const ids = Array.from({ length: 5 }, (_, i) => git.commit(`c${i}`));
    const repository = git.path;
    const first = await get("/graph", { repository, count: "2" });
    expect(first.body.commits.map(({ id }: { id: string }) => id)).toEqual([
      ids[4],
      ids[3],
    ]);
    git.commit("later");
    const { snapshot } = first.body;
    const next = await get("/commits", {
      repository,
      snapshot,
      skip: "2",
      count: "10",
    });
    expect(next.body.done).toBe(true);
    expect(next.body.commits.map(({ id }: { id: string }) => id)).toEqual([
      ids[2],
      ids[1],
      ids[0],
    ]);
    const position = await get("/position", {
      repository,
      snapshot,
      id: ids[0] as string,
    });
    expect(position.body).toEqual({ position: 4 });
    const none = await get("/position", {
      repository,
      snapshot,
      id: "0".repeat(40),
    });
    expect(none.body).toEqual({ position: null });
    const stale = await get("/commits", { repository, snapshot: "none" });
    expect(stale).toMatchObject({ status: 422, body: { code: "stale" } });
  });

  it("ファイルを最後に変えたコミットを返す", async () => {
    const { get } = await start();
    const git = TestRepository.create();
    git.write("*.txt", "1\n");
    git.git("add", ".");
    const id = git.commit("add");
    git.write("b.txt", "1\n");
    git.git("add", ".");
    git.commit("other");
    const ask = (file: string) =>
      get("/latest", { repository: git.path, path: file });
    expect((await ask("*.txt")).body).toEqual({ id });
    expect((await ask("none")).body).toEqual({ id: null });
  });

  it("誤りの種類を返す", async () => {
    const { get } = await start();
    const code = async (repository: string) =>
      (await get("/graph", { repository })).body.code;
    expect(await code(temporaryDirectory())).toBe("not-repository");
    expect(await code("relative")).toBe("invalid");
  });
});

describe("1 つのブランチの履歴", () => {
  /** main に取り込んだ枝と、main から分かれた feat/ui があるリポジトリ。 */
  function branched() {
    const git = TestRepository.create();
    const root = git.commit("root");
    const side = git.commitTree("side", root);
    const main = git.commitTree("merge", git.commit("next"), side);
    git.git("reset", "--quiet", "--hard", main);
    const ui = git.commitTree("ui", root);
    git.git("update-ref", "refs/heads/feat/ui", ui);
    git.git("update-ref", "refs/tags/feat/ui", root);
    return { git, root, side, main, ui };
  }
  const idsOf = ({ body }: { body: { commits: { id: string }[] } }) =>
    body.commits.map(({ id }) => id);

  it("たどれるコミットだけを、最初のコミットまで返す", async () => {
    const { get } = await start();
    const { git, root, side, main, ui } = branched();
    const repository = git.path;
    const graph = await get("/graph", { repository, ref: "branch:main" });
    expect(graph.body).toMatchObject({ ref: "branch:main", done: true });
    expect(idsOf(graph)).toHaveLength(4);
    expect(idsOf(graph)).toEqual(expect.arrayContaining([root, side, main]));
    const { snapshot } = graph.body;
    const position = await get("/position", { repository, snapshot, id: ui });
    expect(position.body).toEqual({ position: null });
    // 名前の同じタグと取り違えない
    const other = { repository, ref: "branch:feat/ui" };
    expect(idsOf(await get("/graph", other))).toEqual([ui, root]);
    expect(
      idsOf(await get("/graph", { repository, ref: "tag:feat/ui" })),
    ).toEqual([root]);
    expect(idsOf(await get("/search", { ...other, text: "e" }))).toEqual([
      ui,
      root,
    ]);
    expect(idsOf(await get("/search", { ...other, text: "merge" }))).toEqual(
      [],
    );
  });

  it("コミット前の変更は、今のブランチだけに数える", async () => {
    const { get } = await start();
    const { git } = branched();
    git.write("new.txt", "1\n");
    const changes = async (query: Record<string, string>) =>
      (await get("/graph", { repository: git.path, ...query })).body.changes;
    expect(await changes({})).toBe(1);
    expect(await changes({ ref: "branch:main" })).toBe(1);
    expect(await changes({ ref: "branch:feat/ui" })).toBe(0);
  });

  it("名前がなければ、すべてのブランチを返す", async () => {
    const { get } = await start();
    const { git, ui, main } = branched();
    for (const ref of ["branch:none", "--all", ui]) {
      const graph = await get("/graph", { repository: git.path, ref });
      expect(graph.body.ref).toBeNull();
      expect(idsOf(graph)).toEqual(expect.arrayContaining([ui, main]));
    }
  });
});

describe("リポジトリの一覧", () => {
  it("セッションの場所、直下、最近開いたものを挙げる", async () => {
    const { get, open, places } = await start();
    const parent = temporaryDirectory();
    const inner = path.join(parent, "inner");
    new TestRepository(parent).git("init", "--quiet", inner);
    const recent = TestRepository.create();
    await open({ repository: recent.path });
    await places.setSession("session-1", parent);
    await expect
      .poll(
        async () => (await get("/repositories", { session: "session-1" })).body,
      )
      .toMatchObject({
        current: null,
        directory: parent,
        repositories: [{ path: inner }, { path: recent.path }],
      });
    await places.setSession("session-1", inner);
    const { body } = await get("/repositories", { session: "session-1" });
    expect(body.current).toBe(inner);
    expect(
      (await get("/repositories", { session: "../x" })).body.directory,
    ).toBe(null);
  });
});

describe("tako が渡すセッションの場所", () => {
  it("覚えていないセッションでも、渡された場所のリポジトリを挙げる", async () => {
    const { get, places } = await start();
    const [now, before] = [TestRepository.create(), TestRepository.create()];
    const ask = async (directory: string) =>
      (await get("/repositories", { session: "session-1", directory })).body;
    expect(await ask(now.path)).toMatchObject({
      current: now.path,
      directory: now.path,
    });
    await places.setSession("session-1", before.path);
    expect((await ask(now.path)).current).toBe(now.path);
    // 消えた worktree では、覚えている場所を使う
    expect(await ask(`${now.path}-gone`)).toMatchObject({
      current: before.path,
      directory: before.path,
    });
    // 実在する場所は、リポジトリでなくてもそのまま使う
    const parent = temporaryDirectory();
    expect(await ask(parent)).toMatchObject({
      current: null,
      directory: parent,
    });
    // 絶対パスでなければ、サーバーの作業ディレクトリから読んでしまう
    expect((await ask(".")).current).toBe(before.path);
  });
});

describe("消えた場所", () => {
  it("セッションの worktree を消しても、一覧を返す", async () => {
    const { get, open, places } = await start();
    const git = TestRepository.create();
    git.commit("root");
    const tree = path.join(temporaryDirectory(), "tree");
    git.git("worktree", "add", "--quiet", "-b", "other", tree);
    await places.setSession("session-1", tree);
    await open({ repository: git.path });
    await expect.poll(() => places.recent()).toEqual([git.path]);
    const ask = async () =>
      (await get("/repositories", { session: "session-1" })).body;
    expect((await ask()).current).toBe(tree);
    git.git("worktree", "remove", tree);
    expect(await ask()).toMatchObject({
      current: null,
      repositories: [{ path: git.path }],
    });
  });

  it("ほかのリポジトリが変わり続けても、並びを忘れない", async () => {
    const { get } = await start();
    const [quiet, busy] = [TestRepository.create(), TestRepository.create()];
    const id = quiet.commit("root");
    const { snapshot } = (await get("/graph", { repository: quiet.path })).body;
    for (let count = 0; count < 9; count += 1) {
      busy.commit(`c${count}`);
      await get("/graph", { repository: busy.path });
    }
    expect(
      (await get("/position", { repository: quiet.path, snapshot, id })).body,
    ).toEqual({ position: 0 });
  });
});

describe("変化の知らせ", () => {
  it("開く前に切れた接続のために、見張りを始めない", async () => {
    const watch = vi.fn(() => () => {});
    const api = createApi({
      history: new History(),
      places: new Places(temporaryDirectory()),
      watcher: Object.assign(new Watcher(), { watch }),
    });
    const git = TestRepository.create();
    const url = new URL("http://localhost/events");
    url.searchParams.set("repository", git.path);
    const { ServerResponse, IncomingMessage } = await import("node:http");
    const { Socket } = await import("node:net");
    const response = new ServerResponse(new IncomingMessage(new Socket()));
    response.destroy();
    await api(url, response);
    expect(watch).not.toHaveBeenCalled();
  });

  it("コミット、ブランチ、作業中のファイルの変化を知らせる", async () => {
    const { origin } = await start();
    const git = TestRepository.create();
    git.write("a.txt", "1\n");
    git.git("add", ".");
    git.commit("root");
    const response = await fetch(
      `${origin}/events?${new URLSearchParams({ repository: git.path })}`,
    );
    const reader = response.body?.getReader();
    let text = "";
    void (async () => {
      for (;;) {
        const chunk = await reader?.read().catch(() => undefined);
        if (!chunk || chunk.done) return;
        text += Buffer.from(chunk.value).toString();
      }
    })();
    const count = () => text.split("data:").length - 1;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 900));
    await settle();
    // つなぐ前の変化を取りこぼさないよう、最初に 1 度知らせる
    expect(count()).toBe(1);
    for (const change of [
      () => git.write("a.txt", "2\n"),
      () => git.write("a.txt", "3\n"),
      () => git.git("branch", "side"),
      () => git.commit("next"),
    ]) {
      const before = count();
      change();
      await expect.poll(count, { timeout: 5000 }).toBeGreaterThan(before);
      await settle();
    }
  }, 30_000);
});
