import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { RepositoryInfo } from "../messages.js";
import { GitError, gitText } from "./run.js";

/** 直下を探すディレクトリーの数。 */
const MAX_CHILDREN = 500;

export interface Repository {
  /** git を動かす場所。作業ツリーの一番上か、bare なら git のディレクトリー。 */
  path: string;
  bare: boolean;
}

const line = (text: string) => text.replace(/\r?\n$/, "");

/** ディレクトリーを含むリポジトリを開く。 */
export async function openRepository(directory: string): Promise<Repository> {
  if (!path.isAbsolute(directory))
    throw new GitError("invalid", "絶対パスを指定してください");
  const info = await stat(directory).catch(() => null);
  if (!info?.isDirectory())
    throw new GitError("not-repository", "ディレクトリーがありません");
  const inside = line(
    await gitText(directory, ["rev-parse", "--is-inside-work-tree"]),
  );
  if (inside === "true")
    return {
      path: line(await gitText(directory, ["rev-parse", "--show-toplevel"])),
      bare: false,
    };
  return {
    path: line(await gitText(directory, ["rev-parse", "--absolute-git-dir"])),
    bare: true,
  };
}

/** リポジトリの本体と、すべての worktree。 */
export async function listWorktrees(
  directory: string,
): Promise<RepositoryInfo[]> {
  const output = await gitText(directory, [
    "worktree",
    "list",
    "--porcelain",
    "-z",
  ]);
  const [own, common] = await Promise.all(
    ["--absolute-git-dir", "--git-common-dir"].map(async (option) =>
      path.resolve(
        directory,
        line(await gitText(directory, ["rev-parse", option])),
      ),
    ),
  );
  const found: RepositoryInfo[] = [];
  let main = true;
  for (const record of output.split("\0\0")) {
    const fields = record.split("\0");
    let place = fields[0]?.startsWith("worktree ") ? fields[0].slice(9) : null;
    if (!place) continue;
    if (main && fields.includes("bare")) {
      // 本体が proj/.git のとき、git は proj を返す
      main = false;
      place = common ?? place;
      const name = path.basename(place);
      found.push({
        path: place,
        name: name === ".git" ? path.basename(path.dirname(place)) : name,
        worktree: false,
      });
      continue;
    }
    // サブモジュールなどでは、本体の場所として git のディレクトリーが返る
    if (main && place === common) {
      main = false;
      if (own !== common) continue;
      place = (await openRepository(directory)).path;
      found.push({ path: place, name: path.basename(place), worktree: false });
      continue;
    }
    // 消えた worktree の記録も残っている
    if (!fields.some((field) => /^prunable\b/.test(field)))
      found.push({ path: place, name: path.basename(place), worktree: !main });
    main = false;
  }
  return found;
}

/** ディレクトリーの直下にあるリポジトリ。 */
export async function listChildren(
  directory: string,
): Promise<RepositoryInfo[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    () => [],
  );
  const found = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && entry.name !== ".git")
      .slice(0, MAX_CHILDREN)
      .map(async ({ name }) => {
        const place = path.join(directory, name);
        const info = await stat(path.join(place, ".git")).catch(() => null);
        return info
          ? { path: await realpath(place), name, worktree: false }
          : null;
      }),
  );
  return found.filter((item) => item !== null);
}

/**
 * コミットを指す文字を、完全なハッシュにする。
 * `-` で始まる文字も、オプションとして読ませない。
 */
export async function resolveCommit(
  directory: string,
  revision: string,
): Promise<string> {
  const id = line(
    await gitText(
      directory,
      [
        "rev-parse",
        "--verify",
        "--quiet",
        "--end-of-options",
        `${revision}^{commit}`,
      ],
      { allow: [1, 128] },
    ),
  );
  if (!/^[0-9a-f]{40,64}$/.test(id))
    throw new GitError("not-found", "コミットが見つかりません");
  return id;
}
