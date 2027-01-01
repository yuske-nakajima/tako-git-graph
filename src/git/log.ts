import { createHash } from "node:crypto";
import {
  type GraphCommit,
  type GraphPage,
  type GraphStart,
  refKey,
} from "../messages.js";
import { countChanges } from "./changes.js";
import { FIELDS, format, LOG, toCommit } from "./commit-fields.js";
import { listRefs, rangeOf, readHead, readShallow } from "./refs.js";
import type { Repository } from "./repository.js";
import { GitError, gitText, runGit } from "./run.js";

export const PAGE_SIZE = 2000;
/** 1 つのリポジトリで覚えておく並びの数。 */
const MAX_SNAPSHOTS = 8;
/** 並びを覚えておくリポジトリの数。 */
const MAX_REPOSITORIES = 64;

/** 使った順に並べ、古いものから捨てる。 */
function remember<T>(
  map: Map<string, T>,
  key: string,
  value: T,
  max: number,
): void {
  map.delete(key);
  map.set(key, value);
  for (const old of [...map.keys()].slice(0, -max)) map.delete(old);
}

async function readPage(
  directory: string,
  tips: string[],
  skip: number,
  count: number,
): Promise<GraphPage> {
  // 始点を渡さないと、git は HEAD から読もうとして失敗する
  if (tips.length === 0) return { commits: [], done: true };
  const output = await gitText(
    directory,
    [
      ...LOG,
      format(FIELDS),
      `--skip=${skip}`,
      `--max-count=${count + 1}`,
      "--stdin",
    ],
    { input: `${tips.join("\n")}\n` },
  );
  const fields = output.split("\0");
  const commits: GraphCommit[] = [];
  for (let at = 0; at + FIELDS.length <= fields.length; at += FIELDS.length)
    commits.push(toCommit(fields.slice(at, at + FIELDS.length)));
  return { commits: commits.slice(0, count), done: commits.length <= count };
}

/** 途中でブランチが動いても同じ並びの続きを読めるよう、始点を覚えておく。 */
export class History {
  readonly #snapshots = new Map<string, Map<string, string[]>>();

  #tips(directory: string, snapshot: string): string[] {
    const tips = this.#snapshots.get(directory)?.get(snapshot);
    if (!tips) throw new GitError("stale", "履歴を読み直してください");
    return tips;
  }

  /** @param wanted 示すブランチかタグの refKey。すべてなら null */
  async start(
    { path: directory, bare }: Repository,
    count = PAGE_SIZE,
    wanted: string | null = null,
  ): Promise<GraphStart> {
    const [head, refs, changes, shallow] = await Promise.all([
      readHead(directory),
      listRefs(directory),
      bare ? 0 : countChanges(directory),
      readShallow(directory),
    ]);
    const { ref, tips } = rangeOf(head, refs, wanted);
    const current =
      head.branch && refKey({ kind: "branch", name: head.branch });
    const snapshot = createHash("sha256")
      .update([directory, shallow, ...tips].join("\0"))
      .digest("hex");
    const known = this.#snapshots.get(directory) ?? new Map();
    remember(known, snapshot, tips, MAX_SNAPSHOTS);
    remember(this.#snapshots, directory, known, MAX_REPOSITORIES);
    const page = await readPage(directory, tips, 0, count);
    return {
      ...page,
      snapshot,
      head,
      refs,
      ref,
      changes: ref === null || ref === current ? changes : 0,
      shallow: shallow !== "",
    };
  }

  async more(
    directory: string,
    snapshot: string,
    skip: number,
    count = PAGE_SIZE,
  ): Promise<GraphPage> {
    const tips = this.#tips(directory, snapshot);
    return readPage(directory, tips, skip, count);
  }

  /** @returns 並びの何番目か。始点からたどれなければ null */
  async position(
    directory: string,
    snapshot: string,
    id: string,
  ): Promise<number | null> {
    const tips = this.#tips(directory, snapshot);
    if (tips.length === 0) return null;
    let line = 0;
    let found: number | null = null;
    let rest = "";
    await runGit(
      directory,
      [
        "log",
        "--topo-order",
        "--no-color",
        "--no-patch",
        "--format=%H",
        "--stdin",
      ],
      {
        input: `${tips.join("\n")}\n`,
        onData: (chunk) => {
          const lines = (rest + chunk.toString("latin1")).split("\n");
          rest = lines.pop() ?? "";
          const at = lines.indexOf(id);
          if (at >= 0) found = line + at;
          line += lines.length;
          return found === null;
        },
      },
    );
    return found;
  }
}

/**
 * ファイルを最後に変えたコミット。
 * @returns どのコミットも変えていなければ null
 */
export async function latestCommit(
  directory: string,
  file: string,
): Promise<string | null> {
  const { commit } = await readHead(directory);
  if (!commit) return null;
  const output = await gitText(directory, [
    "--literal-pathspecs",
    "log",
    "-1",
    "--no-color",
    "--no-patch",
    "--format=%H",
    commit,
    "--",
    file,
  ]);
  return output.trim() || null;
}
