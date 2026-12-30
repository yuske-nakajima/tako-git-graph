import type { GraphRef, Head, RefKind } from "../messages.js";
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

/** 履歴をたどる始点。 */
export function tipsOf(head: Head, refs: GraphRef[]): string[] {
  const tips = refs.map(({ commit }) => commit);
  if (head.commit) tips.unshift(head.commit);
  return [...new Set(tips)];
}
