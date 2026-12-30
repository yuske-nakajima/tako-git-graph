import { stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import path from "node:path";
import { compareCommits, readCommit } from "./git/commit.js";
import { readDiff } from "./git/diff.js";
import { type History, latestCommit, PAGE_SIZE } from "./git/log.js";
import {
  listChildren,
  listWorktrees,
  openRepository,
  type Repository,
  resolveCommit,
} from "./git/repository.js";
import { MAX_FOUND, searchCommits } from "./git/search.js";
import { readChanges } from "./git/working.js";
import type { RepositoryInfo, RepositoryList } from "./messages.js";
import type { Places } from "./places.js";
import type { Watcher } from "./watch.js";

/** 開き直すときに 1 度に読む、コミットの数の上限。 */
const MAX_COUNT = 50_000;

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** 画面が返事を待つのをやめたら、中断を知らせる。 */
function closed(response: ServerResponse): AbortSignal {
  const abort = new AbortController();
  if (response.destroyed) abort.abort();
  response.on("close", () => abort.abort());
  return abort.signal;
}

export interface ApiParts {
  history: History;
  places: Places;
  watcher: Watcher;
}

/** 画面が読む経路。返す値がなければ、返事はこの中で書いている。 */
export function createApi({
  history,
  places,
  watcher,
}: ApiParts): (url: URL, response: ServerResponse) => Promise<unknown> {
  const opened = new Map<string, Repository>();

  const open = async (directory: string): Promise<Repository> => {
    const known = opened.get(directory);
    if (known) {
      const info = await stat(known.path).catch(() => null);
      if (info?.isDirectory()) return known;
      opened.delete(directory);
    }
    const repository = await openRepository(directory);
    opened.set(repository.path, repository);
    return repository;
  };

  /** 切り替えられるリポジトリ。セッションの場所にあるものを先に並べる。 */
  const listRepositories = async (
    session: string | null,
    place: string | null,
  ): Promise<RepositoryList> => {
    const known = session ? await places.session(session) : null;
    const given = place && path.isAbsolute(place) ? place : null;
    let directory = given ?? known;
    let current = directory ? await open(directory).catch(() => null) : null;
    // 消えた worktree などでは、覚えている場所を使う
    if (!current && known && known !== directory) {
      current = await open(known).catch(() => null);
      if (current) directory = known;
    }
    const found = new Map<string, RepositoryInfo>();
    const add = (items: RepositoryInfo[]) => {
      for (const item of items)
        if (!found.has(item.path)) found.set(item.path, item);
    };
    if (current) add(await listWorktrees(current.path).catch(() => []));
    if (directory) add(await listChildren(directory));
    for (const place of await places.recent()) {
      if (found.has(place)) continue;
      // 消したリポジトリは、一覧に出さない
      const items = await listWorktrees(place).catch(() => []);
      add(items.filter((item) => item.path === place));
    }
    return {
      current: current?.path ?? null,
      directory,
      repositories: [...found.values()],
    };
  };

  const sendChanges = (response: ServerResponse, repository: Repository) => {
    // 開いている間に切れた接続には、close がもう届かない
    if (response.destroyed) return;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(":\n\n");
    const stop = watcher.watch(repository, () =>
      response.write("data: {}\n\n"),
    );
    response.on("close", stop);
  };

  return async (url: URL, response: ServerResponse): Promise<unknown> => {
    const query = (name: string) => url.searchParams.get(name);
    const need = (name: string): string => {
      const value = query(name);
      if (value) return value;
      throw new RequestError(400, "invalid", `${name} を指定してください`);
    };
    const count = (name: string, max: number, fallback: number) => {
      const value = Number(query(name) ?? fallback);
      if (Number.isInteger(value) && value >= 0) return Math.min(value, max);
      throw new RequestError(400, "invalid", `${name} を読めません`);
    };
    if (url.pathname === "/repositories")
      return listRepositories(query("session"), query("directory"));
    const repository = await open(need("repository"));
    const directory = repository.path;
    switch (url.pathname) {
      case "/open":
        void places.addRecent(directory).catch(console.error);
        return { path: directory };
      case "/graph":
        return history.start(repository, count("count", MAX_COUNT, PAGE_SIZE));
      case "/commits":
        return history.more(
          directory,
          need("snapshot"),
          count("skip", Number.MAX_SAFE_INTEGER, 0),
          count("count", MAX_COUNT, PAGE_SIZE),
        );
      case "/search":
        return searchCommits(
          directory,
          { text: query("text") ?? "", path: query("path") ?? "" },
          MAX_FOUND,
          closed(response),
        );
      case "/position":
        return {
          position: await history.position(
            directory,
            need("snapshot"),
            need("id"),
          ),
        };
      case "/resolve":
        return { id: await resolveCommit(directory, need("revision")) };
      case "/latest":
        return { id: await latestCommit(directory, need("path")) };
      case "/commit":
        return readCommit(directory, need("id"));
      case "/comparison":
        return compareCommits(directory, need("from"), need("to"));
      case "/changes":
        return readChanges(directory);
      case "/diff": {
        const [from, to] = [query("from"), query("to")];
        return readDiff(directory, {
          path: need("path"),
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
        });
      }
      case "/events":
        sendChanges(response, repository);
        return undefined;
      default:
        throw new RequestError(404, "not-found", "見つかりません");
    }
  };
}
