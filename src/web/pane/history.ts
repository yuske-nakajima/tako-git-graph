import {
  CHANGES_ID,
  type GraphCommit,
  type GraphPage,
  type GraphStart,
  type SearchResult,
} from "../../messages.js";
import { Rows } from "./commits.js";
import { request } from "./request.js";

export interface Filter {
  text: string;
  path: string;
}

/** 絞り込まない条件。 */
export const ALL: Filter = { text: "", path: "" };

export const isFiltering = ({ text, path }: Filter) =>
  text !== "" || path !== "";

/** コミット前の変更を表す行。 */
const changesRow = (head: string | null): GraphCommit => ({
  id: CHANGES_ID,
  parents: head ? [head] : [],
  author: "",
  email: "",
  time: 0,
  subject: "",
});

/** 画面に並べる行。コミット前の変更は、先頭に置く。 */
export function rowsOf({ changes, head, commits }: GraphStart): Rows {
  const rows = new Rows();
  if (changes > 0) rows.append([changesRow(head.commit)]);
  rows.append(commits);
  return rows;
}

/** @param ref 示すブランチかタグの refKey。すべてなら null */
export const readStart = (
  repository: string,
  count: number,
  ref: string | null,
): Promise<GraphStart> => request("/graph", { repository, count, ref });

export const readPage = (
  repository: string,
  snapshot: string,
  skip: number,
  count: number,
): Promise<GraphPage> =>
  request("/commits", { repository, snapshot, skip, count });

/** count 件に届くまで続きを足す。サーバーが 1 度に返す数には上限がある。 */
export async function extendStart(
  repository: string,
  start: GraphStart,
  count: () => number,
): Promise<void> {
  while (!start.done && start.commits.length < count()) {
    const skip = start.commits.length;
    const { commits, done } = await readPage(
      repository,
      start.snapshot,
      skip,
      count() - skip,
    );
    if (commits.length === 0) break;
    start.commits = start.commits.concat(commits);
    start.done = done;
  }
}

export const findCommits = (
  repository: string,
  filter: Filter,
  ref: string | null,
  init: RequestInit = {},
): Promise<SearchResult> =>
  request("/search", { repository, ref, ...filter }, init);

/** 履歴の先頭から数えた位置。なければ null。 */
export async function findPosition(
  repository: string,
  snapshot: string,
  id: string,
): Promise<number | null> {
  const { position } = await request<{ position: number | null }>("/position", {
    repository,
    snapshot,
    id,
  });
  return position;
}

/** 読み始めた履歴に、コミットとコミット前の変更が、すべてあるか。 */
export async function hasCommits(
  repository: string,
  { snapshot, changes, commits }: GraphStart,
  ids: readonly string[],
): Promise<boolean> {
  const has = async (id: string) =>
    id === CHANGES_ID
      ? changes > 0
      : commits.some((commit) => commit.id === id) ||
        (await findPosition(repository, snapshot, id)) !== null;
  return (await Promise.all(ids.map(has))).every(Boolean);
}
