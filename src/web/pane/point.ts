import {
  listenTakoPoint,
  showTakoHighlight,
  type TakoPointRequest,
} from "@yuske-nakajima/tako-plugin-kit";
import { CHANGES_ID } from "../../messages.js";
import { parseTarget, type Target } from "../../target.js";
import type { App } from "./app.js";
import type { Selection } from "./place.js";
import { codeOf, request } from "./request.js";
import { loadAll, showRef } from "./view.js";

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
    // 画面の一覧は、作ったばかりのブランチや直前のコミットに追いついていない
    for (const kind of ["heads", "remotes", "tags"]) {
      const id = await find(`refs/${kind}/${branch}`);
      if (id) return { id, from: null };
    }
    return null;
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
  const selection = await resolve(repository, target);
  if (!selection) return false;
  const ids = [selection.id, ...(selection.from ? [selection.from] : [])];
  // 画面が、直前のコミットや変更をまだ読んでいないことがある
  if (!(await loadAll(app, ids))) {
    if (await app.model.refresh()) app.show(true);
    if (!(await loadAll(app, ids))) return false;
  }
  app.select(selection, false, "claude");
  return true;
}

/** 対象のあるリポジトリを開いて選ぶ。どこにもなければ、出していたグラフに戻す。 */
async function find(app: App, target: Target): Promise<boolean> {
  const { repository: shown, ref, filter, filtering } = app.model;
  const { selection } = app.graph;
  const { actions } = app;
  const { current } = app.repositories;
  // ツールは、指定がなければセッションのリポジトリを読む。ハッシュでない名前は、
  // 画面のリポジトリでは別のものを指しうる
  const isHash = /^[0-9a-f]{7,64}$/i.test(target.commit ?? "");
  const places = target.repository
    ? [target.repository]
    : [current ?? shown, isHash ? shown : null];
  for (const place of new Set(places)) {
    if (!place) continue;
    if ((await orNull(app.tryOpen(place).then(() => true))) === null) continue;
    if (await show(app, target)) return true;
  }
  if (shown && shown !== app.model.repository) {
    await app.tryOpen(shown);
    if (ref !== null || filtering) await showRef(app, ref, filter);
    if (selection) {
      const ends = [selection.id, selection.from].filter((id) => id !== null);
      for (const id of ends) await app.model.loadUntil(id);
      if (app.actions === actions) app.select(selection, true, "kept");
    }
  }
  return false;
}

export async function point(
  app: App,
  request: TakoPointRequest,
): Promise<boolean> {
  const target = parseTarget(request.target);
  if (!target) return false;
  const isFound = await app.viewing.hold(() =>
    app.choose(() => find(app, target)),
  );
  if (!isFound) return false;
  app.notice.clear("failure");
  if (target.path && !(await app.detail.openFile(target.path))) return false;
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
    .then(async () => {
      // 移る間に読み直すと、開いた要素が入れ替わる
      const file = target.path ? await app.detail.openFile(target.path) : null;
      // 移る間に、別のコミットが選ばれた
      if (app.graph.selection !== selection) return;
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
    })
    .catch((error) => app.fail(error));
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
