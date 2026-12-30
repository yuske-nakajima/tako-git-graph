import { element, isComposing } from "./dom.js";

/** 画面の端との間。 */
const EDGE = 8;

export interface DropdownParts {
  id: string;
  /** 何を選ぶ一覧か。 */
  label: string;
  search: string;
  role: "listbox" | "tree";
  onOpen: () => void;
  /** 打った文字が変わった。 */
  onInput: () => void;
  /** @returns 受け取ったキーなら true */
  onKey?: (key: string, active: HTMLElement | undefined) => boolean;
}

export interface DropdownContent {
  children: readonly HTMLElement[];
  /** 上下のキーで選ぶ項目。children の中に、同じ順に並んでいる。 */
  options: readonly HTMLElement[];
  status: string;
  /** 選んでおく項目の番号。 */
  active?: number;
}

/** ボタンを押すと開く、検索の欄と一覧。項目は、使う側が並べる。 */
export class Dropdown {
  readonly element: HTMLElement;
  readonly button = element("button", { className: "picker-button" });
  readonly #input = element("input");
  readonly #list = element("div", { className: "picker-list" });
  readonly #status = element("p", { className: "hint" });
  readonly #panel: HTMLElement;
  #options: HTMLElement[] = [];
  #active = 0;

  constructor(private readonly parts: DropdownParts) {
    const { id, label, search, role } = parts;
    this.button.type = "button";
    this.button.setAttribute("aria-haspopup", "dialog");
    this.#input.type = "text";
    this.#input.placeholder = search;
    this.#input.autocomplete = "off";
    this.#input.spellcheck = false;
    for (const [name, value] of [
      ["role", "combobox"],
      ["aria-label", search],
      ["aria-controls", `${id}-list`],
      ["aria-haspopup", role],
      ["aria-expanded", "true"],
      ["aria-autocomplete", "list"],
    ] as const)
      this.#input.setAttribute(name, value);
    this.#list.id = `${id}-list`;
    this.#list.setAttribute("role", role);
    this.#list.setAttribute("aria-label", label);
    this.#status.setAttribute("role", "status");
    this.#panel = element(
      "div",
      { className: "picker-panel" },
      this.#input,
      this.#list,
      this.#status,
    );
    this.#panel.setAttribute("role", "dialog");
    this.#panel.setAttribute("aria-label", label);
    this.element = element(
      "div",
      { className: "picker" },
      this.button,
      this.#panel,
    );
    this.#listen();
    this.#toggle(false);
  }

  #listen(): void {
    this.button.addEventListener("click", () => {
      if (this.isOpen) this.close();
      else this.#open();
    });
    this.element.addEventListener("mousedown", (event) => {
      // 検索の欄からフォーカスが外れると、押したことが届く前に閉じる
      if (this.isOpen && event.target !== this.#input) event.preventDefault();
    });
    this.element.addEventListener("focusout", ({ relatedTarget }) => {
      // ほかの窓に移っただけなら、開いたままにする
      if (!document.hasFocus()) return;
      if (!this.element.contains(relatedTarget as Node | null))
        this.#toggle(false);
    });
    window.addEventListener("resize", () => this.#place());
    this.#input.addEventListener("input", () => {
      this.parts.onInput();
      this.#toTop();
    });
    this.#panel.addEventListener("keydown", (event) => {
      if (isComposing(event)) return;
      const active = this.#options[this.#active];
      const moves: Record<string, () => void> = {
        ArrowDown: () => this.activate(this.#active + 1),
        ArrowUp: () => this.activate(this.#active - 1),
        Enter: () => active?.click(),
        Escape: () => this.close(),
      };
      const move = moves[event.key];
      if (move) move();
      else if (!this.parts.onKey?.(event.key, active)) return;
      event.preventDefault();
    });
  }

  get isOpen(): boolean {
    return !this.#panel.hidden;
  }

  get text(): string {
    return this.#input.value.trim();
  }

  get options(): readonly HTMLElement[] {
    return this.#options;
  }

  #toggle(isOpen: boolean): void {
    this.#panel.hidden = !isOpen;
    this.button.setAttribute("aria-expanded", String(isOpen));
  }

  /** 右の端からはみ出すときは、左へずらす。 */
  #place(): void {
    if (!this.isOpen) return;
    const { left } = this.element.getBoundingClientRect();
    const room = window.innerWidth - EDGE - this.#panel.offsetWidth;
    this.#panel.style.left = `${Math.min(0, room - left)}px`;
  }

  #open(): void {
    this.#toggle(true);
    this.#place();
    this.#input.value = "";
    this.parts.onOpen();
    this.#toTop();
    this.#input.focus();
  }

  #toTop(): void {
    this.#list.scrollTop = 0;
    this.reveal();
  }

  close(): void {
    this.#toggle(false);
    this.button.focus();
  }

  /** 項目を置き換える。スクロールの位置は変えない。 */
  fill({ children, options, status, active = 0 }: DropdownContent): void {
    const { scrollTop } = this.#list;
    this.#options = [...options];
    options.forEach((option, index) => {
      option.id = `${this.parts.id}-${index}`;
    });
    this.#list.replaceChildren(...children);
    this.#list.scrollTop = scrollTop;
    this.#status.textContent = status;
    this.#select(active);
  }

  /** 項目を選び、見えるところまでスクロールする。 */
  activate(index: number): void {
    this.#select(index);
    this.reveal();
  }

  /** 選んでいる項目が見えるところまでスクロールする。 */
  reveal(): void {
    this.#options[this.#active]?.scrollIntoView?.({ block: "nearest" });
  }

  #select(index: number): void {
    const count = this.#options.length;
    this.#active = count === 0 ? 0 : (index + count) % count;
    this.#options.forEach((option, at) => {
      option.setAttribute("aria-selected", String(at === this.#active));
    });
    const active = this.#options[this.#active];
    if (active) this.#input.setAttribute("aria-activedescendant", active.id);
    else this.#input.removeAttribute("aria-activedescendant");
  }
}
