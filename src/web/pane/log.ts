import { CHANGES_ID, type GraphStart } from "../../messages.js";
import type { Rows } from "./commits.js";
import { findPosition, readPage, readStart, rowsOf } from "./history.js";

/** 1 度に読むコミットの数。 */
export const PAGE = 2000;

/** 探したコミットの下に、余分に読む数。 */
const EXTRA = 200;

export type Info = Omit<GraphStart, "commits" | "done">;

export const infoOf = ({ commits: _, done: __, ...info }: GraphStart): Info =>
  info;

/** 並べる行が同じか。 */
const hasSameRows = (a: Info, b: Info) =>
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

  /**
   * リポジトリの今の状態を読む。
   * @returns 並べる行が変わらなければ、start は null
   */
  async readAgain(): Promise<{ now: GraphStart; start: GraphStart | null }> {
    const { repository, info } = this;
    const now = await readStart(repository, 0, info.ref);
    const start = hasSameRows(now, info)
      ? null
      : await readStart(repository, Math.max(PAGE, this.count), info.ref);
    return { now, start };
  }

  /** コミットのあるところまで読む。 */
  async until(id: string): Promise<boolean> {
    const isRead = () => this.rows.indexOf(id) >= 0;
    if (isRead() || this.done || id === CHANGES_ID) return isRead();
    const { repository, info } = this;
    const position = await findPosition(repository, info.snapshot, id);
    if (position === null) return false;
    while (!isRead() && !this.done)
      await this.more(Math.max(PAGE, position - this.count + EXTRA));
    return isRead();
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
