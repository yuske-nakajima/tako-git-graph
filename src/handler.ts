import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type ApiParts, createApi, RequestError } from "./api.js";
import { GitError } from "./git/run.js";
import type { WebFiles } from "./package-info.js";

/** tako の画面だけに、枠に入れることを許す。 */
const FRAME_ANCESTORS = "frame-ancestors http://127.0.0.1:* http://localhost:*";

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

export function createHandler({
  web,
  ...parts
}: ApiParts & { web: WebFiles }): (
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<void> {
  const policy = contentPolicy(web);
  const read = createApi(parts);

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
    const isWrite = url.pathname === "/open";
    if (request.method !== (isWrite ? "POST" : "GET"))
      throw new RequestError(405, "invalid", "この方法では受け付けません");
    if (isWrite && request.headers.origin !== url.origin)
      throw new RequestError(403, "forbidden", "Origin が違います");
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
