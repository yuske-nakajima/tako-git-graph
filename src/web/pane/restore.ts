import { CHANGES_ID } from "../../messages.js";
import { messages } from "../language.js";
import type { App } from "./app.js";
import { readLocation } from "./location.js";
import { cancelShow, loadAll, showRef } from "./view.js";

/** 選ぶコミットがあるか。絞り込みの外にあっても、絞り込みは外さない。 */
async function hasCommits(app: App, ids: string[]): Promise<boolean> {
  const { model } = app;
  if (!model.filtering) return loadAll(app, ids);
  if (ids.includes(CHANGES_ID)) return (model.info?.changes ?? 0) > 0;
  for (const id of ids) if (!(await model.loadUntil(id))) return false;
  return true;
}

/** URL に書かれた場所を開く。リポジトリは、一覧にあるものだけを開く。 */
async function openLocation(
  app: App,
  text: string | null,
  isLatest: () => boolean,
): Promise<void> {
  const { repository, ref, commit, from, pointed, ...filter } =
    readLocation(text);
  const { actions } = app;
  cancelShow(app);
  if (repository) {
    if (!app.repositories.repositories.some((r) => r.path === repository)) {
      app.notice.show("place", `${messages.unlisted} ${repository}`);
      return;
    }
    await app.open(repository);
  }
  const { openings } = app;
  /** 待つ間に、次の場所が届くか、利用者が操作したか。 */
  const isOver = () =>
    !isLatest() || app.actions !== actions || app.openings !== openings;
  if (isOver()) return;
  const { ref: shown, filter: now } = app.model;
  if (ref !== shown || now.text !== filter.text || now.path !== filter.path)
    await showRef(app, ref, filter);
  if (isOver()) return;
  if (!commit) {
    app.select(null, false, "url");
    return;
  }
  const range = from && (await hasCommits(app, [commit, from])) ? from : null;
  if (!range && !(await hasCommits(app, [commit]))) return;
  if (isOver()) return;
  app.select({ id: commit, from: range }, false, pointed ? "claude" : "url");
  await app.graph.reveal(commit);
}

/** URL の場所を 1 つずつ順に開く。待つ間に次の場所が届いたら、そちらへ移る。 */
export function createRestore(
  app: App,
): (text: string | null) => Promise<void> {
  let latest = 0;
  let restoring: Promise<void> = Promise.resolve();
  return (text) => {
    const turn = ++latest;
    const isLatest = () => turn === latest;
    const next = app.viewing.hold(() =>
      restoring.then(async () => {
        if (!isLatest()) return;
        app.isRestoring = true;
        try {
          await openLocation(app, text, isLatest);
        } finally {
          app.isRestoring = false;
        }
        // 待つ間の操作と、開けなかった場所を、URL に合わせる
        if (isLatest() && app.model.repository) app.locate(true);
      }),
    );
    restoring = next.catch(() => {});
    return next;
  };
}
