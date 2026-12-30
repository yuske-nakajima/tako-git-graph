import type { GraphRef, RepositoryList } from "../../messages.js";
import { messages } from "../language.js";
import { button, element, need } from "./dom.js";
import type { Filter } from "./history.js";

/** 場所は絶対パスなので、重ならない。 */
const OTHER = "other";
const NONE = "";
const TYPING_MS = 250;

export interface ToolbarHandlers {
  onRepository: (path: string) => void;
  onFilter: (filter: Filter) => void;
  onJump: (id: string) => void;
  onHead: () => void;
  onZoom: (factor: number) => void;
}

const labeled = <T extends HTMLElement>(control: T, label: string): T => {
  control.title = label;
  control.setAttribute("aria-label", label);
  return control;
};

function searchInput(label: string): HTMLInputElement {
  const input = labeled(element("input"), label);
  input.type = "search";
  input.placeholder = label;
  return input;
}

const optionOf = (label: string, value: string) => {
  const option = element("option", {}, label);
  option.value = value;
  return option;
};

/** リポジトリの切り替え、絞り込み、移動、拡大縮小。 */
export class Toolbar {
  readonly #repositories = labeled(element("select"), messages.repository);
  readonly #refs = labeled(element("select"), messages.jump);
  readonly #text = searchInput(messages.search);
  readonly #path = searchInput(messages.searchPath);
  readonly #other = need<HTMLFormElement>("other");
  #current: string | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(handlers: ToolbarHandlers) {
    this.#repositories.addEventListener("change", () => {
      const { value } = this.#repositories;
      if (value !== OTHER) handlers.onRepository(value);
      else this.#openOther(true);
    });
    this.#refs.addEventListener("change", () => {
      const { value } = this.#refs;
      this.#refs.value = "";
      if (value) handlers.onJump(value);
    });
    const filter = () => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => handlers.onFilter(this.filter), TYPING_MS);
    };
    this.#text.addEventListener("input", filter);
    this.#path.addEventListener("input", filter);

    const input = searchInput(messages.repositoryPath);
    input.type = "text";
    const open = element("button", {}, messages.open);
    this.#other.append(
      input,
      open,
      button(messages.cancel, () => this.#openOther(false)),
    );
    this.#other.addEventListener("submit", (event) => {
      event.preventDefault();
      const path = input.value.trim();
      if (!path) return;
      this.#openOther(false);
      handlers.onRepository(path);
    });
    need("toolbar").append(
      this.#repositories,
      this.#refs,
      element(
        "div",
        { className: "group" },
        button("HEAD", handlers.onHead, { name: messages.toHead }),
        button("−", () => handlers.onZoom(0.8), { name: messages.zoomOut }),
        button("＋", () => handlers.onZoom(1.25), { name: messages.zoomIn }),
      ),
      this.#text,
      this.#path,
    );
  }

  #openOther(open: boolean): void {
    this.#other.hidden = !open;
    this.#repositories.value = this.#current ?? NONE;
    if (open) this.#other.querySelector("input")?.focus();
    else this.#repositories.focus();
  }

  get filter(): Filter {
    return { text: this.#text.value.trim(), path: this.#path.value.trim() };
  }

  /** 欄を置き換える。打っている途中の文字は捨てる。 */
  set filter({ text, path }: Filter) {
    clearTimeout(this.#timer);
    if (this.#text.value.trim() !== text) this.#text.value = text;
    if (this.#path.value.trim() !== path) this.#path.value = path;
  }

  setRepositories(list: RepositoryList, current: string | null): void {
    this.#current = current;
    // 選ばれているものを選んでも、選んだことが届かない
    const placeholder = optionOf(messages.repository, NONE);
    placeholder.disabled = true;
    const isListed = list.repositories.some(({ path }) => path === current);
    const names = list.repositories.map(({ name }) => name);
    this.#repositories.replaceChildren(
      ...(current === null ? [placeholder] : []),
      ...(current !== null && !isListed
        ? [optionOf(current.split("/").at(-1) ?? current, current)]
        : []),
      ...list.repositories.map(({ path, name }) => {
        // 同じ名前があるときは、場所で見分ける
        const same = names.filter((item) => item === name).length > 1;
        return optionOf(same ? `${name} — ${path}` : name, path);
      }),
      optionOf(messages.otherRepository, OTHER),
    );
    this.#repositories.value = current ?? NONE;
    this.#repositories.title = current ?? messages.repository;
  }

  setRefs(refs: readonly GraphRef[]): void {
    const group = (kind: GraphRef["kind"], label: string) => {
      const items = refs.filter((ref) => ref.kind === kind);
      if (items.length === 0) return [];
      const created = element("optgroup");
      created.label = label;
      created.append(
        ...items.map(({ name, commit }) => optionOf(name, commit)),
      );
      return [created];
    };
    this.#refs.replaceChildren(
      optionOf(messages.jumpTo, ""),
      ...group("branch", messages.branches),
      ...group("remote", messages.remotes),
      ...group("tag", messages.tags),
    );
    this.#refs.disabled = refs.length === 0;
  }
}
