import { createHash } from "node:crypto";
import type {
  GraphCommit,
  GraphPage,
  GraphRef,
  GraphStart,
  Head,
  RefKind,
  SearchResult,
} from "../messages.js";
import { countChanges } from "./changes.js";
import type { Repository } from "./repository.js";
import { GitError, gitText, runGit } from "./run.js";

export const PAGE_SIZE = 2000;
export const MAX_FOUND = 5000;
/** 1 つのリポジトリで覚えておく並びの数。 */
const MAX_SNAPSHOTS = 8;

/** 区切りの NUL は、コミットの中に現れない。`-z` で、コミットの間も NUL になる。 */
const FIELDS = ["%H", "%P", "%an", "%ae", "%at", "%s"];
const format = (fields: string[]) => `--format=tformat:${fields.join("%x00")}`;
const LOG = [
  "log",
  "-z",
  "--topo-order",
  "--no-color",
  "--no-notes",
  "--encoding=UTF-8",
];

function toCommit(fields: string[]): GraphCommit {
  const [id = "", parents = "", author = "", email = "", time = "0"] = fields;
  return {
    id,
    // 同じ親を 2 度書いたコミットも作れる
    parents: [...new Set(parents.split(" ").filter(Boolean))],
    author,
    email,
    time: Number(time),
    subject: fields[5] ?? "",
  };
}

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

function tipsOf(head: Head, refs: GraphRef[]): string[] {
  const tips = refs.map(({ commit }) => commit);
  if (head.commit) tips.unshift(head.commit);
  return [...new Set(tips)];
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
  readonly #snapshots = new Map<string, string[]>();

  async start(
    { path: directory, bare }: Repository,
    count = PAGE_SIZE,
  ): Promise<GraphStart> {
    const [head, refs, changes, shallow] = await Promise.all([
      readHead(directory),
      listRefs(directory),
      bare ? 0 : countChanges(directory),
      gitText(directory, ["rev-parse", "--is-shallow-repository"]),
    ]);
    const tips = tipsOf(head, refs);
    const snapshot = createHash("sha256")
      .update([directory, ...tips].join("\0"))
      .digest("hex");
    this.#snapshots.delete(snapshot);
    this.#snapshots.set(snapshot, tips);
    for (const old of [...this.#snapshots.keys()].slice(0, -MAX_SNAPSHOTS))
      this.#snapshots.delete(old);
    const page = await readPage(directory, tips, 0, count);
    return {
      ...page,
      snapshot,
      head,
      refs,
      changes,
      shallow: shallow.trim() === "true",
    };
  }

  async more(
    directory: string,
    snapshot: string,
    skip: number,
    count = PAGE_SIZE,
  ): Promise<GraphPage> {
    const tips = this.#snapshots.get(snapshot);
    if (!tips) throw new GitError("stale", "履歴を読み直してください");
    return readPage(directory, tips, skip, count);
  }

  /** @returns 並びの何番目か。どのブランチからもたどれなければ null */
  async position(
    directory: string,
    snapshot: string,
    id: string,
  ): Promise<number | null> {
    const tips = this.#snapshots.get(snapshot);
    if (!tips) throw new GitError("stale", "履歴を読み直してください");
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

export interface Search {
  /** メッセージ、作者、ハッシュのどれかに含まれる文字。 */
  text?: string;
  /** 変えたファイルのパスに含まれる文字。 */
  path?: string;
}

/** すべてのブランチから、条件に合うコミットを探す。 */
export async function searchCommits(
  directory: string,
  { text = "", path: file = "" }: Search,
  limit = MAX_FOUND,
): Promise<SearchResult> {
  const [head, refs] = await Promise.all([
    readHead(directory),
    listRefs(directory),
  ]);
  const tips = tipsOf(head, refs);
  if (tips.length === 0) return { commits: [], truncated: false };
  const wanted = text.trim().toLowerCase();
  const place = file.trim();
  const found: GraphCommit[] = [];
  const fields = [...FIELDS, "%B"];
  let rest: Buffer = Buffer.alloc(0);
  let record: string[] = [];
  const onData = (chunk: Buffer): boolean => {
    let data = Buffer.concat([rest, chunk]);
    for (let end = data.indexOf(0); end >= 0; end = data.indexOf(0)) {
      record.push(data.toString("utf8", 0, end));
      data = data.subarray(end + 1);
      if (record.length < fields.length) continue;
      const [id = "", , author = "", email = "", , , message = ""] = record;
      if (
        id.startsWith(wanted) ||
        [author, email, message].some((value) =>
          value.toLowerCase().includes(wanted),
        )
      )
        found.push(toCommit(record));
      record = [];
      if (found.length > limit) return false;
    }
    rest = data;
    return true;
  };
  await runGit(
    directory,
    [
      ...LOG,
      format(fields),
      // 打ち消し合って消えた変更も探せるよう、枝を省かせない
      ...(place ? ["--full-history"] : []),
      "--stdin",
      ...(place
        ? ["--", `:(top,icase)*${place.replace(/[\\*?[\]]/g, "\\$&")}*`]
        : []),
    ],
    { input: `${tips.join("\n")}\n`, onData },
  );
  const commits = found.slice(0, limit);
  const ids = new Set(commits.map(({ id }) => id));
  return {
    // 見つかったもの同士のつながりだけを残す
    commits: commits.map((commit) => ({
      ...commit,
      parents: commit.parents.filter((parent) => ids.has(parent)),
    })),
    truncated: found.length > limit,
  };
}
