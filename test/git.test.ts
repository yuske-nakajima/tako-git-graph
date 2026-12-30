import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
} from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compareCommits, readCommit } from "../src/git/commit.js";
import { MAX_PATCH_BYTES, readDiff } from "../src/git/diff.js";
import { History } from "../src/git/log.js";
import { listRefs } from "../src/git/refs.js";
import {
  listChildren,
  listWorktrees,
  openRepository,
  resolveCommit,
} from "../src/git/repository.js";
import { runGit } from "../src/git/run.js";
import { searchCommits } from "../src/git/search.js";
import { readChanges } from "../src/git/working.js";
import { fingerprint } from "../src/watch.js";
import { TestRepository, temporaryDirectory } from "./repository.js";

afterEach(() => vi.unstubAllEnvs());

/** すべてのファイルの中身と更新日時。 */
function snapshotOf(directory: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const name of readdirSync(directory, {
    recursive: true,
    encoding: "utf8",
  })) {
    const file = path.join(directory, name);
    const info = lstatSync(file);
    files.set(
      name,
      `${info.mtimeMs} ${info.isFile() ? readFileSync(file, "base64") : info.mode}`,
    );
  }
  return files;
}

/** 画面とツールが行う読み取りを、ひととおり動かす。 */
async function readEverything(directory: string): Promise<void> {
  const repository = await openRepository(directory);
  const { commits } = await new History().start(repository);
  await searchCommits(directory, { text: "a", path: "a" });
  await listWorktrees(directory);
  await readChanges(directory);
  await readDiff(directory, {});
  for (const { path: file } of (await readChanges(directory)).files)
    await readDiff(directory, { path: file });
  for (const { id } of commits) {
    await readCommit(directory, id);
    await readDiff(directory, { to: id });
  }
  await compareCommits(directory, "HEAD~1", "HEAD");
}

describe("リポジトリを変えず、設定のコマンドを動かさない", () => {
  it("フック、フィルター、外部の diff、署名の確認、監視が動かない", async () => {
    const repository = TestRepository.create();
    const directory = repository.path;
    const marks = temporaryDirectory();
    const script = (name: string) => `touch '${marks}/${name}'; cat`;
    repository.write(".gitattributes", "*.txt filter=evil diff=evil\n");
    repository.write("a.txt", "one\n");
    repository.git("add", ".");
    repository.commit("first");
    repository.write("a.txt", "two\n");
    repository.git("commit", "--quiet", "-a", "-m", "second a");
    // 署名の付いたコミットだけが、gpg.program を動かす
    const body = repository.git("cat-file", "commit", "HEAD");
    repository.write(
      "signed",
      body.replace(
        "\n\n",
        "\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n",
      ),
    );
    const signed = repository.git(
      "hash-object",
      "-t",
      "commit",
      "-w",
      "signed",
    );
    repository.git("update-ref", "refs/heads/signed", signed);
    // 同じ大きさで日時だけが違うと、git は中身を読み比べる
    repository.write("a.txt", "six\n");
    utimesSync(path.join(directory, "a.txt"), 1, 1);
    const config: Record<string, string> = {
      "filter.evil.clean": script("clean"),
      "filter.evil.smudge": script("smudge"),
      "filter.evil.process": script("process"),
      "filter.evil.required": "true",
      "filter.a=b.clean": script("clean-equal"),
      "diff.evil.textconv": script("textconv"),
      "diff.evil.command": script("command"),
      "diff.external": script("external"),
      "core.fsmonitor": script("fsmonitor"),
      "core.hooksPath": `${directory}/hooks`,
      "core.pager": script("pager"),
      "log.showSignature": "true",
      "gpg.program": script("gpg"),
    };
    for (const [key, value] of Object.entries(config))
      repository.git("config", key, value);
    mkdirSync(path.join(directory, "hooks"));
    for (const hook of ["post-index-change", "pre-commit", "post-checkout"])
      repository.write(
        `hooks/${hook}`,
        `#!/bin/sh\ntouch '${marks}/${hook}'\n`,
      );
    vi.stubEnv("GIT_EXTERNAL_DIFF", script("env-external"));
    vi.stubEnv("GIT_DIR", "/nonexistent");

    const before = snapshotOf(directory);
    await readEverything(directory);
    expect(readdirSync(marks)).toEqual([]);
    expect(snapshotOf(directory)).toEqual(before);
    const { patch } = await readDiff(directory, { path: "a.txt" });
    expect(patch).toContain("-two\n+six\n");
  });

  it("サブモジュールの中の設定も動かさない", async () => {
    const inner = TestRepository.create();
    inner.write("a.txt", "one\n");
    inner.git("add", ".");
    inner.commit("inner");
    const outer = TestRepository.create();
    outer.commit("outer");
    outer.git(
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "--quiet",
      "add",
      inner.path,
      "sub",
    );
    outer.commit("add sub");
    const marks = temporaryDirectory();
    outer.git("-C", "sub", "config", "core.fsmonitor", `touch ${marks}/x`);
    outer.write("sub/a.txt", "two\n");
    await readEverything(outer.path);
    expect(readdirSync(marks)).toEqual([]);
  });
});

