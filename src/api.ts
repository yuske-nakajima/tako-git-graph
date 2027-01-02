import { stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { compareCommits, readCommit, readMessage } from "./git/commit.js";
import { readDiff } from "./git/diff.js";
import { type History, latestCommit, PAGE_SIZE } from "./git/log.js";
import { readWeb } from "./git/remote.js";
import {
  openRepository,
  type Repository,
  resolveCommit,
} from "./git/repository.js";
import { MAX_FOUND, searchCommits } from "./git/search.js";
import { readChanges } from "./git/working.js";
import type { OpenedRepository } from "./messages.js";
import type { Places } from "./places.js";
import { Repositories } from "./repositories.js";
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

  const repositories = new Repositories(places, open);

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
      return repositories.list(query("session"), query("directory"));
    if (url.pathname === "/choices")
      return repositories.choices(
        query("session"),
        query("directory"),
        query("repository"),
      );
    const repository = await open(need("repository"));
    const directory = repository.path;
    switch (url.pathname) {
      case "/open":
        void places.addRecent(directory).catch(console.error);
        return {
          path: directory,
          web: await readWeb(directory).catch(() => null),
          bare: repository.bare,
        } satisfies OpenedRepository;
      case "/graph":
        return history.start(
          repository,
          count("count", MAX_COUNT, PAGE_SIZE),
          query("ref"),
        );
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
          {
            text: query("text") ?? "",
            path: query("path") ?? "",
            ref: query("ref"),
          },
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
      case "/message":
        return { message: await readMessage(directory, need("id")) };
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
