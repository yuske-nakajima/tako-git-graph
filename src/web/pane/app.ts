import { setTakoLocation } from "@yuske-nakajima/tako-plugin-kit";
import { CHANGES_ID, type RepositoryList } from "../../messages.js";
import { messages } from "../language.js";
import type { Place } from "./ask.js";
import { Detail } from "./detail.js";
import { need } from "./dom.js";
import { Graph, type Selection } from "./graph.js";
import { type Location, writeLocation } from "./location.js";
import { type Filter, Model } from "./model.js";
import { reasonOf, request } from "./request.js";
import { Toolbar } from "./toolbar.js";

/** グラフ、詳細、上の欄をつなぐ。 */
export class App {
  readonly model = new Model();
  readonly graph: Graph;
  readonly detail: Detail;
  readonly #toolbar: Toolbar;
  readonly #list = need("list");
  readonly #notice = need("notice");
  readonly #empty = need("empty");
  repositories: RepositoryList = {
    current: null,
    directory: null,
    repositories: [],
  };
  session: string | null = null;
  #events: EventSource | null = null;
  #refreshing: Promise<void> | null = null;
  #again = false;

  constructor() {
    this.graph = new Graph(this.model, {
      onPick: (id, extend) => void this.pick(id, extend),
      onError: (error) => this.fail(error),
      onLoad: () => this.#showStatus(),
    });
    this.detail = new Detail({
      onClose: () => {
        this.select(null);
        this.#list.focus();
      },
      onJump: (id) => void this.go(id).catch((error) => this.fail(error)),
    });
    this.#toolbar = new Toolbar({
      onRepository: (path) =>
        void this.open(path).catch((error) => {
          this.fail(error);
          this.#toolbar.setRepositories(
            this.repositories,
            this.model.repository,
          );
        }),
      onFilter: (filter) =>
        void this.filter(filter).catch((error) => this.fail(error)),
      onJump: (id) => void this.go(id).catch((error) => this.fail(error)),
      onHead: () => {
        const head = this.model.info?.head.commit;
        if (head) void this.go(head).catch((error) => this.fail(error));
      },
      onZoom: (factor) => {
        const { camera } = this.graph;
        camera.zoomAt(factor, 0, camera.height / 2);
      },
    });
    this.#list.setAttribute("aria-label", messages.history);
    this.#list.setAttribute("aria-description", messages.historyHint);
    this.#showStatus();
  }

  notify(text: string | null): void {
    this.#notice.hidden = text === null;
    this.#notice.textContent = text;
  }

  fail(error: unknown): void {
    console.error(error);
    this.notify(reasonOf(error));
  }

  #showStatus(): void {
    const { info, rows, filtering, truncated, done } = this.model;
    const count = rows.commits.length - (rows.indexOf(CHANGES_ID) >= 0 ? 1 : 0);
    need("status").textContent = !info
      ? ""
      : [
          filtering
            ? messages.found(count, truncated)
            : messages.loaded(count, done),
          info.shallow ? messages.shallow : "",
        ]
          .filter(Boolean)
          .join(" · ");
    this.#empty.hidden = rows.commits.length > 0;
    this.#empty.textContent = !info
      ? messages.noRepository
      : filtering
        ? messages.noMatches
        : messages.noCommits;
  }

  /** 読み込んだ履歴を画面に出す。 */
  #show(keep: boolean): void {
    this.graph.update(keep);
    this.#toolbar.setRefs(this.model.info?.refs ?? []);
    this.#toolbar.setRepositories(this.repositories, this.model.repository);
    this.#showStatus();
  }

  /** 読み直した履歴を、見ている位置を保って出す。 */
  reload(): void {
    this.#show(true);
  }

  async listRepositories(): Promise<void> {
    this.repositories = await request<RepositoryList>("/repositories", {
      session: this.session,
    });
    this.#toolbar.setRepositories(this.repositories, this.model.repository);
  }

  async open(place: string, replace = false): Promise<void> {
    const { path } = await request<{ path: string }>("/open", {
      repository: place,
    });
    if (path === this.model.repository) return;
    if (!(await this.model.open(path))) return;
    this.notify(null);
    this.graph.selection = null;
    this.detail.hide();
    this.#toolbar.filter = this.model.filter;
    this.#show(false);
    this.#watch(path);
    this.#locate(replace);
    await this.listRepositories();
  }

  #watch(repository: string): void {
    this.#events?.close();
    const events = new EventSource(
      `/events?${new URLSearchParams({ repository })}`,
    );
    this.#events = events;
    let lost = false;
    events.addEventListener("message", () => this.refresh());
    events.addEventListener("error", () => {
      if (this.#events !== events) return;
      lost = true;
      this.notify(messages.disconnected);
    });
    events.addEventListener("open", () => {
      if (!lost) return;
      lost = false;
      this.notify(null);
      this.refresh();
    });
  }

  /** 続けて届いた変化は、まとめて 1 度だけ読み直す。 */
  refresh(): void {
    if (this.#refreshing) {
      this.#again = true;
      return;
    }
    this.#refreshing = (async () => {
      do {
        this.#again = false;
        if (await this.model.refresh()) {
          this.#show(true);
          if (this.graph.selection?.id === CHANGES_ID) this.#showDetail();
        }
      } while (this.#again);
    })()
      .catch((error) => this.fail(error))
      .finally(() => {
        this.#refreshing = null;
      });
  }

  async filter(filter: Filter, replace = true): Promise<void> {
    if (!(await this.model.search(filter))) return;
    this.#toolbar.filter = filter;
    this.#show(false);
    this.#locate(replace);
    // 絞り込みを外したら、選んでいたコミットのところへ戻る
    const id = this.graph.selection?.id;
    if (id) await this.graph.reveal(id, { center: true });
  }

  /** 範囲は、履歴の古いほうを始まりにする。 */
  #place(): Place | null {
    const { selection } = this.graph;
    const { repository, rows } = this.model;
    if (!selection || !repository) return null;
    const { id, from } = selection;
    if (from === null) return { repository, id, from };
    return rows.indexOf(from) >= rows.indexOf(id)
      ? { repository, id, from }
      : { repository, id: from, from: id };
  }

  #showDetail(): void {
    const place = this.#place();
    if (place) void this.detail.show(place);
    else this.detail.hide();
  }

  select(selection: Selection | null, replace = false): void {
    this.graph.select(selection);
    this.#showDetail();
    this.#locate(replace);
  }

  /** 押した行を選ぶ。extend なら、選んでいた行からの範囲にする。 */
  async pick(id: string, extend: boolean, replace = false): Promise<void> {
    const { selection } = this.graph;
    const anchor = selection?.from ?? selection?.id;
    const isRange =
      extend && anchor && ![id, anchor].includes(CHANGES_ID) && anchor !== id;
    this.select({ id, from: isRange ? anchor : null }, replace);
    await this.graph.reveal(id);
  }

  /** 絞り込みの外にあるか、まだ読んでいないコミットにも移る。 */
  async load(id: string): Promise<boolean> {
    if (this.model.rows.indexOf(id) >= 0) return true;
    const isFound = await this.model.loadUntil(id);
    if (isFound && this.model.filtering) {
      await this.model.search({ text: "", path: "" });
      this.#toolbar.filter = this.model.filter;
      this.#show(false);
    } else this.graph.extended();
    this.#showStatus();
    return isFound;
  }

  async go(id: string): Promise<boolean> {
    if (!(await this.load(id))) {
      this.notify(messages.notFound);
      return false;
    }
    this.select({ id, from: null });
    await this.graph.reveal(id, { center: true });
    return true;
  }

  get location(): Location {
    const { repository, filter } = this.model;
    const { id = null, from = null } = this.graph.selection ?? {};
    return { repository, commit: id, from, ...filter };
  }

  #locate(replace: boolean): void {
    if (this.isRestoring) return;
    setTakoLocation(writeLocation(this.location), { replace });
  }

  /** URL の場所に合わせている間は、URL を書き換えない。 */
  isRestoring = false;
}