describe("特殊な名前", () => {
  it("オプションやコマンドに見える名前を、名前として扱う", async () => {
    const repository = TestRepository.create();
    const mark = path.join(temporaryDirectory(), "mark");
    const files = [
      "--output=evil",
      "$(touch evil)",
      "a\nb",
      "tab\tname",
      "*.txt",
      ":(top)x",
      "<img src=x>",
      "日本語.txt",
    ];
    repository.commit("root");
    for (const file of files) repository.write(file, `${file}\n`);
    repository.write("b.txt", "other\n");
    repository.git("add", ".");
    const message = `$(touch ${mark}) <script>alert(1)</script>\n\n\u0001body\n* | \\ /`;
    const id = repository.commit(message);
    repository.git("update-ref", "refs/heads/--output=evil", id);
    repository.git("update-ref", "refs/heads/-x", id);

    const commit = await readCommit(repository.path, "--output=evil");
    expect(commit.id).toBe(id);
    expect(commit.message).toBe(message);
    expect(commit.files.map((file) => file.path).sort()).toEqual(
      [...files, "b.txt"].sort(),
    );
    for (const file of files) {
      const { patch } = await readDiff(repository.path, { to: id, path: file });
      expect(patch.match(/^diff --git /gm), file).toHaveLength(1);
      expect(patch).toContain(`+${file.split("\n")[0]}`);
    }
    const names = (await listRefs(repository.path)).map(({ name }) => name);
    expect(names.sort()).toEqual(["--output=evil", "-x", "main"]);
    expect(existsSync(mark)).toBe(false);
    expect(existsSync(path.join(repository.path, "evil"))).toBe(false);
  });

  it("ハッシュにならない指定を断る", async () => {
    const repository = TestRepository.create();
    repository.commit("root");
    for (const revision of ["", "--all", "none", "HEAD~9", "HEAD^{tree}"])
      await expect(
        resolveCommit(repository.path, revision),
        revision,
      ).rejects.toMatchObject({ code: "not-found" });
  });
});

