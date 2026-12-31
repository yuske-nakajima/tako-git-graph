import { CHANGES_ID } from "../../messages.js";
import { messages } from "../language.js";
import type { App } from "./app.js";
import { load } from "./view.js";

/**
 * 押した行を選ぶ。
 * @param extend 選んでいた行からの範囲にする
 * @param replace 戻る操作の履歴に積まない
 */
export async function pick(
  app: App,
  id: string,
  extend: boolean,
  replace = false,
): Promise<void> {
  app.actions += 1;
  const { selection } = app.graph;
  const anchor = selection?.from ?? selection?.id;
  const isRange =
    extend && anchor && ![id, anchor].includes(CHANGES_ID) && anchor !== id;
  if (isRange) {
    // 絞り込んだ一覧には、まだ読んでいない古いコミットも並ぶ
    for (const end of [id, anchor]) await app.model.loadUntil(end);
    if (selection !== app.graph.selection) return;
  }
  app.select({ id, from: isRange ? anchor : null }, replace);
  await app.graph.reveal(id);
}

/** すべてを同じ一覧に並べる。途中で絞り込みが外れたら、先に読んだものも読み直す。 */
export async function loadAll(
  app: App,
  ids: readonly string[],
): Promise<boolean> {
  const isShown = () => ids.every((id) => app.model.rows.indexOf(id) >= 0);
  for (let round = 0; round < 2 && !isShown(); round += 1)
    for (const id of ids) if (!(await load(app, id))) return false;
  return isShown();
}

/** コミットを選び、画面の中央に出す。 */
export async function go(app: App, id: string): Promise<boolean> {
  app.actions += 1;
  const { switches } = app.model;
  if (!(await load(app, id))) {
    // 移る途中で別のグラフを選んだなら、見つからないことを知らせない
    if (switches !== app.model.switches) return false;
    app.notice.show("failure", messages.notFound);
    return false;
  }
  app.notice.clear("failure");
  app.select({ id, from: null });
  await app.graph.reveal(id, { center: true });
  return true;
}
