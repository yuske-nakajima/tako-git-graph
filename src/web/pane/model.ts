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
import { hasSameRows, type Info, infoOf, Log } from "./log.js";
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
    const { repository, info } = this;
    const log = this.#log;
    if (!repository || !info || !log) return false;
    const turn = this.#turn;
    const now = await readStart(repository, 0, info.ref);
    const start = hasSameRows(now, info)
      ? null
      : await readStart(repository, Math.max(PAGE, log.count), info.ref);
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
    const { repository } = this;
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
      this.#turn += 1;
      this.#log = new Log(repository, start);
      this.#show(filter, found);
      return true;
    } finally {
      if (this.#next === next) this.#next = null;
    }
  }

  /** コミットがどこかのブランチにあれば、絞り込みを外して、すべてを示す。 */
  async showAll(id: string): Promise<boolean> {
    const { repository } = this;
    if (!repository) return false;
    const turn = this.#turn;
    const start = await readStart(repository, PAGE, null);
    // 見つかるまでは、途中の検索や切り替えを止めない
    if (!(await hasCommit(repository, start, id)) || turn !== this.#turn)
      return false;
    this.#begin();
    this.#log = new Log(repository, start);
    this.#show(ALL, null);
    return true;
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
      const rest = position - (this.#log?.count ?? 0);
      await this.loadMore(Math.max(PAGE, rest + EXTRA));
    }
    return isRead();
  }
}