describe("探す", () => {
  it("メッセージ、作者、ハッシュ、パスで絞り込む", async () => {
    const repository = TestRepository.create();
    repository.write("Read[me].md", "1\n");
    repository.git("add", ".");
    const first = repository.commit("First\n\nhidden Word");
    const second = repository.commit("second", "--author=Bob <b@tako.example>");
    const third = repository.commit("third");
    const ids = async (text?: string, file?: string) =>
      (
        await searchCommits(repository.path, {
          ...(text === undefined ? {} : { text }),
          ...(file === undefined ? {} : { path: file }),
        })
      ).commits.map(({ id }) => id);
    expect(await ids("hidden word")).toEqual([first]);
    expect(await ids("bob")).toEqual([second]);
    expect(await ids(third.slice(0, 8).toUpperCase())).toEqual([third]);
    expect(await ids("", "read[me]")).toEqual([first]);
    expect(await ids("", "read?me")).toEqual([]);
    expect(await ids("bob", "read")).toEqual([]);
    const limited = await searchCommits(repository.path, {}, 2);
    expect(limited).toMatchObject({ truncated: true });
    expect(limited.commits.map(({ parents }) => parents)).toEqual([
      [second],
      [],
    ]);
  });
});

describe("中断", () => {
  it("いらなくなったら、git を止める", async () => {
    const { path: directory } = TestRepository.create();
    const abort = new AbortController();
    const options = { signal: abort.signal };
    // 標準入力を待ち続ける git の代わりに、終わらないコマンドを使う
    const running = runGit(
      directory,
      ["-c", "alias.wait=!sleep 30", "wait"],
      options,
    );
    setTimeout(() => abort.abort(), 100);
    await expect(running).rejects.toMatchObject({ code: "failed" });
    await expect(
      searchCommits(directory, {}, 1, abort.signal),
    ).rejects.toMatchObject({ code: "failed" });
  });
});

