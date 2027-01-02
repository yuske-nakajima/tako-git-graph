import type { Model } from "./model.js";

export interface Place {
  repository: string;
  /** コミットか、範囲の終わり。 */
  id: string;
  /** 範囲の始まり。 */
  from: string | null;
}

export interface Selection {
  id: string;
  /** 範囲の始まり。1 つだけ選んでいれば null。 */
  from: string | null;
}

/** 選んだ場所。範囲は、履歴の古いほうを始まりにする。 */
export function placeOf(
  model: Model,
  selection: Selection | null,
): Place | null {
  const { repository } = model;
  if (!selection || !repository) return null;
  const { id, from } = selection;
  if (from === null) return { repository, id, from };
  return model.isOlder(from, id)
    ? { repository, id, from }
    : { repository, id: from, from: id };
}
