import { type SelectedLines, selectedLines } from "./diff.js";

/** diff で選んでいる行。読み直しで選択が外れても、利用者がほかを押すまで覚える。 */
export class SelectedText {
  #live: SelectedLines | null = null;
  #kept: SelectedLines | null = null;

  constructor(onChange: () => void) {
    document.addEventListener("selectionchange", () => {
      const before = this.lines;
      this.#live = selectedLines();
      if (this.#live) this.#kept = null;
      // 別の場所に移って消えた選択は、利用者が外したものではない
      if (before || this.#live) onChange();
    });
    document.addEventListener("pointerdown", () => {
      if (!this.#kept) return;
      this.#kept = null;
      onChange();
    });
  }

  get lines(): SelectedLines | null {
    return this.#live ?? this.#kept;
  }

  /** diff を入れ替えると選んだ文字が外れるので、その前に覚える。 */
  keep(): void {
    this.#kept = selectedLines() ?? this.#kept;
  }

  /** 別の場所に移った。 */
  reset(): void {
    this.#live = null;
    this.#kept = null;
  }
}