describe("詳細と diff", () => {
  it("変えたファイル、名前の変更、バイナリーを返す", async () => {
    const repository = TestRepository.create();
    repository.write("old.txt", "a\nb\nc\nd\ne\n");
    repository.write("gone.txt", "x\n");
    repository.git("add", ".");
    const root = repository.commit("root");
    repository.git("mv", "old.txt", "new.txt");
    repository.write("new.txt", "a\nb\nc\nd\nE\n");
    repository.git("rm", "--quiet", "gone.txt");
    repository.write("image.bin", Buffer.from([0, 1, 2]));
    repository.git("add", ".");
    const id = repository.commit("change");
    const commit = await readCommit(repository.path, id);
    expect(commit).toMatchObject({
      parents: [root],
      boundary: false,
      total: 3,
    });
    expect(commit.files).toEqual([
      {
        path: "gone.txt",
        from: null,
        status: "deleted",
        added: 0,
        removed: 1,
      },
      {
        path: "image.bin",
        from: null,
        status: "added",
        added: null,
        removed: null,
      },
      {
        path: "new.txt",
        from: "old.txt",
        status: "renamed",
        added: 1,
        removed: 1,
      },
    ]);
    const { patch } = await readDiff(repository.path, {
      to: id,
      path: "new.txt",
    });
    expect(patch).toContain("rename from old.txt");
    expect((await readCommit(repository.path, root)).files).toHaveLength(2);
    expect(await compareCommits(repository.path, root, id)).toMatchObject({
      commits: 1,
      total: 3,
    });
  });

  it("利用者の設定で、diff の形が変わらない", async () => {
    const repository = TestRepository.create();
    repository.write("a.txt", "one\n");
    repository.git("add", ".");
    const id = repository.commit("root");
    const { patch } = await readDiff(repository.path, { to: id });
    for (const [key, value] of [
      ["color.ui", "always"],
      ["diff.noprefix", "true"],
      ["diff.mnemonicPrefix", "true"],
      ["diff.wordRegex", "."],
      ["diff.context", "0"],
      ["log.follow", "true"],
      ["format.pretty", "oneline"],
      ["log.date", "relative"],
    ] as const)
      repository.git("config", key, value);
    expect((await readDiff(repository.path, { to: id })).patch).toBe(patch);
    expect((await readCommit(repository.path, id)).files).toHaveLength(1);
  });

  it("コミット前の変更を、追跡していないファイルも含めて返す", async () => {
    const repository = TestRepository.create();
    repository.write("new.txt", "first\n");
    expect(await readChanges(repository.path)).toMatchObject({
      files: [{ path: "new.txt", status: "untracked" }],
    });
    repository.git("add", ".");
    expect(await readChanges(repository.path)).toMatchObject({
      files: [{ path: "new.txt", status: "added", added: 1 }],
    });
    repository.commit("root");
    repository.write("new.txt", "second\n");
    repository.write("free.txt", "a\nb");
    symlinkSync("/etc/hosts", path.join(repository.path, "link"));
    const changes = await readChanges(repository.path);
    expect(
      changes.files.map(({ path: file, status }) => [file, status]),
    ).toEqual([
      ["new.txt", "modified"],
      ["free.txt", "untracked"],
      ["link", "untracked"],
    ]);
    const diff = async (file: string) =>
      (await readDiff(repository.path, { path: file })).patch;
    expect(await diff("new.txt")).toContain("-first\n+second\n");
    expect(await diff("free.txt")).toBe(
      "@@ -0,0 +1,2 @@\n+a\n+b\n\\ No newline at end of file\n",
    );
    expect(await diff("link")).toContain("+/etc/hosts\n");
    const start = await new History().start(
      await openRepository(repository.path),
    );
    expect(start.changes).toBe(3);
  });

  it("大きな diff は途中で切る", async () => {
    const repository = TestRepository.create();
    repository.write("big.txt", "0123456789\n".repeat(100_000));
    repository.git("add", ".");
    const id = repository.commit("big");
    const diff = await readDiff(repository.path, { to: id });
    expect(diff.truncated).toBe(true);
    expect(diff.patch.length).toBeLessThanOrEqual(MAX_PATCH_BYTES);
    expect(diff.patch.endsWith("+0123456789\n")).toBe(true);
  });

  it("浅い clone の端では、変更を示さない", async () => {
    const origin = TestRepository.create();
    origin.commit("one");
    origin.commit("two");
    const clone = new TestRepository();
    clone.git("clone", "--quiet", "--depth=1", `file://${origin.path}`, ".");
    expect(await readCommit(clone.path, "HEAD")).toMatchObject({
      boundary: true,
      files: [],
    });
    clone.write("a.txt", "a\n");
    clone.git("add", ".");
    clone.git("commit", "--quiet", "--amend", "-m", "root");
    origin.write("b.txt", "b\n");
    origin.git("add", ".");
    origin.commit("three");
    const other = new TestRepository();
    other.git("clone", "--quiet", "--depth=1", `file://${origin.path}`, ".");
    expect(await readDiff(other.path, { to: "HEAD" })).toEqual({
      patch: "",
      truncated: false,
    });
  });

  it("追跡をやめたファイルは、削除として 1 度だけ示す", async () => {
    const repository = TestRepository.create();
    repository.write("a.txt", "a\n");
    repository.git("add", ".");
    repository.commit("root");
    repository.git("rm", "--quiet", "--cached", "a.txt");
    expect((await readChanges(repository.path)).files).toMatchObject([
      { path: "a.txt", status: "deleted" },
    ]);
    const { patch } = await readDiff(repository.path, { path: "a.txt" });
    expect(patch).toContain("-a\n");
    const start = await new History().start(
      await openRepository(repository.path),
    );
    expect(start.changes).toBe(1);
  });
});

