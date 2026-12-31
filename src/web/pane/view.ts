import type { App } from "./app.js";
import type { Filter } from "./history.js";

/** 選んでいるコミットと範囲の始まりまで読み、画面の中央に出す。 */
export async function showSelected(app: App): Promise<void> {
  const { graph, model } = app;
  const { selection } = graph;
  if (!selection) return;
  const { id, from } = selection;
  if (!model.filtering) {
    for (const end of from ? [id, from] : [id]) await model.loadUntil(end);
    graph.extended();
    app.showStatus();
  }
  if (selection === graph.selection) await graph.reveal(id, { center: true });
}

/** 並べるコミットを替えたあと、選んでいたコミットのところへ戻る。 */
async function showAgain(app: App, replace: boolean): Promise<void> {
  app.notice.clear("failure");
  app.show(false);
  app.locate(replace);
  await showSelected(app);
}

/**
 * 切り替えた結果を画面に出す。切り替えたブランチに、前に選んでいたコミットを残さない。
 * @param before 操作を始めたときに見ていたブランチ
 */
async function showSwitched(app: App, before: string | null): Promise<void> {
  const { ref } = app.model;
  if (ref !== before && ref !== null) {
    app.graph.selection = null;
    app.detail.hide();
  }
  await showAgain(app, ref === before);
}

/** @param isTyped 上の欄に打たれた条件か。続きを打っている途中の欄を書き換えない */
export async function filterBy(
  app: App,
  filter: Filter,
  isTyped = false,
): Promise<void> {
  if (isTyped) app.actions += 1;
  const { ref } = app.model;
  if (!(await app.model.search(filter))) return;
  if (!isTyped) app.toolbar.filter = filter;
  // ブランチの切り替えを待つ間に打たれた条件では、切り替えもここで済む
  await showSwitched(app, ref);
}

/** 利用者が選んだブランチかタグだけのグラフにする。null なら、すべてに戻す。 */
export async function pickRef(app: App, ref: string | null): Promise<void> {
  app.actions += 1;
  const before = app.model.ref;
  // 打った直後の条件も、切り替えた先で使う
  if (await app.model.show(ref, app.toolbar.filter))
    await showSwitched(app, before);
}

/** URL に書かれたブランチと条件に合わせる。 */
export async function showRef(
  app: App,
  ref: string | null,
  filter: Filter,
): Promise<void> {
  const before = app.model.ref;
  if (!(await app.model.show(ref, filter))) return;
  app.toolbar.filter = filter;
  await showSwitched(app, before);
}

/** 絞り込みや見ているブランチの外にあるか、まだ読んでいないコミットも並べる。 */
export async function load(app: App, id: string): Promise<boolean> {
  const { model } = app;
  if (model.rows.indexOf(id) >= 0) return true;
  const { switches } = model;
  const isSwitched = () => model.switches !== switches;
  let isFound = await model.loadUntil(id);
  // 見ているブランチに増えたばかりのコミットを、外にあるとみなさない
  if (!isFound && model.ref !== null && !isSwitched()) {
    if (await model.refresh()) app.show(true);
    isFound = await model.loadUntil(id);
  }
  if (isSwitched()) return model.rows.indexOf(id) >= 0;
  const isOutside = !isFound && model.ref !== null && (await model.showAll(id));
  if (isOutside || (isFound && model.filtering)) {
    if (model.filtering) model.clearFilter();
    app.toolbar.filter = model.filter;
    app.show(false);
  }
  if (isOutside) isFound = await model.loadUntil(id);
  app.graph.extended();
  app.showStatus();
  return isFound;
}
