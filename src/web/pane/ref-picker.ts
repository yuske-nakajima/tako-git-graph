import {
  type GraphRef,
  type Head,
  type RefKind,
  refKey,
} from "../../messages.js";
import { messages } from "../language.js";
import { closestOf, groupOf, includesWords, nameText } from "./choices.js";
import { element } from "./dom.js";
import { Dropdown } from "./dropdown.js";
import { type RefNode, refTree } from "./ref-tree.js";
import { moveInTree, treeItem } from "./tree-item.js";

const KINDS: [RefKind, string][] = [
  ["branch", messages.branches],
  ["remote", messages.remotes],
  ["tag", messages.tags],
];

/** すべてのブランチに戻す項目。 */
const ALL_KEY = "all";

/** 検索と折りたたみのある、ブランチとタグの一覧。 */
export class RefPicker {
  readonly #dropdown = new Dropdown({
    id: "refs",
    label: messages.chooseRef,
    search: messages.refSearch,
    role: "tree",
    onOpen: () => this.#open(),
    onInput: () => {
      this.#closed.clear();
      this.#render();
    },
    onKey: (key, active) =>
      moveInTree(this.#dropdown, key, active, (folder) => this.#toggle(folder)),
  });
  #refs: readonly GraphRef[] = [];
  #branch: string | null = null;
  #shown: string | null = null;
  /** 開いたまとまり。 */
  readonly #opened = new Set<string>();
  /** 検索では開いて出すので、閉じたほうを覚える。 */
  readonly #closed = new Set<string>();

  /** @param onPick 選んだものの refKey を受け取る。すべてなら null */
  constructor(private readonly onPick: (ref: string | null) => void) {
    this.set([], null, null);
  }

  get element(): HTMLElement {
    return this.#dropdown.element;
  }

  /** ボタンに、見ているグラフの名前を示す。 */
  #show(shown: string | null): void {
    this.#shown = shown;
    const { button } = this.#dropdown;
    const name = shown?.slice(shown.indexOf(":") + 1) ?? messages.allRefs;
    button.textContent = name;
    button.title = messages.showing(name);
    button.setAttribute("aria-label", button.title);
  }

  /** 見ているブランチのまとまりを開いて、選んでおく。 */
  #open(): void {
    const shown = this.#shown ?? ALL_KEY;
    // まとまりの key は、中にある名前の key の先頭と同じ
    for (const { index } of shown.matchAll(/[/.]/g))
      this.#opened.add(shown.slice(0, index + 1));
    this.#render(shown);
  }

  /**
   * @param head 今の位置。リポジトリを開いていなければ null
   * @param shown 示しているブランチかタグの refKey。すべてなら null
   */
  set(
    refs: readonly GraphRef[],
    head: Head | null,
    shown: string | null,
  ): void {
    this.#show(shown);
    const branch = head?.branch ?? null;
    // 作り直すと、押している途中の項目が消えて、押したことが届かない
    const isSame =
      branch === this.#branch &&
      JSON.stringify(refs) === JSON.stringify(this.#refs);
    this.#refs = refs;
    this.#branch = branch;
    const { isOpen, button, options } = this.#dropdown;
    button.disabled = refs.length === 0;
    if (!isOpen || isSame) return;
    if (refs.length === 0) {
      this.#dropdown.close();
      return;
    }
    const at = options.findIndex(
      (option) => option.getAttribute("aria-selected") === "true",
    );
    const key = options[at]?.dataset.key;
    this.#render(key, at < 0 ? undefined : at);
    // 選んでいた名前が消えたときは、代わりに選んだ項目を見せる
    if (this.#dropdown.options.every(({ dataset }) => dataset.key !== key))
      this.#dropdown.reveal();
  }

  #isOpen(key: string): boolean {
    return this.#dropdown.text ? !this.#closed.has(key) : this.#opened.has(key);
  }

  #toggle(key: string): void {
    const set = this.#dropdown.text ? this.#closed : this.#opened;
    if (!set.delete(key)) set.add(key);
    this.#render(key);
    this.#dropdown.reveal();
  }

  #item({ key, label, ref, count }: RefNode, level: number): HTMLElement {
    if (ref) return this.#choice(refKey(ref), label, level, ref.name);
    const item = treeItem(
      key,
      level,
      { title: label },
      nameText(label),
      element("span", { className: "picker-count" }, String(count)),
    );
    item.setAttribute("aria-expanded", String(this.#isOpen(key)));
    item.addEventListener("click", () => this.#toggle(key));
    return item;
  }

  /** 押すと、そのグラフを出す項目。 */
  #choice(
    ref: string | null,
    label: string,
    level = 1,
    title = label,
  ): HTMLElement {
    const item = treeItem(ref ?? ALL_KEY, level, { title }, nameText(label));
    item.addEventListener("click", () => {
      this.#dropdown.close();
      this.onPick(ref);
    });
    return item;
  }

  #items(nodes: readonly RefNode[], level = 1): HTMLElement[] {
    return nodes.flatMap((node) => [
      this.#item(node, level),
      ...(this.#isOpen(node.key) ? this.#items(node.children, level + 1) : []),
    ]);
  }

  /** 今のブランチは、まとまりに入れずに一番上に出す。 */
  #current(refs: readonly GraphRef[]): HTMLElement[] {
    return refs.map((ref) => {
      const item = this.#choice(refKey(ref), ref.name);
      item.setAttribute("aria-current", "true");
      return item;
    });
  }

  /**
   * @param active 選んでおく項目。省くと、検索では打った文字に一番近い名前、ほかでは先頭
   * @param near その項目がないときに選ぶ番号
   */
  #render(active?: string, near?: number): void {
    const { text } = this.#dropdown;
    const found = this.#refs.filter(({ name }) => includesWords(name, text));
    const isCurrent = ({ kind, name }: GraphRef) =>
      kind === "branch" && name === this.#branch;
    const all = includesWords(messages.allRefs, text)
      ? [this.#choice(null, messages.allRefs)]
      : [];
    const options = [...all];
    const groups = KINDS.flatMap(([kind, label]) => {
      const refs = found.filter((ref) => ref.kind === kind);
      if (refs.length === 0) return [];
      const items = [
        ...this.#current(refs.filter(isCurrent)),
        ...this.#items(refTree(refs.filter((ref) => !isCurrent(ref)))),
      ];
      options.push(...items);
      return [groupOf(label, items)];
    });
    const fallback = Math.min(
      near ??
        (text ? all.length + closestOf(options.slice(all.length), text) : 0),
      options.length - 1,
    );
    const kept = options.findIndex(({ dataset }) => dataset.key === active);
    this.#dropdown.fill({
      children: [...all, ...groups],
      options,
      status: options.length > 0 ? messages.refHint : messages.noRefs,
      active: Math.max(0, kept >= 0 ? kept : fallback),
    });
  }
}