describe("コミット前の変更の見分け", () => {
  /** a.txt だけのコミットがあるリポジトリ。 */
  function create(): TestRepository {
    const repository = TestRepository.create();
    repository.write("a.txt", "one\n");
    repository.git("add", ".");
    repository.commit("root");
    return repository;
  }
  const summary = async ({ path: directory }: TestRepository) => {
    const { files } = await readChanges(directory);
    const { changes } = await new History().start(
      await openRepository(directory),
    );
    expect(changes).toBe(files.length);
    return files.map(({ path: file, status }) => [file, status]);
  };

  it("衝突が残っているファイルを、衝突として示す", async () => {
    const repository = create();
    repository.git("checkout", "--quiet", "-b", "side");
    repository.write("a.txt", "side\n");
    repository.git("commit", "--quiet", "-a", "-m", "side");
    repository.git("checkout", "--quiet", "main");
    repository.write("a.txt", "main\n");
    repository.git("commit", "--quiet", "-a", "-m", "main");
    expect(() => repository.git("merge", "side")).toThrow();
    expect(await summary(repository)).toEqual([["a.txt", "unmerged"]]);
  });

  it("ステージしたあとに作業ツリーだけ戻したファイルも示す", async () => {
    const repository = create();
    repository.write("a.txt", "staged\n");
    repository.write("b.txt", "added\n");
    repository.git("add", ".");
    repository.write("a.txt", "one\n");
    repository.git("rm", "--quiet", "--cached", "b.txt");
    repository.git("add", "b.txt");
    rmSync(path.join(repository.path, "b.txt"));
    expect(await summary(repository)).toEqual([
      ["a.txt", "modified"],
      ["b.txt", "added"],
    ]);
    const one = await readDiff(repository.path, { path: "a.txt" });
    expect(one.patch).toContain("-one\n+staged\n");
    const { patch } = await readDiff(repository.path, {});
    expect(patch).toContain("+staged\n");
    expect(patch).toContain("+added\n");
  });

  it("一覧に入りきらない未追跡のファイルも、diff を返す", async () => {
    const repository = create();
    for (let index = 0; index < 2001; index += 1)
      repository.write(`m${index}`, "");
    repository.write("z.ts", "last\n");
    const { patch } = await readDiff(repository.path, { path: "z.ts" });
    expect(patch).toContain("+last\n");
  });

  it("Git LFS のファイルは、中身が同じなら変更としない", async () => {
    const repository = create();
    const content = "\0large\n";
    const oid = createHash("sha256").update(content).digest("hex");
    repository.write(".gitattributes", "*.bin filter=lfs\n");
    repository.write(
      "a.bin",
      `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${content.length}\n`,
    );
    repository.git("add", ".");
    repository.commit("lfs");
    repository.git("config", "filter.lfs.clean", "false");
    repository.write("a.bin", content);
    expect(await summary(repository)).toEqual([]);
    expect((await readDiff(repository.path, {})).patch).toBe("");
    expect((await readDiff(repository.path, { path: "a.bin" })).patch).toBe("");
    repository.write("a.bin", content.replace("large", "small"));
    expect(await summary(repository)).toEqual([["a.bin", "modified"]]);
  });
});

describe("一部だけの clone", () => {
  function create(filter: string): TestRepository {
    const origin = TestRepository.create();
    origin.git("config", "uploadpack.allowFilter", "true");
    for (const text of ["one", "two", "three"]) {
      origin.write("a.txt", `${text}\n`);
      origin.git("add", ".");
      origin.commit(text);
    }
    const clone = new TestRepository();
    clone.git(
      "clone",
      "--quiet",
      `--filter=${filter}`,
      `file://${origin.path}`,
      ".",
    );
    return clone;
  }

  it("中身がなくても、説明と変えたファイルの名前を返す", async () => {
    const clone = create("blob:none");
    expect(await readCommit(clone.path, "HEAD~1")).toMatchObject({
      message: "two",
      missing: true,
      files: [{ path: "a.txt", status: "modified", added: null }],
    });
    await expect(
      readDiff(clone.path, { to: "HEAD~1", path: "a.txt" }),
    ).rejects.toMatchObject({ code: "missing" });
  });

  it("ファイルの一覧がなくても、説明を返す", async () => {
    const clone = create("tree:0");
    expect(await readCommit(clone.path, "HEAD~1")).toMatchObject({
      message: "two",
      missing: true,
      files: [],
    });
  });

  it("浅い clone に履歴を足すと、並びの印と見張る値が変わる", async () => {
    const origin = TestRepository.create();
    for (const text of ["one", "two", "three"]) origin.commit(text);
    const clone = new TestRepository();
    clone.git("clone", "--quiet", "--depth=1", `file://${origin.path}`, ".");
    const repository = await openRepository(clone.path);
    const history = new History();
    const read = async () => [
      (await history.start(repository)).snapshot,
      await fingerprint(repository),
    ];
    const seen = [await read()];
    clone.git("fetch", "--quiet", "--deepen=1");
    seen.push(await read());
    clone.git("fetch", "--quiet", "--unshallow");
    seen.push(await read());
    expect(new Set(seen.map(([snapshot]) => snapshot)).size).toBe(3);
    expect(new Set(seen.map(([, value]) => value)).size).toBe(3);
    expect((await history.start(repository)).shallow).toBe(false);
  });
});

