import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findRoot, isWorktree, readBranch } from "../src/git/places.js";
import { readWeb, webOf } from "../src/git/remote.js";
import { openRepository } from "../src/git/repository.js";
import { Places } from "../src/places.js";
import { Repositories } from "../src/repositories.js";
import { TestRepository, temporaryDirectory } from "./repository.js";

afterEach(() => vi.restoreAllMocks());

function createIn(parent: string, name: string): TestRepository {
  const place = path.join(parent, name);
  mkdirSync(place);
  const repository = new TestRepository(place);
  repository.git("init", "--quiet", "--initial-branch=main");
  return repository;
}

function start() {
  const places = new Places(temporaryDirectory());
  return { places, repositories: new Repositories(places, openRepository) };
}

describe("選ぶ候補", () => {
  it("セッションの場所、前に使ったもの、同じ階層の順に、ブランチを添えて挙げる", async () => {
    const { places, repositories } = start();
    const parent = temporaryDirectory();
    const [mine, next] = [createIn(parent, "mine"), createIn(parent, "next")];
    next.git("checkout", "--quiet", "-b", "feat/x");
    mkdirSync(path.join(parent, "plain"));
    const [opened, used] = [TestRepository.create(), TestRepository.create()];
    mkdirSync(path.join(used.path, "src"));
    await places.addRecent(opened.path);
    await places.setSession("session-1", path.join(used.path, "src"));
    await places.setSession("session-2", path.join(parent, "gone"));
    const found = await repositories.choices("session-3", mine.path, null);
    expect(
      found.map(({ path: place, group, branch }) => [place, group, branch]),
    ).toEqual([
      [mine.path, "session", "main"],
      [opened.path, "recent", "main"],
      [used.path, "recent", "main"],
      [next.path, "nearby", "feat/x"],
    ]);
  });

  it("worktree では、本体と同じ階層を見る", async () => {
    const { repositories } = start();
    const parent = temporaryDirectory();
    const [main, next] = [createIn(parent, "main"), createIn(parent, "next")];
    main.commit("root");
    const tree = path.join(temporaryDirectory(), "tree");
    main.git("worktree", "add", "--quiet", "-b", "side", tree);
    const found = await repositories.choices(null, null, tree);
    expect(found.map(({ path: place }) => place)).toEqual([
      main.path,
      next.path,
    ]);
  });

  it("本体が proj/.git の bare でも、proj と同じ階層を見る", async () => {
    const { repositories } = start();
    const parent = temporaryDirectory();
    const source = createIn(parent, "other");
    source.commit("root");
    const bare = path.join(parent, "proj", ".git");
    source.git("clone", "--quiet", "--bare", source.path, bare);
    const tree = path.join(parent, "proj", "side");
    source.git(
      `--git-dir=${bare}`,
      "worktree",
      "add",
      "-q",
      "-b",
      "side",
      tree,
    );
    const found = await repositories.choices(null, tree, null);
    expect(found.map(({ path: place }) => place)).toContain(source.path);
    // 作業ツリーのない proj と、本体の proj/.git を、2 つに数えない
    expect(found.filter(({ name }) => name === "proj")).toHaveLength(1);
  });

  it("proj/.git のファイルが proj/.bare を指していても、同じように扱う", async () => {
    const { places, repositories } = start();
    const parent = temporaryDirectory();
    const source = createIn(parent, "other");
    source.commit("root");
    const proj = path.join(parent, "proj");
    const bare = path.join(proj, ".bare");
    source.git("clone", "--quiet", "--bare", source.path, bare);
    writeFileSync(path.join(proj, ".git"), "gitdir: ./.bare\n");
    const tree = path.join(proj, "side");
    source.git(
      `--git-dir=${bare}`,
      "worktree",
      "add",
      "-q",
      "-b",
      "side",
      tree,
    );
    await places.setSession("session-1", proj);
    const found = await repositories.choices(null, tree, null);
    expect(found.map(({ path: place }) => place).sort()).toEqual(
      [bare, tree, source.path].sort(),
    );
  });

  it("ホームの直下は見て回らない", async () => {
    const { repositories } = start();
    const home = temporaryDirectory();
    vi.spyOn(os, "homedir").mockReturnValue(home);
    const mine = createIn(home, "mine");
    createIn(home, "next");
    const found = await repositories.choices(null, mine.path, null);
    expect(found.map(({ name }) => name)).toEqual(["mine"]);
  });

  it("消したリポジトリを挙げない", async () => {
    const { places, repositories } = start();
    const [mine, gone] = [TestRepository.create(), TestRepository.create()];
    await places.addRecent(gone.path);
    await places.setSession("session-1", gone.path);
    rmSync(gone.path, { recursive: true });
    const found = await repositories.choices(null, mine.path, null);
    expect(found.map(({ path: place }) => place)).not.toContain(gone.path);
  });
});

describe("ファイルから読む場所", () => {
  it("worktree と、ブランチから離れたものを見分ける", async () => {
    const git = TestRepository.create();
    const id = git.commit("root");
    const tree = path.join(temporaryDirectory(), "tree");
    git.git("worktree", "add", "--quiet", "-b", "side", tree);
    expect(await readBranch(tree)).toBe("side");
    expect(await isWorktree(tree)).toBe(true);
    expect(await isWorktree(git.path)).toBe(false);
    git.git("checkout", "--quiet", id);
    expect(await readBranch(git.path)).toBeNull();
    expect(await findRoot(temporaryDirectory())).toBeNull();
  });
});

describe("GitHub の場所", () => {
  it.each([
    "https://github.com/alice/demo.git",
    "https://user:pass@github.com/alice/demo",
    "git@github.com:alice/demo.git",
    "ssh://git@github.com/alice/demo.git",
    "ssh://git@ssh.github.com:443/alice/demo.git",
  ])("%s から、認証情報のない場所を作る", (remote) => {
    expect(webOf(remote)).toBe("https://github.com/alice/demo");
  });

  it.each([
    "https://gitlab.example/alice/demo.git",
    "https://github.com.evil.example/alice/demo.git",
    "/srv/github.com/alice/demo",
    "",
  ])("%s は GitHub ではない", (remote) => {
    expect(webOf(remote)).toBeNull();
  });

  it("origin がなければ null", async () => {
    const git = TestRepository.create();
    expect(await readWeb(git.path)).toBeNull();
    git.git("remote", "add", "origin", "git@github.com:alice/demo.git");
    expect(await readWeb(git.path)).toBe("https://github.com/alice/demo");
  });
});
