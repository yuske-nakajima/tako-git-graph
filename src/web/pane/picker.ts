import type { ChoiceGroup, RepositoryChoice } from "../../messages.js";
import { messages } from "../language.js";
import {
  choiceTexts,
  groupOf,
  matchChoices,
  nameText,
  pathText,
} from "./choices.js";
import { element, isComposing } from "./dom.js";
import { reasonOf } from "./request.js";

const GROUPS: ChoiceGroup[] = ["session", "recent", "nearby"];

export interface PickerHandlers {
  load: () => Promise<RepositoryChoice[]>;
  onPick: (path: string) => void;
}

/** 検索して選ぶ、リポジトリの一覧。 */
export class Picker {
  readonly element: HTMLElement;
  readonly #button = element("button", { className: "picker-button" });
  readonly #input = element("input");
  readonly #list = element("div", { className: "picker-list" });
  readonly #status = element("p", { className: "hint" });
  readonly #panel: HTMLElement;
  #choices: RepositoryChoice[] = [];
  /** 読んでいる途中か、読めなかった理由。読み終えたら null。 */
  #state: string | null = null;
  #current: string | null = null;
  #options: HTMLElement[] = [];
  #active = 0;
  #turn = 0;

  constructor(private readonly handlers: PickerHandlers) {
    this.#button.type = "button";
    this.#button.setAttribute("aria-haspopup", "dialog");
    this.#input.type = "text";
    this.#input.placeholder = messages.pickerSearch;
    this.#input.autocomplete = "off";
    this.#input.spellcheck = false;
    for (const [name, value] of [
      ["role", "combobox"],
      ["aria-label", messages.pickerSearch],
      ["aria-controls", "picker-list"],
      ["aria-expanded", "true"],
      ["aria-autocomplete", "list"],
    ] as const)
      this.#input.setAttribute(name, value);
    this.#list.id = "picker-list";
    this.#list.setAttribute("role", "listbox");
    this.#list.setAttribute("aria-label", messages.repository);
    this.#status.setAttribute("role", "status");
    this.#panel = element(
      "div",
      { className: "picker-panel" },
      this.#input,
      this.#list,
      this.#status,
    );
    this.#panel.setAttribute("role", "dialog");
    this.#panel.setAttribute("aria-label", messages.repository);
    this.element = element(
      "div",
      { className: "picker" },
      this.#button,
      this.#panel,
    );
    this.show(null, null);
    this.#listen();
    this.#toggle(false);
  }

  #listen(): void {
    this.#button.addEventListener("click", () => {
      if (this.#panel.hidden) void this.#open();
      else this.#close();
    });
    this.element.addEventListener("mousedown", (event) => {
      // 検索の欄からフォーカスが外れると、押したことが届く前に閉じる
      if (!this.#panel.hidden && event.target !== this.#input)
        event.preventDefault();
    });
    this.element.addEventListener("focusout", ({ relatedTarget }) => {
      // ほかの窓に移っただけなら、開いたままにする
      if (!document.hasFocus()) return;
      if (!this.element.contains(relatedTarget as Node | null))
        this.#toggle(false);
    });
    this.#input.addEventListener("input", () => this.#render());
    this.#panel.addEventListener("keydown", (event) => {
      if (isComposing(event)) return;
      const moves: Record<string, () => void> = {
        ArrowDown: () => this.#activate(this.#active + 1),
        ArrowUp: () => this.#activate(this.#active - 1),
        Enter: () => this.#options[this.#active]?.click(),
        Escape: () => this.#close(),
      };
      const move = moves[event.key];
      if (!move) return;
      event.preventDefault();
      move();
    });
  }

  /** 開いているリポジトリを、ボタンに示す。 */
  show(name: string | null, path: string | null): void {
    this.#current = path;
    this.#button.textContent = name ?? messages.repository;
    this.#button.title = path ?? messages.repository;
    this.#button.setAttribute(
      "aria-label",
      name ? `${messages.repository}: ${name}` : messages.repository,
    );
  }

  #toggle(isOpen: boolean): void {
    this.#turn += 1;
    this.#panel.hidden = !isOpen;
    this.#button.setAttribute("aria-expanded", String(isOpen));
  }

  #close(): void {
    this.#toggle(false);
    this.#button.focus();
  }

  async #open(): Promise<void> {
    this.#toggle(true);
    const turn = this.#turn;
    this.#choices = [];
    this.#input.value = "";
    this.#state = messages.loading;
    this.#render();
    this.#input.focus();
    try {
      const choices = await this.handlers.load();
      if (turn !== this.#turn) return;
      this.#choices = choices;
      this.#state = null;
      this.#render();
    } catch (error) {
      if (turn !== this.#turn) return;
      this.#state = reasonOf(error);
      this.#render();
    }
  }

  #option(path: string, ...children: HTMLElement[]): HTMLElement {
    const option = element("div", { title: path }, ...children);
    option.id = `picker-${this.#options.length}`;
    option.setAttribute("role", "option");
    option.addEventListener("click", () => {
      this.#close();
      this.handlers.onPick(path);
    });
    this.#options.push(option);
    return option;
  }

  #choice(choice: RepositoryChoice): HTMLElement {
    const option = this.#option(choice.path, ...choiceTexts(choice));
    if (choice.path === this.#current)
      option.setAttribute("aria-current", "true");
    return option;
  }

  #render(): void {
    const text = this.#input.value.trim();
    const found = matchChoices(this.#choices, text);
    this.#options = [];
    // 打った場所は、その場所を途中に含むほかの候補より先に選べるようにする
    const typed = text.startsWith("/")
      ? [this.#option(text, nameText(messages.openPath), pathText(text))]
      : [];
    const groups = GROUPS.flatMap((group) => {
      const items = found.filter((item) => item.group === group);
      return items.length > 0
        ? [
            groupOf(
              group,
              items.map((item) => this.#choice(item)),
            ),
          ]
        : [];
    });
    this.#list.replaceChildren(...typed, ...groups);
    this.#status.textContent =
      this.#state ??
      (this.#options.length > 0 ? messages.pickerHint : messages.noChoices);
    this.#activate(0);
  }

  #activate(index: number): void {
    const count = this.#options.length;
    this.#active = count === 0 ? 0 : (index + count) % count;
    this.#options.forEach((option, at) => {
      option.setAttribute("aria-selected", String(at === this.#active));
    });
    const active = this.#options[this.#active];
    if (active) {
      this.#input.setAttribute("aria-activedescendant", active.id);
      active.scrollIntoView?.({ block: "nearest" });
    } else this.#input.removeAttribute("aria-activedescendant");
  }
}
