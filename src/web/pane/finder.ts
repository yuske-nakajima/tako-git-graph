import type { SearchResult } from "../../messages.js";
import { type Filter, findCommits, isFiltering } from "./history.js";

/** 続けて探すとき、前の検索をやめる。 */
export class Finder {
  #searching = new AbortController();

  /** 使わない検索を残すと、サーバーへの接続を使い切る。 */
  stop(): void {
    this.#searching.abort();
  }

  restart(): void {
    this.stop();
    this.#searching = new AbortController();
  }

  /** @returns 絞り込まない条件なら null。途中でやめたら undefined */
  async find(
    repository: string,
    filter: Filter,
    ref: string | null,
  ): Promise<SearchResult | null | undefined> {
    const { signal } = this.#searching;
    if (!isFiltering(filter)) return null;
    return findCommits(repository, filter, ref, { signal }).catch((error) => {
      if (signal.aborted) return undefined;
      throw error;
    });
  }
}
