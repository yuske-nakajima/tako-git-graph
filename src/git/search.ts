import type { GraphCommit, SearchResult } from "../messages.js";
import { FIELDS, format, LOG, toCommit } from "./commit-fields.js";
import { listRefs, rangeOf, readHead } from "./refs.js";
import { runGit } from "./run.js";

export const MAX_FOUND = 5000;

export interface Search {
  /** メッセージ、作者、ハッシュのどれかに含まれる文字。 */
  text?: string;
  /** 変えたファイルのパスに含まれる文字。 */
  path?: string;
  /** 探すブランチかタグの refKey。省くか、その名前がなければ、すべてから探す。 */
  ref?: string | null;
}

/** 条件に合うコミットを探す。 */
export async function searchCommits(
  directory: string,
  { text = "", path: file = "", ref = null }: Search,
  limit = MAX_FOUND,
  signal?: AbortSignal,
): Promise<SearchResult> {
  const [head, refs] = await Promise.all([
    readHead(directory),
    listRefs(directory),
  ]);
  const { tips } = rangeOf(head, refs, ref);
  if (tips.length === 0 && !signal?.aborted)
    return { commits: [], truncated: false };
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
    { input: `${tips.join("\n")}\n`, onData, signal },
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
