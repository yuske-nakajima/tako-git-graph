import {
  reportTakoViewing,
  setTakoLocation,
} from "@yuske-nakajima/tako-plugin-kit";
import {
  CHANGES_ID,
  type OpenedRepository,
  type RepositoryList,
} from "../../messages.js";
import { messages } from "../language.js";
import { createToolbar } from "./controls.js";
import { listenCopies, showDetailCopies } from "./copy.js";
import { Detail } from "./detail.js";
import { need } from "./dom.js";
import type { Session } from "./follow.js";
import { Graph } from "./graph.js";
import { type Location, writeLocation } from "./location.js";
import { Model } from "./model.js";
import { Notice } from "./notice.js";
import { placeOf, type Selection } from "./place.js";
import { selectionOf } from "./reference.js";
import { reasonOf, request } from "./request.js";
import { emptyText, statusText } from "./status.js";
import type { Toolbar } from "./toolbar.js";
import { go, pick } from "./travel.js";
import { Updates } from "./updates.js";
import { showSelected } from "./view.js";

/** グラフ、詳細、上の欄をつなぐ。 */
export class App {
  readonly model = new Model();
  readonly graph: Graph;
  readonly detail: Detail;
  readonly toolbar: Toolbar;
  /** 開いているリポジトリの GitHub の場所。 */
  web: string | null = null;
  readonly #list = need("list");
  readonly notice = new Notice();
  readonly #empty = need("empty");
  repositories: RepositoryList = {
    current: null,
    directory: null,
    repositories: [],
  };
  session: Session = { id: null, directory: null };
  readonly #updates = new Updates({
    onUpdate: async () => {
      const { ref } = this.model;
      if (!(await this.model.refresh())) return;
      this.notice.clear("failure");
      this.show(true);
      // 示していたブランチが消えると、すべてに戻る
      if (ref !== this.model.ref) {
        this.locate(true);
        await showSelected(this);
      }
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
      onPick: (id, extend) => void pick(this, id, extend),
      onError: (error) => this.fail(error),
      onLoad: () => this.showStatus(),
    });
    this.detail = new Detail({
      onClose: () => {
        this.select(null);
        this.#list.focus();
      },
      onJump: (id) => void go(this, id).catch((error) => this.fail(error)),
      onCopyMenu: (button) => showDetailCopies(this, button),
      onChange: () => this.report(),
    });
    listenCopies(this);
    this.toolbar = createToolbar(this);
    this.#list.setAttribute("aria-label", messages.history);
    this.#list.setAttribute("aria-description", messages.historyHint);
    this.showStatus();
  }

  fail(error: unknown): void {
    console.error(error);
    this.notice.show("failure", reasonOf(error));
  }

  showStatus(): void {
    need("status").textContent = statusText(this.model);
    this.#empty.hidden = this.model.rows.commits.length > 0;
    this.#empty.textContent = emptyText(this.model);
  }

  /** 読み込んだ履歴を画面に出す。keep なら、見ている位置を保つ。 */
  show(keep: boolean): void {
    this.graph.update(keep);
    const { refs = [], head = null } = this.model.info ?? {};
    this.toolbar.setRefs(refs, head, this.model.ref);
    this.showRepositories();
    this.showStatus();
  }

  /** 開いているリポジトリを、上の欄に示す。 */
  showRepositories(): void {
    this.toolbar.setRepositories(this.repositories, this.model.repository);
  }

  async listRepositories(): Promise<void> {
    const { session } = this;
    const repositories = await request<RepositoryList>("/repositories", {
      session: session.id,
      directory: session.directory,
    });
    // 待つ間にセッションが変わったら、その場所の一覧を読む
    if (session !== this.session) return this.listRepositories();
    this.repositories = repositories;
    this.showRepositories();
  }

  /** 開こうとした回数。待っている間に、ほかの場所が選ばれたかを確かめる。 */
  openings = 0;
  /** 利用者か URL が最後に選んだリポジトリの、開き始めの番号。 */
  #chosen = 0;
  #choosing = { number: 0, done: Promise.resolve() };

  /** 利用者か URL が選んだリポジトリを開く。 */
  open(place: string): Promise<void> {
    return this.choose(() => this.tryOpen(place));
  }

  /** 選んだことに数えずに開く。choose の中で、いくつかの場所を試すのに使う。 */
  tryOpen(place: string): Promise<void> {
    return this.#open(place, false);
  }

  /** セッションの場所にあるリポジトリを開く。 */
  follow(place: string): Promise<void> {
    return this.#open(place, true);
  }

  /** run を終えたときにリポジトリが替わっていれば、利用者か URL が選んだものとして数える。 */
  choose<T>(run: () => Promise<T>): Promise<T> {
    const number = this.openings + 1;
    const before = this.model.repository;
    const running = run();
    const count = () => {
      if (this.model.repository !== before) this.#chosen = number;
    };
    // 失敗は、呼んだ側が知らせる
    this.#choosing = { number, done: running.then(count, count) };
    return running;
  }

  /** openings が since を超えてから、利用者か URL が別のリポジトリを選んだか。選んでいる途中なら、結果を待つ。 */
  async hasChosen(since: number): Promise<boolean> {
    let choosing = this.#choosing;
    while (choosing.number > since) {
      await choosing.done;
      if (choosing === this.#choosing) break;
      choosing = this.#choosing;
    }
    return this.#chosen > since;
  }

  async #open(place: string, following: boolean): Promise<void> {
    const opening = ++this.openings;
    const { path, web } = await request<OpenedRepository>(
      "/open",
      { repository: place },
      { method: "POST" },
    );
    if (opening !== this.openings) return;
    if (path === this.model.repository) {
      this.web = web;
      this.model.cancelOpen();
      return;
    }
    if (!(await this.model.open(path))) {
      if (opening === this.openings) this.showRepositories();
      return;
    }
    this.web = web;
    this.notice.clear("failure");
    this.graph.selection = null;
    this.detail.hide();
    this.toolbar.filter = this.model.filter;
    this.show(false);
    this.#updates.watch(path);
    this.locate(following);
    await this.listRepositories();
  }

  /** リポジトリの変化に合わせて読み直す。 */
  refresh(): void {
    this.#updates.request();
  }

  /** 利用者が選ぶか絞り込んだ回数。URL の場所を開く間に、操作されたかを確かめる。 */
  actions = 0;

  #showDetail(): void {
    const place = placeOf(this.model, this.graph.selection);
    if (place) void this.detail.show(place);
    else this.detail.hide();
  }

  select(selection: Selection | null, replace = false): void {
    this.actions += 1;
    this.graph.select(selection);
    this.#showDetail();
    this.locate(replace);
  }

  get location(): Location {
    const { repository, ref, filter } = this.model;
    const { id = null, from = null } = this.graph.selection ?? {};
    return { repository, ref, commit: id, from, ...filter };
  }

  #reported = "";
  #subject = { id: "", text: "" };

  /** 選んだコミットの件名。一覧から消えても、前に読んだものを返す。 */
  #subjectOf(id: string): string {
    const { rows } = this.model;
    const text = rows.commits[rows.indexOf(id)]?.subject;
    if (text !== undefined) this.#subject = { id, text };
    return this.#subject.id === id ? this.#subject.text : "";
  }

  /** 見ているリポジトリと選んだ場所を、tako のチャットに知らせる。 */
  report(): void {
    // 戻す途中の「何も選んでいない」を知らせると、tako は外した札を出し直す
    if (this.isRestoring) return;
    const { asked, selected } = this.detail;
    const text = asked && !asked.from ? this.#subjectOf(asked.id) : "";
    const viewing = {
      cwd: this.model.repository,
      selection: asked && selectionOf(asked, { text, lines: selected.lines }),
    };
    const reported = JSON.stringify(viewing);
    if (reported === this.#reported) return;
    this.#reported = reported;
    reportTakoViewing(viewing);
  }

  /** 見ている場所を、チャットに知らせて URL に書く。 */
  locate(replace: boolean): void {
    this.report();
    if (this.isRestoring) return;
    setTakoLocation(writeLocation(this.location), { replace });
  }

  /** URL の場所に合わせている間は、URL を書き換えず、チャットにも知らせない。 */
  isRestoring = false;
}
