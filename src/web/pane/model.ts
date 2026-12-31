import { CHANGES_ID, type SearchResult } from "../../messages.js";
import { Rows } from "./commits.js";
import { Finder } from "./finder.js";
import {
  ALL,
  extendStart,
  type Filter,
  findCommits,
  findPosition,
  hasCommit,
  isFiltering,
  readStart,
} from "./history.js";
import { type Info, infoOf, Log } from "./log.js";
import { codeOf } from "./request.js";

const PAGE = 2000;
/** 探したコミットの下に、余分に読む数。 */
const EXTRA = 200;

/** 開いているリポジトリの履歴。古い返事は、新しい表示に混ぜない。 */
export class Model {
  repository: string | null = null;
  rows = new Rows();
  filter = ALL;
  truncated = false;
  /** 絞り込む前の、すべての履歴。 */
  #log: Log | null = null;
  #turn = 0;
  /** 読み込み中の open の番。 */
  #opening = 0;
  readonly #finder = new Finder();
  /** 切り替えを待っているブランチかタグ。 */
  #next: { ref: string | null } | null = null;

  get info(): Info | null {
    return this.#log?.info ?? null;
  }

  /** 示しているブランチかタグの refKey。すべてなら null。 */
  get ref(): string | null {
    return this.info?.ref ?? null;
  }

  get filtering(): boolean {
    return isFiltering(this.filter);
  }

  get done(): boolean {
    return this.filtering || (this.#log?.done ?? true);
  }

  /** @returns 読んでいる間に別の表示へ移ったら false */
  async open(repository: string): Promise<boolean> {
    const turn = ++this.#turn;
    this.#opening = turn;
    this.#finder.stop();
    const start = await readStart(repository, PAGE, null);
    if (turn !== this.#turn) return false;
    this.#turn += 1;
    this.repository = repository;
    this.#log = new Log(repository, start);
    this.#show(ALL, null);
    return true;
  }

  /** 読み込み中の open をやめる。 */
  cancelOpen(): void {
    if (this.#opening === this.#turn) this.#turn += 1;
  }

  /** リポジトリの今の状態に合わせる。履歴が同じなら、コミットは読み直さない。 */
  async refresh(): Promise<boolean> {
    const { repository } = this;
    const log = this.#log;
    if (!repository || !log) return false;
    const { info } = log;
    const turn = this.#turn;
    const now = await readStart(repository, 0, info.ref);
    const same =
      now.snapshot === info.snapshot &&
      now.head.commit === info.head.commit &&
      now.changes > 0 === info.changes > 0;
    const start = same
      ? null
      : await readStart(repository, Math.max(PAGE, log.count), info.ref);
    const found =
      !same && this.filtering
        ? await findCommits(repository, this.filter, info.ref)
        : null;
    // 待つ間に、古い並びのほうで先まで読み足していることがある
    if (start && turn === this.#turn)
      await extendStart(repository, start, () => log.count);
    // 読んでいる間に始まった表示に合わせて、読み直す
    if (turn !== this.#turn)
      return repository === this.repository && this.refresh();
    if (start) {
      this.#log = new Log(repository, start);
      if (found || !this.filtering) this.#show(this.filter, found);
    } else log.info = infoOf(now);
    return true;
  }

  async loadMore(count = PAGE): Promise<void> {
    try {
      await this.#log?.more(count);
    } catch (error) {
      // サーバーが起動し直すと、並びの印を忘れている
      if (codeOf(error) !== "stale") throw error;
      await this.refresh();
    }
  }

  /** @param found 条件に合うコミット。絞り込まなければ null */
  #show(filter: Filter, found: SearchResult | null): void {
    this.filter = filter;
    this.truncated = found?.truncated ?? false;
    this.rows = this.#log?.rows ?? new Rows();
    if (!found) return;
    this.rows = new Rows();
    this.rows.append(found.commits);
  }

  #begin(): number {
    this.#finder.restart();
    return ++this.#turn;
  }

  /**
   * 1 つのブランチかタグの履歴に切り替える。null なら、すべてを示す。
   * @param id 切り替えた先にこのコミットがなければ、切り替えない
   * @returns 切り替えなかったら false
   */
  async show(
    ref: string | null,
    filter: Filter,
    id?: string,
  ): Promise<boolean> {
    const { repository } = this;
    if (!repository) return false;
    const turn = this.#begin();
    const next = id === undefined ? { ref } : null;
    this.#next = next;
    try {
      const start = await readStart(repository, PAGE, ref);
      if (id !== undefined && !(await hasCommit(repository, start, id)))
        return false;
      if (turn !== this.#turn) return false;
      const found = await this.#finder.find(repository, filter, start.ref);
      if (found === undefined || turn !== this.#turn) return false;
      this.#turn += 1;
      this.#log = new Log(repository, start);
      this.#show(filter, found);
      return true;
    } finally {
      if (this.#next === next) this.#next = null;
    }
  }

  /** 条件に合うコミットだけにする。空の条件なら、すべてに戻す。 */
  async search(filter: Filter): Promise<boolean> {
    if (!this.repository) return false;
    if (this.#next) return this.show(this.#next.ref, filter);
    const turn = this.#begin();
    const found = await this.#finder.find(this.repository, filter, this.ref);
    if (found === undefined || turn !== this.#turn) return false;
    this.#turn += 1;
    this.#show(filter, found);
    return true;
  }

  /** 絞り込んでいても、すべての履歴の中で a が b より古いか。読んでいないものは新しいとみなす。 */
  isOlder(a: string, b: string): boolean {
    const rows = this.#log?.rows ?? this.rows;
    return rows.indexOf(a) > rows.indexOf(b);
  }

  /** コミットのあるところまで、すべての履歴を読む。 */
  async loadUntil(id: string): Promise<boolean> {
    const isRead = () => (this.#log?.rows.indexOf(id) ?? -1) >= 0;
    const isDone = () => this.#log?.done ?? true;
    if (isRead()) return true;
    if (isDone() || id === CHANGES_ID) return false;
    const find = () => findPosition(this.repository, this.info?.snapshot, id);
    const position = await find().catch(async (error) => {
      if (codeOf(error) !== "stale") throw error;
      await this.refresh();
      return find();
    });
    if (position === null) return false;
    while (!isRead() && !isDone()) {
      const count = this.#log?.count ?? 0;
      await this.loadMore(Math.max(PAGE, position - count + EXTRA));
    }
    return isRead();
  }
}
