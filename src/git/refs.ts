import { readFile } from "node:fs/promises";
import path from "node:path";
import { type GraphRef, type Head, type RefKind, refKey } from "../messages.js";
import { gitText } from "./run.js";

const PREFIXES: [string, RefKind][] = [
  ["refs/heads/", "branch"],
  ["refs/remotes/", "remote"],
  ["refs/tags/", "tag"],
];

/**
 * ブランチ、リモートの位置、タグ。コミットを指さないタグは除く。
 * @param contains 完全なハッシュ。このコミットを含むものに絞る
 */
export async function listRefs(
  directory: string,
  contains?: string,
): Promise<GraphRef[]> {
  const output = await gitText(directory, [
    "for-each-ref",
    ...(contains ? [`--contains=${contains}`] : []),
    "--format=%(refname)%00%(objecttype)%00%(objectname)%00%(*objecttype)%00%(*objectname)%00%(symref)",
    ...PREFIXES.map(([prefix]) => prefix),
  ]);
  return output.split("\n").flatMap((line): GraphRef[] => {
    const [ref = "", type, id = "", peeledType, peeled = "", symref] =
      line.split("\0");
    const [prefix, kind] =
      PREFIXES.find(([start]) => ref.startsWith(start)) ?? [];
    const commit =
      type === "commit" ? id : peeledType === "commit" ? peeled : "";
    if (!prefix || !kind || !commit || symref) return [];
    return [{ kind, name: ref.slice(prefix.length), commit }];
  });
}

export async function readHead(directory: string): Promise<Head> {
  const options = { allow: [1, 128] };
  const [commit, branch] = await Promise.all([
    gitText(
      directory,
      ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"],
      options,
    ),
    gitText(directory, ["symbolic-ref", "--quiet", "HEAD"], options),
  ]);
  return {
    commit: commit.trim() || null,
    branch: branch.trim().replace(/^refs\/heads\//, "") || null,
  };
}

/**
 * 浅い clone が、どこまでの履歴を持っているか。履歴を足すと変わる。
 * @returns 浅い clone でなければ空
 */
export async function readShallow(directory: string): Promise<string> {
  const place = (
    await gitText(directory, ["rev-parse", "--git-path", "shallow"])
  ).replace(/\r?\n$/, "");
  return readFile(path.resolve(directory, place), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    },
  );
}

export interface Range {
  /** 履歴を示すブランチかタグ。すべてなら null。 */
  ref: string | null;
  /** 履歴をたどる始点。 */
  tips: string[];
}

/** @param ref 示すものの refKey。その名前がなければ、すべてを示す */
export function rangeOf(
  head: Head,
  refs: GraphRef[],
  ref: string | null = null,
): Range {
  const shown = refs.find((item) => refKey(item) === ref);
  if (shown) return { ref, tips: [shown.commit] };
  const tips = refs.map(({ commit }) => commit);
  if (head.commit) tips.unshift(head.commit);
  return { ref: null, tips: [...new Set(tips)] };
}
