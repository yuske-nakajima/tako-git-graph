import type { GraphRow } from "../../layout.js";

/** 光らせているコミット。 */
export interface Spotlight {
  row: number;
  style: "pulse" | "trace" | "zoom";
  /** 動きの進み具合。0 から 1。 */
  progress: number;
}

export interface Scene {
  rows: readonly GraphRow[];
  selected: number;
  /** 範囲の始まり。なければ -1。 */
  from: number;
  /** 選んだ印の大きさ。0 から 1。 */
  mark: number;
  head: number;
  /** コミット前の変更の行。なければ -1。 */
  changes: number;
  /** 複数の親を持つ行か。 */
  isMerge: (row: number) => boolean;
  spotlight: Spotlight | null;
}

/** 何も選んでいない、空のグラフ。 */
export function createScene(isMerge: Scene["isMerge"]): Scene {
  return {
    rows: [],
    selected: -1,
    from: -1,
    mark: 1,
    head: -1,
    changes: -1,
    isMerge,
    spotlight: null,
  };
}

/** 選んだ行の、上の端と下の端。 */
export const selectedRange = ({ selected, from }: Scene): [number, number] =>
  from < 0
    ? [selected, selected]
    : [Math.min(selected, from), Math.max(selected, from)];

/** コミットから最初の親まで、行ごとに線が通る列。 */
export function tracePath(
  rows: readonly GraphRow[],
  start: number,
): { row: number; from: number; to: number }[] {
  const item = rows[start];
  const first = item?.strands.find(({ from }) => from === item.column);
  if (!item || !first) return [];
  const path: { row: number; from: number; to: number }[] = [];
  let { column } = item;
  for (let row = start; row < rows.length; row += 1) {
    if (row > start && rows[row]?.id === first.parent) break;
    const strand = rows[row]?.strands.find(
      ({ from, parent }) => from === column && parent === first.parent,
    );
    if (!strand) break;
    path.push({ row, from: strand.from, to: strand.to });
    column = strand.to;
  }
  return path;
}
