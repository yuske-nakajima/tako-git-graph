import { CHANGES_ID, type GraphStart } from "../../messages.js";
import type { Rows } from "./commits.js";
import { readPage, rowsOf } from "./history.js";

export type Info = Omit<GraphStart, "commits" | "done">;

export const infoOf = ({ commits: _, done: __, ...info }: GraphStart): Info =>
  info;

/** 並べる行が同じか。 */
export const hasSameRows = (a: Info, b: Info) =>
  a.snapshot === b.snapshot &&
  a.head.commit === b.head.commit &&
  a.changes > 0 === b.changes > 0;

/** 1 つの並びで、先頭から読み込んだ履歴。 */
export class Log {
  info: Info;
  readonly rows: Rows;
  done: boolean;
  #loading: Promise<void> | null = null;

  constructor(
    private readonly repository: string,
    start: GraphStart,
  ) {
    this.info = infoOf(start);
    this.rows = rowsOf(start);
    this.done = start.done;
  }

  /** 読み込んだコミットの数。コミット前の変更は数えない。 */
  get count(): number {
    const { commits } = this.rows;
    return commits.length - (commits[0]?.id === CHANGES_ID ? 1 : 0);
  }

  /** 続きを読む。読んでいる途中なら、それが終わるのを待つ。 */
  async more(count: number): Promise<void> {
    if (this.done) return;
    this.#loading ??= this.#read(count).finally(() => {
      this.#loading = null;
    });
    return this.#loading;
  }

  async #read(count: number): Promise<void> {
    const { commits, done } = await readPage(
      this.repository,
      this.info.snapshot,
      this.count,
      count,
    );
    this.rows.append(commits);
    this.done = done;
  }
}
