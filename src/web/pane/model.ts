import type { SearchResult } from "../../messages.js";
import { Rows } from "./commits.js";
import { Finder } from "./finder.js";
import {
  ALL,
  extendStart,
  type Filter,
  findCommits,
  hasCommits,
  isFiltering,
  readStart,
} from "./history.js";
import { type Info, infoOf, Log, PAGE } from "./log.js";
import { codeOf } from "./request.js";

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
  /** リポジトリやブランチを切り替え始めた回数。 */
  switches = 0;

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
    const turn = this.#begin();
    this.switches += 1;
    this.#opening = turn;
    const start = await readStart(repository, PAGE, null);
    if (turn !== this.#turn) return false;
    this.repository = repository;
    this.#log = new Log(repository, start);
    this.clearFilter();
    return true;
  }

  /** 読み込み中の open をやめる。 */
  cancelOpen(): void {
    if (this.#opening === this.#turn) this.#turn += 1;
  }

  /** リポジトリの今の状態に合わせる。履歴が同じなら、コミットは読み直さない。 */
  async refresh(): Promise<boolean> {
    const { repository, info } = this;
    const log = this.#log;
    if (!repository || !info || !log) return false;
    const turn = this.#turn;
    const { now, start } = await log.readAgain();
    const found =
      start && this.filtering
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
    await this.#log?.more(count).catch(async (error) => {
      // サーバーが起動し直すと、並びの印を忘れている
      if (codeOf(error) !== "stale") throw error;
      await this.refresh();
    });
  }

  /** @param found 条件に合うコミット。絞り込まなければ null */
  #show(filter: Filter, found: SearchResult | null): void {
    this.filter = filter;
    this.truncated = found?.truncated ?? false;
    if (found) this.rows = new Rows(found.commits);
    else if (this.#log) this.rows = this.#log.rows;
  }

  #begin(): number {
    this.#finder.restart();
    this.#next = null;
    return ++this.#turn;
  }

  /**
   * 1 つのブランチかタグの履歴に切り替える。null なら、すべてを示す。
   * @returns 読んでいる間に別の表示へ移ったら false
   */
  async show(ref: string | null, filter: Filter): Promise<boolean> {
    const { repository, info } = this;
    if (!repository) return false;
    const turn = this.#begin();
    this.switches += 1;
    const next = { ref };
    this.#next = next;
    try {
      const start = await readStart(repository, PAGE, ref);
      if (turn !== this.#turn) return false;
      const found = await this.#finder.find(repository, filter, start.ref);
      if (found === undefined || turn !== this.#turn) return false;
      // 待つ間に届いた更新は、もう届かない
      if (info !== this.info) return this.show(ref, filter);
      this.#turn += 1;
      this.#log = new Log(repository, start);
      this.#show(filter, found);
      return true;
    } finally {
      if (this.#next === next) this.#next = null;
    }
  }

  /** @returns 待っているブランチの切り替えをやめたか */
  cancelShow(): boolean {
    if (!this.#next) return false;
    this.#begin();
    return true;
  }

  /** どのコミットもどこかのブランチにあれば、絞り込みを外して、すべてを示す。 */
  async showAll(ids: readonly string[]): Promise<boolean> {
    const { repository, switches, info } = this;
    if (!repository) return false;
    const start = await readStart(repository, PAGE, null);
    // 見つかるまでは、途中の検索や切り替えを止めない
    const isFound = await hasCommits(repository, start, ids);
    if (switches !== this.switches) return false;
    if (info !== this.info) return this.showAll(ids);
    if (!isFound) return false;
    this.#log = new Log(repository, start);
    this.clearFilter();
    return true;
  }

  /** 絞り込みを外す。途中の検索と切り替えはやめる。 */
  clearFilter(): void {
    this.#begin();
    this.#show(ALL, null);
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

  /** 読んであるコミットの件名。絞り込みの外にあってもよい。 */
  subjectOf(id: string): string | undefined {
    for (const rows of [this.#log?.rows, this.rows]) {
      const subject = rows?.commits[rows.indexOf(id)]?.subject;
      if (subject !== undefined) return subject;
    }
    return undefined;
  }

  /** コミットのあるところまで、すべての履歴を読む。 */
  async loadUntil(id: string): Promise<boolean> {
    const log = this.#log;
    if (!log) return false;
    const found = await log.until(id).catch(async (error) => {
      if (codeOf(error) !== "stale") throw error;
      await this.refresh();
      return this.#log?.until(id) ?? false;
    });
    // 読んでいる間に、更新か切り替えで並びが替わった
    return log === this.#log ? found : this.loadUntil(id);
  }
}
