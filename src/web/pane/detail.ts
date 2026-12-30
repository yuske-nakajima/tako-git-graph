import {
  CHANGES_ID,
  type CommitDetail,
  type Comparison,
  type FileList,
} from "../../messages.js";
import { messages } from "../language.js";
import { createAsk, type Place } from "./ask.js";
import { describeCommit } from "./describe.js";
import { selectedLines } from "./diff.js";
import {
  button,
  copyText,
  element,
  isComposing,
  need,
  shortId,
} from "./dom.js";
import { Files } from "./files.js";
import { reasonOf, request } from "./request.js";

export interface DetailHandlers {
  onClose: () => void;
  onJump: (id: string) => void;
}

/** 選んだコミット、範囲、コミット前の変更の中身。 */
export class Detail {
  readonly #panel = need("detail");
  readonly #title = element("strong");
  readonly #copy = button(messages.copyHash, () => void this.#copyHash());
  readonly #body = element("div", { className: "body" });
  readonly #ask = createAsk(() => this.asked, selectedLines);
  #files: Files | null = null;
  #place: Place | null = null;
  /** マージを比べている親。選び直していなければ null。 */
  #parent: string | null = null;
  #turn = 0;
  #failed = false;
  #loading: Promise<void> = Promise.resolve();

  constructor(private readonly handlers: DetailHandlers) {
    this.#panel.setAttribute("aria-label", messages.detail);
    this.#panel.append(
      element(
        "header",
        {},
        this.#title,
        this.#copy,
        button("×", handlers.onClose, { name: messages.close }),
      ),
      this.#body,
      this.#ask.element,
    );
    this.#panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !isComposing(event)) handlers.onClose();
    });
  }

  async #copyHash(): Promise<void> {
    const id = this.#place?.id;
    if (!id) return;
    const done = await copyText(id);
    this.#copy.textContent = done ? messages.copied : messages.copyFailed;
    setTimeout(() => {
      this.#copy.textContent = messages.copyHash;
    }, 1500);
  }

  /** 会話で聞く場所。比べる親を選び直したら、その親からの範囲にする。 */
  get asked(): Place | null {
    return this.#place && this.#parent
      ? { ...this.#place, from: this.#parent }
      : this.#place;
  }

  hide(): void {
    this.#parent = null;
    this.#turn += 1;
    this.#place = null;
    this.#files = null;
    this.#panel.hidden = true;
  }

  /** 同じ場所を読み直すときは、開いている diff と見ている位置を保つ。 */
  show(place: Place): Promise<void> {
    const same =
      place.id === this.#place?.id &&
      place.from === this.#place.from &&
      place.repository === this.#place.repository;
    if (same && place.id !== CHANGES_ID && !this.#failed) return this.#loading;
    const opened = same ? this.#files?.opened : undefined;
    this.#place = place;
    this.#panel.hidden = false;
    this.#copy.hidden = place.id === CHANGES_ID || place.from !== null;
    this.#title.textContent =
      place.id === CHANGES_ID
        ? messages.askChanges
        : place.from
          ? messages.range(shortId(place.from), shortId(place.id))
          : shortId(place.id);
    this.#parent = null;
    if (!same) {
      this.#ask.reset();
      this.#body.replaceChildren();
    }
    this.#loading = this.#load(place, opened ?? new Set(), same);
    return this.#loading;
  }

  async #load(
    place: Place,
    opened: ReadonlySet<string>,
    same: boolean,
  ): Promise<void> {
    const turn = ++this.#turn;
    this.#failed = false;
    try {
      const [content, files] = await this.#read(place, opened);
      // diff の高さが決まってから入れ替えると、見ている位置がずれない
      if (same) await Promise.all([...opened].map((path) => files.open(path)));
      if (turn !== this.#turn) return;
      if (same) {
        // 入れ替えると、選んだ文字と光が消える
        if (this.#files) {
          // 読んでいる間に開いたり閉じたりしたファイルに合わせる
          await files.openSame(this.#files);
          if (turn !== this.#turn) return;
          if (files.equals(this.#files)) {
            this.#files.forgetClosed();
            return;
          }
        }
        this.#ask.keep();
      }
      const { scrollTop } = this.#body;
      this.#files = files;
      this.#body.replaceChildren(...content, files.element);
      this.#body.scrollTop = same ? scrollTop : 0;
    } catch (error) {
      if (turn !== this.#turn) return;
      this.#failed = true;
      this.#files = null;
      this.#body.replaceChildren(
        element("p", { className: "hint" }, reasonOf(error)),
      );
    }
  }

  async #read(
    { repository, id, from }: Place,
    opened: ReadonlySet<string>,
  ): Promise<[HTMLElement[], Files]> {
    if (id === CHANGES_ID) {
      const list = await request<FileList>("/changes", { repository });
      return [[], new Files(list, { repository }, opened)];
    }
    if (from) {
      const range = await request<Comparison>("/comparison", {
        repository,
        from,
        to: id,
      });
      return [
        [element("p", {}, messages.rangeCommits(range.commits))],
        new Files(range, { repository, from, to: id }, opened),
      ];
    }
    const commit = await request<CommitDetail>("/commit", { repository, id });
    return [
      describeCommit(
        commit,
        this.handlers.onJump,
        commit.parents.length > 1
          ? this.#parentChoice(repository, commit)
          : null,
      ),
      new Files(commit, { repository, to: id }, opened),
    ];
  }

  /** マージを、どの親と比べるかを選ぶ。 */
  #parentChoice(
    repository: string,
    { id, parents }: CommitDetail,
  ): HTMLElement {
    const select = element(
      "select",
      {},
      ...parents.map((parent, index) => {
        const option = element(
          "option",
          {},
          messages.parent(index + 1, shortId(parent)),
        );
        option.value = parent;
        return option;
      }),
    );
    let turn = 0;
    select.addEventListener("change", async () => {
      const [mine, from] = [++turn, select.value];
      const old = this.#files;
      const known = this.#parent ?? parents[0] ?? from;
      const list = await request<Comparison>("/comparison", {
        repository,
        from,
        to: id,
      }).catch(() => null);
      if (mine !== turn || this.#files !== old || !old) return;
      if (!list) {
        select.value = known;
        return;
      }
      this.#parent = from === parents[0] ? null : from;
      this.#ask.reset();
      this.#files = new Files(list, { repository, from, to: id }, new Set());
      old.element.replaceWith(this.#files.element);
    });
    return element("label", {}, `${messages.compareWith} `, select);
  }

  /** @returns 開いたファイルの要素。変えたファイルになければ null */
  async openFile(path: string): Promise<HTMLElement | null> {
    for (;;) {
      const loading = this.#loading;
      await loading;
      const files = this.#files;
      const row = (await files?.open(path)) ?? null;
      // 待つ間に読み直しが始まると、開いた要素は画面から外れる
      if (loading === this.#loading && files === this.#files) return row;
    }
  }
}
