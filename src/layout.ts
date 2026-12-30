/** コミットを列に並べ、親へ向かう線を決める。新しいコミットが上に来る。 */

export interface Strand {
  /** この行での列。 */
  from: number;
  /** 次の行での列。 */
  to: number;
  /** 線の色の番号。 */
  color: number;
  /** 線の先にある親。 */
  parent: string;
}

export interface GraphRow {
  id: string;
  column: number;
  color: number;
  /** この行から次の行へ伸びる線。 */
  strands: Strand[];
}

/** 前後の行も含めて、線と点が占める列の数。 */
export function columnsAround(
  rows: readonly GraphRow[],
  row: number,
  margin: number,
): number {
  let columns = 1;
  for (let at = Math.max(0, row - margin); at <= row + margin; at += 1) {
    const item = rows[at];
    if (!item) break;
    columns = Math.max(columns, item.column + 1);
    for (const { from, to } of item.strands)
      columns = Math.max(columns, from + 1, to + 1);
  }
  return columns;
}

interface Lane {
  parent: string;
  color: number;
}

/** 続きを足していける、グラフの並び。 */
export class GraphLayout {
  readonly rows: GraphRow[] = [];
  /** 使っている列の数の最大。 */
  columns = 0;
  readonly #lanes: (Lane | null)[] = [];
  /** 前の行から出て、次の行での列が決まっていない線。 */
  #open: { from: number; lane: number }[] = [];
  #nextColor = 0;

  add(commits: readonly { id: string; parents: readonly string[] }[]): void {
    for (const commit of commits) this.#place(commit.id, commit.parents);
  }

  #free(from = 0): number {
    const at = this.#lanes.indexOf(null, from);
    return at < 0 ? this.#lanes.length : at;
  }

  #place(id: string, parents: readonly string[]): void {
    const waiting = this.#lanes.flatMap((lane, index) =>
      lane?.parent === id ? [index] : [],
    );
    const column = waiting[0] ?? this.#free();
    const color = this.#lanes[column]?.color ?? this.#nextColor++;
    this.#close((lane) => (waiting.includes(lane) ? column : lane));
    for (const lane of waiting) this.#lanes[lane] = null;

    this.#open = this.#lanes.flatMap((lane, index) =>
      lane ? [{ from: index, lane: index }] : [],
    );
    parents.forEach((parent, order) => {
      const joined =
        order === 0
          ? -1
          : this.#lanes.findIndex((lane) => lane?.parent === parent);
      const lane = joined >= 0 ? joined : order === 0 ? column : this.#free();
      if (joined < 0)
        this.#lanes[lane] = {
          parent,
          color: order === 0 ? color : this.#nextColor++,
        };
      this.#open.push({ from: column, lane });
    });
    while (this.#lanes.length > 0 && this.#lanes.at(-1) === null)
      this.#lanes.pop();
    this.columns = Math.max(this.columns, column + 1, this.#lanes.length);
    this.rows.push({ id, column, color, strands: [] });
  }

  /** 前の行から出た線の、この行での列を決める。 */
  #close(columnOf: (lane: number) => number): void {
    const row = this.rows.at(-1);
    if (!row) return;
    row.strands = this.#open.flatMap(({ from, lane }) => {
      const target = this.#lanes[lane];
      return target
        ? [
            {
              from,
              to: columnOf(lane),
              color: target.color,
              parent: target.parent,
            },
          ]
        : [];
    });
  }
}
