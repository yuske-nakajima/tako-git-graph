import type { ChoiceGroup, RepositoryChoice } from "../../messages.js";
import { messages } from "../language.js";
import {
  choiceTexts,
  groupOf,
  matchChoices,
  nameText,
  pathText,
} from "./choices.js";
import { element } from "./dom.js";
import { Dropdown } from "./dropdown.js";
import { reasonOf } from "./request.js";

const GROUPS: ChoiceGroup[] = ["session", "recent", "nearby"];

export interface PickerHandlers {
  load: () => Promise<RepositoryChoice[]>;
  onPick: (path: string) => void;
}

/** 検索して選ぶ、リポジトリの一覧。 */
export class Picker {
  readonly #dropdown = new Dropdown({
    id: "picker",
    label: messages.repository,
    search: messages.pickerSearch,
    role: "listbox",
    onOpen: () => void this.#load(),
    onInput: () => this.#render(),
  });
  #choices: RepositoryChoice[] = [];
  /** 読んでいる途中か、読めなかった理由。読み終えたら null。 */
  #state: string | null = null;
  #current: string | null = null;
  #turn = 0;

  constructor(private readonly handlers: PickerHandlers) {
    this.show(null, null);
  }

  get element(): HTMLElement {
    return this.#dropdown.element;
  }

  /** 開いているリポジトリを、ボタンに示す。 */
  show(name: string | null, path: string | null): void {
    const { button } = this.#dropdown;
    this.#current = path;
    button.textContent = name ?? messages.repository;
    button.title = path ?? messages.repository;
    button.setAttribute(
      "aria-label",
      name ? `${messages.repository}: ${name}` : messages.repository,
    );
  }

  async #load(): Promise<void> {
    const turn = ++this.#turn;
    this.#choices = [];
    this.#state = messages.loading;
    this.#render();
    try {
      const choices = await this.handlers.load();
      if (turn !== this.#turn) return;
      this.#choices = choices;
      this.#state = null;
    } catch (error) {
      if (turn !== this.#turn) return;
      this.#state = reasonOf(error);
    }
    this.#render();
  }

  #option(path: string, ...children: HTMLElement[]): HTMLElement {
    const option = element("div", { title: path }, ...children);
    option.setAttribute("role", "option");
    if (path === this.#current) option.setAttribute("aria-current", "true");
    option.addEventListener("click", () => {
      this.#dropdown.close();
      this.handlers.onPick(path);
    });
    return option;
  }

  #render(): void {
    const { text } = this.#dropdown;
    const found = matchChoices(this.#choices, text);
    // 打った場所は、その場所を途中に含むほかの候補より先に選べるようにする
    const typed = text.startsWith("/")
      ? [this.#option(text, nameText(messages.openPath), pathText(text))]
      : [];
    const options = [...typed];
    const groups = GROUPS.flatMap((group) => {
      const items = found
        .filter((item) => item.group === group)
        .map((item) => this.#option(item.path, ...choiceTexts(item)));
      options.push(...items);
      return items.length > 0 ? [groupOf(messages.groups[group], items)] : [];
    });
    this.#dropdown.fill({
      children: [...typed, ...groups],
      options,
      status:
        this.#state ??
        (options.length > 0 ? messages.pickerHint : messages.noChoices),
    });
  }
}
