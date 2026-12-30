import type { GraphRef, Head, RefKind } from "../../messages.js";
import { messages } from "../language.js";
import { closestOf, groupOf, includesWords, nameText } from "./choices.js";
import { element, shortId } from "./dom.js";
import { Dropdown } from "./dropdown.js";
import { type RefNode, refTree } from "./ref-tree.js";

const KINDS: [RefKind, string][] = [
  ["branch", messages.branches],
  ["remote", messages.remotes],
  ["tag", messages.tags],
];

/** 検索と折りたたみのある、ブランチとタグの一覧。 */
export class RefPicker {
  readonly #dropdown = new Dropdown({
    id: "refs",
    label: messages.jump,
    search: messages.refSearch,
    role: "tree",
    onOpen: () => this.#render(),
    onInput: () => {
      this.#closed.clear();
      this.#render();
    },
    onKey: (key, active) => this.#onKey(key, active),
  });
  #refs: readonly GraphRef[] = [];
  #branch: string | null = null;
  /** 開いたまとまり。 */
  readonly #opened = new Set<string>();
  /** 検索では開いて出すので、閉じたほうを覚える。 */
  readonly #closed = new Set<string>();

  constructor(private readonly onPick: (commit: string) => void) {
    this.set([], null);
  }

  get element(): HTMLElement {
    return this.#dropdown.element;
  }

  /** ボタンに、今のブランチを示す。ブランチから離れていれば、今のコミットを示す。 */
  #show(head: Head | null): void {
    const { button } = this.#dropdown;
    const place = head?.branch ?? (head?.commit && shortId(head.commit));
    const label = place ? messages.jumpFrom(place) : messages.jump;
    button.textContent = place || messages.jumpTo;
    button.title = label;
    button.setAttribute("aria-label", label);
  }

  /** @param head 今の位置。リポジトリを開いていなければ null */
  set(refs: readonly GraphRef[], head: Head | null): void {
    this.#show(head);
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

  /** 打っている間は、左右のキーを文字の移動に使う。 */
  #onKey(key: string, active: HTMLElement | undefined): boolean {
    const isRight = key === "ArrowRight";
    if (!active || this.#dropdown.text || !(isRight || key === "ArrowLeft"))
      return false;
    const { options } = this.#dropdown;
    const at = options.indexOf(active);
    const expanded = active.getAttribute("aria-expanded");
    const level = Number(active.getAttribute("aria-level"));
    if (expanded === String(!isRight)) this.#toggle(active.dataset.key ?? "");
    else if (isRight) {
      if (expanded) this.#dropdown.activate(at + 1);
    } else if (level > 1)
      this.#dropdown.activate(
        options
          .slice(0, at)
          .findLastIndex(
            (option) => Number(option.getAttribute("aria-level")) < level,
          ),
      );
    return true;
  }

  #item(node: RefNode, level: number): HTMLElement {
    const { key, label, ref, count } = node;
    const item = element(
      "div",
      { title: ref?.name ?? label },
      nameText(label),
      !ref && element("span", { className: "picker-count" }, String(count)),
    );
    item.dataset.key = key;
    item.setAttribute("role", "treeitem");
    item.setAttribute("aria-level", String(level));
    item.style.setProperty("--level", String(level - 1));
    if (!ref) item.setAttribute("aria-expanded", String(this.#isOpen(key)));
    item.addEventListener("click", () => {
      if (!ref) {
        this.#toggle(key);
        return;
      }
      this.#dropdown.close();
      this.onPick(ref.commit);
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
      const key = `${ref.kind}:${ref.name}`;
      const item = this.#item(
        { key, label: ref.name, ref, children: [], count: 1 },
        1,
      );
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
    const options: HTMLElement[] = [];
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
      near ?? (text ? closestOf(options, text) : 0),
      options.length - 1,
    );
    const kept = options.findIndex(({ dataset }) => dataset.key === active);
    this.#dropdown.fill({
      children: groups,
      options,
      status: options.length > 0 ? messages.refHint : messages.noRefs,
      active: Math.max(0, kept >= 0 ? kept : fallback),
    });
  }
}
