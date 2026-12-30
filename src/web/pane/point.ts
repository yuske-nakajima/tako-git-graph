import {
  listenTakoPoint,
  showTakoHighlight,
  type TakoPointRequest,
} from "@yuske-nakajima/tako-plugin-kit";
import { CHANGES_ID } from "../../messages.js";
import { parseTarget, type Target } from "../../target.js";
import type { App } from "./app.js";
import type { Selection } from "./graph.js";
import { codeOf, request } from "./request.js";

/** zoom で光らせるときの拡大率。 */
const ZOOM = 1.5;
/** 指した行の文字を読める拡大率。これより縮めていたら、ここまで拡大する。 */
const READABLE = 0.75;

/** 見つからないだけなら null。読めなかったときは、理由を画面に出せるよう投げる。 */
const orNull = <T>(value: Promise<T>): Promise<T | null> =>
  value.catch((error) => {
    if (["not-found", "not-repository"].includes(codeOf(error) ?? ""))
      return null;
    throw error;
  });

async function resolve(
  repository: string,
  target: Target,
  app: App,
): Promise<Selection | null> {
  const { commit, from, branch, changes, path } = target;
  if (changes) return { id: CHANGES_ID, from: null };
  const find = async (revision: string) =>
    (
      await orNull(
        request<{ id: string }>("/resolve", { repository, revision }),
      )
    )?.id ?? null;
  if (commit) {
    const [id, start] = await Promise.all([
      find(commit),
      from ? find(from) : null,
    ]);
    if (!id || (from && !start)) return null;
    return { id, from: start === id ? null : start };
  }
  if (branch) {
    const refs = app.model.info?.refs ?? [];
    const ref = ["branch", "remote", "tag"]
      .map((kind) => refs.find((r) => r.kind === kind && r.name === branch))
      .find(Boolean);
    return ref ? { id: ref.commit, from: null } : null;
  }
  const { id } = await request<{ id: string | null }>("/latest", {
    repository,
    path,
  });
  return id ? { id, from: null } : null;
}

async function show(app: App, target: Target): Promise<boolean> {
  const { repository } = app.model;
  if (!repository) return false;
  const selection = await resolve(repository, target, app);
  if (!selection) return false;
  const { id, from } = selection;
  // 画面が、直前のコミットや変更をまだ読んでいないことがある
  if (!(await app.load(id)) || (from && !(await app.load(from)))) {
    if (await app.model.refresh()) app.reload();
    if (!(await app.load(id)) || (from && !(await app.load(from))))
      return false;
  }
  app.select(selection);
  return true;
}

async function point(app: App, request: TakoPointRequest): Promise<boolean> {
  const target = parseTarget(request.target);
  if (!target) return false;
  const shown = app.model.repository;
  // リポジトリの指定がなければ、画面のもの、セッションのものの順に探す
  const places = target.repository
    ? [target.repository]
    : [shown, app.repositories.current];
  let found = false;
  for (const place of new Set(places)) {
    if (!place) continue;
    if ((await orNull(app.open(place).then(() => true))) === null) continue;
    found = await show(app, target);
    if (found) break;
  }
  if (!found) {
    if (shown && shown !== app.model.repository) await app.open(shown);
    return false;
  }
  app.notify(null);
  const file = target.path ? await app.detail.openFile(target.path) : null;
  if (target.path && !file) return false;
  const { selection, camera } = app.graph;
  if (!selection) return false;
  const { kind, style, message } = request;
  const isHighlight = kind === "highlight";
  // カメラが着いてから光らせる。着くのを待たずに答える
  void app.graph
    .reveal(selection.id, {
      center: true,
      scale:
        isHighlight && style === "zoom"
          ? Math.max(ZOOM, camera.scale)
          : camera.scale < READABLE
            ? 1
            : camera.scale,
    })
    .then(() => {
      if (!isHighlight) {
        file?.scrollIntoView({ block: "start" });
        return;
      }
      app.graph.spotlight(style, file ? null : message);
      if (file)
        showTakoHighlight(file.querySelector("summary") ?? file, {
          style,
          message,
          reducedMotion: camera.reducedMotion,
        });
    });
  return true;
}

/** Claude の指し示しを受ける。前の依頼が終わってから、次に取りかかる。 */
export function listenPoint(app: App, ready: Promise<unknown>): void {
  let last: Promise<unknown> = ready;
  const run = (request: TakoPointRequest): Promise<boolean> => {
    const next = last.then(() => point(app, request));
    last = next.catch((error) => app.fail(error));
    return next;
  };
  listenTakoPoint({
    "git-graph.navigate": run,
    "git-graph.highlight": run,
  });
}
