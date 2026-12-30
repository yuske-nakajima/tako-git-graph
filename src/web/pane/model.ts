import {
  CHANGES_ID,
  type GraphPage,
  type GraphStart,
  type SearchResult,
} from "../../messages.js";
import { Rows } from "./commits.js";
import { codeOf, request } from "./request.js";

const PAGE = 2000;
/** 探したコミットの下に、余分に読む数。 */
const EXTRA = 200;

export interface Filter {
  text: string;
  path: string;
}

type Info = Omit<GraphStart, "commits" | "done">;

/** 開いているリポジトリの履歴。古い返事は、新しい表示に混ぜない。 */
export class Model {
  repository: string | null = null;
  info: Info | null = null;
  rows = new Rows();
  filter: Filter = { text: "", path: "" };
  truncated = false;
  #done = true;
  #all = new Rows();
  #loading: Promise<void> | null = null;
  #turn = 0;
  /** 読み込み中の open の番。 */
  #opening = 0;
  #searching = new AbortController();

  get filtering(): boolean {
    return this.filter.text !== "" || this.filter.path !== "";
  }

  get done(): boolean {
    return this.filtering || this.#done;
  }

  /** 読み込んだコミットの数。コミット前の変更は数えない。 */
  get #loaded(): number {
    const { commits } = this.#all;
    return commits.length - (commits[0]?.id === CHANGES_ID ? 1 : 0);
  }

  #start({ commits, done, ...info }: GraphStart): void {
    this.info = info;
    this.#done = done;
    this.#all = new Rows();
    if (info.changes > 0)
      this.#all.append([
        {
          id: CHANGES_ID,
          parents: info.head.commit ? [info.head.commit] : [],
          author: "",
          email: "",
          time: 0,
          subject: "",
        },
      ]);
    this.#all.append(commits);
    this.#loading = null;
  }

  /** count 件に届くまで続きを足す。サーバーが 1 度に返す数には上限がある。 */
  async #extend(
    repository: string,
    start: GraphStart,
    count: () => number,
  ): Promise<void> {
    while (!start.done && start.commits.length < count()) {
      const { commits, done } = await request<GraphPage>("/commits", {
        repository,
        snapshot: start.snapshot,
        skip: start.commits.length,
        count: count() - start.commits.length,
      });
      if (commits.length === 0) break;
      start.commits = start.commits.concat(commits);
      start.done = done;
    }
  }

  /** @returns 読んでいる間に別の表示へ移ったら false */
  async open(repository: string): Promise<boolean> {
    const turn = ++this.#turn;
    this.#opening = turn;
    this.#searching.abort();
    const start = await request<GraphStart>("/graph", {
      repository,
      count: PAGE,
    });
    if (turn !== this.#turn) return false;
    this.#turn += 1;
    this.repository = repository;
    this.filter = { text: "", path: "" };
    this.truncated = false;
    this.#start(start);
    this.rows = this.#all;
    return true;
  }

  /** 読み込み中の open をやめる。 */
  cancelOpen(): void {
    if (this.#opening === this.#turn) this.#turn += 1;
  }

  /** リポジトリの今の状態に合わせる。履歴が同じなら、コミットは読み直さない。 */
  async refresh(): Promise<boolean> {
    const { repository, info } = this;
    if (!repository || !info) return false;
    const turn = this.#turn;
    const now = await request<GraphStart>("/graph", { repository, count: 0 });
    const same =
      now.snapshot === info.snapshot &&
      now.head.commit === info.head.commit &&
      now.changes > 0 === info.changes > 0;
    const start = same
      ? null
      : await request<GraphStart>("/graph", {
          repository,
          count: Math.max(PAGE, this.#loaded),
        });
    const found =
      !same && this.filtering
        ? await this.#find(repository, this.filter)
        : null;
    // 待つ間に、古い並びのほうで先まで読み足していることがある
    if (start && turn === this.#turn)
      await this.#extend(repository, start, () => this.#loaded);
    // 読んでいる間に始まった表示に合わせて、読み直す
    if (turn !== this.#turn)
      return repository === this.repository && this.refresh();
    if (start) {
      this.#start(start);
      if (!this.filtering) this.rows = this.#all;
      else if (found) this.#show(found);
    } else {
      const { commits: _, done: __, ...rest } = now;
      this.info = rest;
    }
    return true;
  }

  async loadMore(count = PAGE): Promise<void> {
    if (this.#loading) return this.#loading;
    if (this.#done || !this.repository || !this.info) return;
    const rows = this.#all;
    const loading = (async () => {
      try {
        const page = await request<GraphPage>("/commits", {
          repository: this.repository,
          snapshot: this.info?.snapshot,
          skip: this.#loaded,
          count,
        });
        if (rows !== this.#all) return;
        rows.append(page.commits);
        this.#done = page.done;
      } catch (error) {
        // サーバーが起動し直すと、並びの印を忘れている
        if (codeOf(error) !== "stale") throw error;
        await this.refresh();
      } finally {
        if (rows === this.#all) this.#loading = null;
      }
    })();
    this.#loading = loading;
    return loading;
  }

  #find(
    repository: string,
    filter: Filter,
    init: RequestInit = {},
  ): Promise<SearchResult> {
    return request<SearchResult>("/search", { repository, ...filter }, init);
  }

  #show({ commits, truncated }: SearchResult): void {
    this.rows = new Rows();
    this.rows.append(commits);
    this.truncated = truncated;
  }

  /** 条件に合うコミットだけにする。空の条件なら、すべてに戻す。 */
  async search(filter: Filter): Promise<boolean> {
    if (!this.repository) return false;
    const turn = ++this.#turn;
    // 使わない検索を残すと、サーバーへの接続を使い切る
    this.#searching.abort();
    this.#searching = new AbortController();
    const { signal } = this.#searching;
    if (filter.text === "" && filter.path === "") {
      this.filter = filter;
      this.truncated = false;
      this.rows = this.#all;
      return true;
    }
    const found = await this.#find(this.repository, filter, { signal }).catch(
      (error) => {
        if (signal.aborted) return null;
        throw error;
      },
    );
    if (!found || turn !== this.#turn) return false;
    this.#turn += 1;
    this.filter = filter;
    this.#show(found);
    return true;
  }

  async #position(id: string): Promise<number | null> {
    const { position } = await request<{ position: number | null }>(
      "/position",
      { repository: this.repository, snapshot: this.info?.snapshot, id },
    );
    return position;
  }

  /** 絞り込んでいても、すべての履歴の中で a が b より古いか。読んでいないものは新しいとみなす。 */
  isOlder(a: string, b: string): boolean {
    return this.#all.indexOf(a) > this.#all.indexOf(b);
  }

  /** コミットのあるところまで、すべての履歴を読む。 */
  async loadUntil(id: string): Promise<boolean> {
    if (this.#all.indexOf(id) >= 0) return true;
    if (this.#done || !this.info || id === CHANGES_ID) return false;
    const position = await this.#position(id).catch(async (error) => {
      if (codeOf(error) !== "stale") throw error;
      await this.refresh();
      return this.#position(id);
    });
    if (position === null) return false;
    // 先に始まっていた読み込みが終わってから、足りない分を読む
    await this.#loading;
    while (this.#all.indexOf(id) < 0 && !this.#done)
      await this.loadMore(Math.max(PAGE, position - this.#loaded + EXTRA));
    return this.#all.indexOf(id) >= 0;
  }
}
