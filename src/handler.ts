import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  compareCommits,
  readChanges,
  readCommit,
  readDiff,
} from "./git/diff.js";
import {
  type History,
  latestCommit,
  PAGE_SIZE,
  searchCommits,
} from "./git/log.js";
import {
  listChildren,
  listWorktrees,
  openRepository,
  type Repository,
  resolveCommit,
} from "./git/repository.js";
import { GitError } from "./git/run.js";
import type { RepositoryInfo, RepositoryList } from "./messages.js";
import type { WebFiles } from "./package-info.js";
import type { Places } from "./places.js";
import type { Watcher } from "./watch.js";

/** tako の画面だけに、枠に入れることを許す。 */
const FRAME_ANCESTORS = "frame-ancestors http://127.0.0.1:* http://localhost:*";
/** 開き直すときに 1 度に読む、コミットの数の上限。 */
const MAX_COUNT = 50_000;

class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const integrity = (content: string | Buffer) =>
  `'sha256-${createHash("sha256").update(content).digest("base64")}'`;

/** ビルドで埋め込んだスクリプトと p5.js だけを動かす。外へは何も送らせない。 */
function contentPolicy({ pane }: WebFiles): string {
  const scripts = [
    ...pane.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi),
  ].flatMap(([, script]) => (script ? [integrity(script)] : []));
  return [
    "default-src 'none'",
    `script-src 'self' ${scripts.join(" ")}`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    FRAME_ANCESTORS,
  ].join("; ");
}

/** DNS rebinding で別のサイトから読まれないよう、Host を確かめる。 */
function isLocalHost(host: string | undefined): host is string {
  return (
    host !== undefined && /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host)
  );
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response
    .writeHead(status, { "content-type": "application/json; charset=utf-8" })
    .end(JSON.stringify(body));
}

export interface HandlerParts {
  web: WebFiles;
  history: History;
  places: Places;
  watcher: Watcher;
}

export function createHandler({
  web,
  history,
  places,
  watcher,
}: HandlerParts): (
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<void> {
  const policy = contentPolicy(web);
  const opened = new Map<string, Repository>();

  const open = async (directory: string): Promise<Repository> => {
    const known = opened.get(directory);
    if (known) return known;
    const repository = await openRepository(directory);
    opened.set(repository.path, repository);
    return repository;
  };

  /** 切り替えられるリポジトリ。セッションの場所にあるものを先に並べる。 */
  const listRepositories = async (
    session: string | null,
  ): Promise<RepositoryList> => {
    const directory = session ? await places.session(session) : null;
    const current = directory ? await open(directory).catch(() => null) : null;
    const found = new Map<string, RepositoryInfo>();
    const add = (items: RepositoryInfo[]) => {
      for (const item of items)
        if (!found.has(item.path)) found.set(item.path, item);
    };
    if (current) add(await listWorktrees(current.path));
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
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(":\n\n");
    const stop = watcher.watch(repository, () =>
      response.write("data: {}\n\n"),
    );
    response.on("close", stop);
  };

  const read = async (url: URL, response: ServerResponse): Promise<unknown> => {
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
      return listRepositories(query("session"));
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
        return searchCommits(directory, {
          text: query("text") ?? "",
          path: query("path") ?? "",
        });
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

  const route = async (request: IncomingMessage, response: ServerResponse) => {
    const { host } = request.headers;
    if (!isLocalHost(host))
      throw new RequestError(403, "forbidden", "Host が違います");
    // ほかのサイトは、返事を読めなくても git を動かせてしまう
    const site = request.headers["sec-fetch-site"];
    let url: URL;
    try {
      url = new URL(request.url ?? "", `http://${host}`);
    } catch {
      throw new RequestError(400, "invalid", "URL を読めません");
    }
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "no-referrer");
    response.setHeader("cache-control", "no-store");
    if (request.method !== "GET")
      throw new RequestError(405, "invalid", "GET だけを受け付けます");
    if (url.pathname === "/pane") {
      response
        .writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": policy,
        })
        .end(web.pane);
      return;
    }
    if (site !== undefined && site !== "same-origin")
      throw new RequestError(403, "forbidden", "ほかのサイトからは読めません");
    if (url.pathname === "/p5.min.js") {
      response
        .writeHead(200, { "content-type": "text/javascript; charset=utf-8" })
        .end(web.p5);
      return;
    }
    const body = await read(url, response);
    if (body !== undefined) sendJson(response, 200, body);
  };

  return async (request, response) => {
    try {
      await route(request, response);
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof RequestError || error instanceof GitError) {
        const status = error instanceof RequestError ? error.status : 422;
        sendJson(response, status, {
          code: error.code,
          message: error.message,
        });
        return;
      }
      console.error(error);
      sendJson(response, 500, { code: "failed", message: "読めませんでした" });
    }
  };
}