describe("リポジトリを見つける", () => {
  it("下のディレクトリーからでも、一番上を開く", async () => {
    const repository = TestRepository.create();
    mkdirSync(path.join(repository.path, "deep/er"), { recursive: true });
    expect(await openRepository(path.join(repository.path, "deep/er"))).toEqual(
      { path: repository.path, bare: false },
    );
  });

  it("worktree と bare を区別する", async () => {
    const repository = TestRepository.create();
    repository.commit("root");
    const place = path.join(temporaryDirectory(), "tree");
    repository.git("worktree", "add", "--quiet", "-b", "other", place);
    expect(await listWorktrees(repository.path)).toEqual([
      {
        path: repository.path,
        name: path.basename(repository.path),
        worktree: false,
      },
      { path: place, name: "tree", worktree: true },
    ]);
    const bare = TestRepository.create("--bare");
    expect(await openRepository(bare.path)).toEqual({
      path: bare.path,
      bare: true,
    });
    const start = await new History().start({ path: bare.path, bare: true });
    expect(start.changes).toBe(0);
  });

  it("git のディレクトリーが離れていても、作業ツリーを挙げる", async () => {
    const parent = temporaryDirectory();
    const place = path.join(parent, "work");
    mkdirSync(place);
    const repository = new TestRepository(place);
    repository.git("init", "--quiet", `--separate-git-dir=${parent}/data`);
    repository.commit("root");
    const mine = { path: place, name: "work", worktree: false };
    expect(await listWorktrees(place)).toEqual([mine]);
    const tree = path.join(parent, "tree");
    repository.git("worktree", "add", "--quiet", "-b", "other", tree);
    const other = { path: tree, name: "tree", worktree: true };
    expect(await listWorktrees(place)).toEqual([mine, other]);
    // 離れた場所の作業ツリーは、worktree の側からはわからない
    expect(await listWorktrees(tree)).toEqual([other]);
  });

  it("bare の本体を、開いたときと同じ場所で挙げる", async () => {
    const origin = TestRepository.create();
    origin.commit("root");
    const parent = new TestRepository();
    parent.git("clone", "--quiet", "--bare", origin.path, "proj/.git");
    const place = path.join(parent.path, "proj/.git");
    expect(await openRepository(path.dirname(place))).toEqual({
      path: place,
      bare: true,
    });
    expect(await listWorktrees(place)).toEqual([
      { path: place, name: "proj", worktree: false },
    ]);
  });

  it("リポジトリでない場所は断り、直下のリポジトリを挙げる", async () => {
    const parent = temporaryDirectory();
    for (const name of ["one", "two", "plain"])
      mkdirSync(path.join(parent, name));
    for (const name of ["one", "two"])
      new TestRepository(path.join(parent, name)).git("init", "--quiet");
    await expect(openRepository(parent)).rejects.toMatchObject({
      code: "not-repository",
    });
    await expect(
      openRepository(path.join(parent, "none")),
    ).rejects.toMatchObject({ code: "not-repository" });
    expect((await listChildren(parent)).map(({ name }) => name).sort()).toEqual(
      ["one", "two"],
    );
  });
});
