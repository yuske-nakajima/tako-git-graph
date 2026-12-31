import type { App } from "./app.js";
import { ALL, type Filter } from "./history.js";

/** 並べるコミットを替えたあと、選んでいたコミットのところへ戻る。 */
async function showAgain(app: App, replace: boolean): Promise<void> {
  const { graph, model } = app;
  app.notice.clear("failure");
  app.show(false);
  app.locate(replace);
  const { selection } = graph;
  if (!selection) return;
  if (!model.filtering && (await model.loadUntil(selection.id))) {
    graph.extended();
    app.showStatus();
  }
  if (selection === graph.selection)
    await graph.reveal(selection.id, { center: true });
}

/** @param isTyped 上の欄に打たれた条件か。続きを打っている途中の欄を書き換えない */
export async function filterBy(
  app: App,
  filter: Filter,
  isTyped = false,
): Promise<void> {
  if (isTyped) app.actions += 1;
  if (!(await app.model.search(filter))) return;
  if (!isTyped) app.toolbar.filter = filter;
  await showAgain(app, true);
}

/** 利用者が選んだブランチかタグだけのグラフにする。null なら、すべてに戻す。 */
export async function pickRef(app: App, ref: string | null): Promise<void> {
  app.actions += 1;
  // 打った直後の条件も、切り替えた先で使う
  if (!(await app.model.show(ref, app.toolbar.filter))) return;
  if (ref !== null) {
    app.graph.selection = null;
    app.detail.hide();
  }
  await showAgain(app, false);
}

/** URL に書かれたブランチと条件に合わせる。 */
export async function showRef(
  app: App,
  ref: string | null,
  filter: Filter,
): Promise<void> {
  if (!(await app.model.show(ref, filter))) return;
  app.toolbar.filter = filter;
  await showAgain(app, true);
}

/** 絞り込みや見ているブランチの外にあるか、まだ読んでいないコミットも並べる。 */
export async function load(app: App, id: string): Promise<boolean> {
  const { model } = app;
  if (model.rows.indexOf(id) >= 0) return true;
  let isFound = await model.loadUntil(id);
  const isOutside =
    !isFound && model.ref !== null && (await model.show(null, ALL, id));
  if (isOutside) isFound = await model.loadUntil(id);
  if (isOutside || (isFound && model.filtering)) {
    if (model.filtering) await model.search(ALL);
    app.toolbar.filter = model.filter;
    app.show(false);
  } else app.graph.extended();
  app.showStatus();
  return isFound;
}
