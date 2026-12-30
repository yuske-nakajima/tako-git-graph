import { setTakoLocation } from "@yuske-nakajima/tako-plugin-kit";
import { CHANGES_ID, type RepositoryList } from "../../messages.js";
import { messages } from "../language.js";
import type { Place } from "./ask.js";
import { Detail } from "./detail.js";
import { need } from "./dom.js";
import { Graph, type Selection } from "./graph.js";
import { type Location, writeLocation } from "./location.js";
import { type Filter, Model } from "./model.js";
import { Notice } from "./notice.js";
import { reasonOf, request } from "./request.js";
import { emptyText, statusText } from "./status.js";
import { Toolbar } from "./toolbar.js";
import { Updates } from "./updates.js";

/** グラフ、詳細、上の欄をつなぐ。 */
export class App {
  readonly model = new Model();
  readonly graph: Graph;
  readonly detail: Detail;
  readonly #toolbar: Toolbar;
  readonly #list = need("list");
  readonly notice = new Notice();
  readonly #empty = need("empty");
  repositories: RepositoryList = {
    current: null,
    directory: null,
    repositories: [],
  };
  session: string | null = null;
  readonly #updates = new Updates({
    onUpdate: async () => {
      if (!(await this.model.refresh())) return;
      this.notice.clear("failure");
      this.#show(true);
      if (this.graph.selection?.id === CHANGES_ID) this.#showDetail();
    },
    onError: (error) => this.fail(error),
    onConnection: (isConnected) => {
      if (isConnected) this.notice.clear("connection");
      else this.notice.show("connection", messages.disconnected);
    },
  });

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
        void this.filter(filter, true, true).catch((error) => this.fail(error)),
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

  fail(error: unknown): void {
    console.error(error);
    this.notice.show("failure", reasonOf(error));
  }

  #showStatus(): void {
    need("status").textContent = statusText(this.model);
    this.#empty.hidden = this.model.rows.commits.length > 0;
    this.#empty.textContent = emptyText(this.model);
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

  /** 開こうとした回数。待っている間に、ほかの場所が選ばれたかを確かめる。 */
  openings = 0;

  async open(place: string, replace = false): Promise<void> {
    const opening = ++this.openings;
    const { path } = await request<{ path: string }>(
      "/open",
      { repository: place },
      { method: "POST" },
    );
    if (opening !== this.openings) return;
    if (path === this.model.repository) {
      this.model.cancelOpen();
      return;
    }
    if (!(await this.model.open(path))) {
      if (opening === this.openings)
        this.#toolbar.setRepositories(this.repositories, this.model.repository);
      return;
    }
    this.notice.clear("failure");
    this.graph.selection = null;
    this.detail.hide();
    this.#toolbar.filter = this.model.filter;
    this.#show(false);
    this.#updates.watch(path);
    this.locate(replace);
    await this.listRepositories();
  }

  /** リポジトリの変化に合わせて読み直す。 */
  refresh(): void {
    this.#updates.request();
  }

  /** 利用者が選ぶか絞り込んだ回数。URL の場所を開く間に、操作されたかを確かめる。 */
  actions = 0;

  /** @param isTyped 上の欄に打たれた条件か。続きを打っている途中の欄を書き換えない */
  async filter(filter: Filter, replace = true, isTyped = false): Promise<void> {
    if (isTyped) this.actions += 1;
    if (!(await this.model.search(filter))) return;
    if (!isTyped) this.#toolbar.filter = filter;
    this.notice.clear("failure");
    this.#show(false);
    this.locate(replace);
    // 絞り込みを外したら、選んでいたコミットのところへ戻る
    const { selection } = this.graph;
    if (!selection) return;
    if (!this.model.filtering) await this.load(selection.id);
    if (selection === this.graph.selection)
      await this.graph.reveal(selection.id, { center: true });
  }

  /** 範囲は、履歴の古いほうを始まりにする。 */
  #place(): Place | null {
    const { selection } = this.graph;
    const { repository } = this.model;
    if (!selection || !repository) return null;
    const { id, from } = selection;
    if (from === null) return { repository, id, from };
    return this.model.isOlder(from, id)
      ? { repository, id, from }
      : { repository, id: from, from: id };
  }

  #showDetail(): void {
    const place = this.#place();
    if (place) void this.detail.show(place);
    else this.detail.hide();
  }

  select(selection: Selection | null, replace = false): void {
    this.actions += 1;
    this.graph.select(selection);
    this.#showDetail();
    this.locate(replace);
  }

  /** 押した行を選ぶ。extend なら、選んでいた行からの範囲にする。 */
  async pick(id: string, extend: boolean, replace = false): Promise<void> {
    this.actions += 1;
    const { selection } = this.graph;
    const anchor = selection?.from ?? selection?.id;
    const isRange =
      extend && anchor && ![id, anchor].includes(CHANGES_ID) && anchor !== id;
    if (isRange) {
      // 絞り込んだ一覧には、まだ読んでいない古いコミットも並ぶ
      for (const end of [id, anchor]) await this.model.loadUntil(end);
      if (selection !== this.graph.selection) return;
    }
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

  /** すべてを同じ一覧に並べる。途中で絞り込みが外れたら、先に読んだものも読み直す。 */
  async loadAll(ids: readonly string[]): Promise<boolean> {
    const isShown = () => ids.every((id) => this.model.rows.indexOf(id) >= 0);
    for (let round = 0; round < 2 && !isShown(); round += 1)
      for (const id of ids) if (!(await this.load(id))) return false;
    return isShown();
  }

  async go(id: string): Promise<boolean> {
    this.actions += 1;
    if (!(await this.load(id))) {
      this.notice.show("failure", messages.notFound);
      return false;
    }
    this.notice.clear("failure");
    this.select({ id, from: null });
    await this.graph.reveal(id, { center: true });
    return true;
  }

  get location(): Location {
    const { repository, filter } = this.model;
    const { id = null, from = null } = this.graph.selection ?? {};
    return { repository, commit: id, from, ...filter };
  }

  /** 見ている場所を URL に書く。 */
  locate(replace: boolean): void {
    if (this.isRestoring) return;
    setTakoLocation(writeLocation(this.location), { replace });
  }

  /** URL の場所に合わせている間は、URL を書き換えない。 */
  isRestoring = false;
}
