import type {
  GraphRef,
  Head,
  RepositoryChoice,
  RepositoryList,
} from "../../messages.js";
import { messages } from "../language.js";
import { button, element, need } from "./dom.js";
import type { Filter } from "./history.js";
import { Picker } from "./picker.js";
import { RefPicker } from "./ref-picker.js";

const TYPING_MS = 250;

export interface ToolbarHandlers {
  loadChoices: () => Promise<RepositoryChoice[]>;
  onRepository: (path: string) => void;
  onFilter: (filter: Filter) => void;
  /** 示すブランチかタグの refKey。すべてなら null。 */
  onRef: (ref: string | null) => void;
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

/** リポジトリの切り替え、ブランチの切り替え、絞り込み、拡大縮小。 */
export class Toolbar {
  readonly #picker: Picker;
  readonly #refs: RefPicker;
  readonly #text = searchInput(messages.search);
  readonly #path = searchInput(messages.searchPath);
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(handlers: ToolbarHandlers) {
    this.#picker = new Picker({
      load: handlers.loadChoices,
      onPick: handlers.onRepository,
    });
    this.#refs = new RefPicker(handlers.onRef);
    const filter = () => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => handlers.onFilter(this.filter), TYPING_MS);
    };
    this.#text.addEventListener("input", filter);
    this.#path.addEventListener("input", filter);

    need("toolbar").append(
      this.#picker.element,
      this.#refs.element,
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
    const known = list.repositories.find(({ path }) => path === current);
    this.#picker.show(
      known?.name ?? current?.split("/").at(-1) ?? null,
      current,
    );
  }

  /**
   * @param head 今の位置。リポジトリを開いていなければ null
   * @param shown 示しているブランチかタグの refKey。すべてなら null
   */
  setRefs(
    refs: readonly GraphRef[],
    head: Head | null,
    shown: string | null,
  ): void {
    this.#refs.set(refs, head, shown);
  }
}
