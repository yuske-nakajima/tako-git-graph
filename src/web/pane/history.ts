import {
  CHANGES_ID,
  type GraphCommit,
  type GraphPage,
  type GraphStart,
  type SearchResult,
} from "../../messages.js";
import { request } from "./request.js";

export interface Filter {
  text: string;
  path: string;
}

/** コミット前の変更を、先頭の行として並べる。 */
export const changesRow = (head: string | null): GraphCommit => ({
  id: CHANGES_ID,
  parents: head ? [head] : [],
  author: "",
  email: "",
  time: 0,
  subject: "",
});

export const readStart = (
  repository: string,
  count: number,
): Promise<GraphStart> => request("/graph", { repository, count });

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
  init: RequestInit = {},
): Promise<SearchResult> => request("/search", { repository, ...filter }, init);

/** 履歴の先頭から数えた位置。なければ null。 */
export async function findPosition(
  repository: string | null,
  snapshot: string | undefined,
  id: string,
): Promise<number | null> {
  const { position } = await request<{ position: number | null }>("/position", {
    repository,
    snapshot,
    id,
  });
  return position;
}
