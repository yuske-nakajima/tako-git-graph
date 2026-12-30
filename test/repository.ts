import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

const directories: string[] = [];
afterAll(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

export function temporaryDirectory(): string {
  const directory = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "tako-git-graph-")),
  );
  directories.push(directory);
  return directory;
}

/** 利用者の設定に左右されない、テスト用のリポジトリ。 */
export class TestRepository {
  #time = 1_700_000_000;

  constructor(readonly path = temporaryDirectory()) {}

  static create(...args: string[]): TestRepository {
    const repository = new TestRepository();
    repository.git("init", "--quiet", "--initial-branch=main", ...args);
    return repository;
  }

  git(...args: string[]): string {
    return this.gitWith({}, ...args);
  }

  gitWith(env: Record<string, string>, ...args: string[]): string {
    this.#time += 60;
    const date = `${this.#time} +0000`;
    return execFileSync("git", args, {
      cwd: this.path,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
      env: {
        PATH: process.env.PATH,
        HOME: this.path,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "Alice",
        GIT_AUTHOR_EMAIL: "alice@tako.example",
        GIT_COMMITTER_NAME: "Alice",
        GIT_COMMITTER_EMAIL: "alice@tako.example",
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
        ...env,
      },
    }).trimEnd();
  }

  write(name: string, content: string | Buffer): void {
    writeFileSync(path.join(this.path, name), content);
  }

  /** 空のコミットを作り、ハッシュを返す。 */
  commit(message: string, ...args: string[]): string {
    this.git("commit", "--quiet", "--allow-empty", "-m", message, ...args);
    return this.git("rev-parse", "HEAD");
  }

  /** 親を自由に決めたコミットを作る。ブランチは動かさない。 */
  commitTree(message: string, ...parents: string[]): string {
    const tree = this.git("mktree", "--missing");
    return this.git(
      "commit-tree",
      tree,
      "-m",
      message,
      ...parents.flatMap((parent) => ["-p", parent]),
    );
  }
}
