import { messages } from "../language.js";
import { button, element, need } from "./dom.js";

/** failure は次の成功で消える。connection はつながるまで、place は閉じるまで残る。 */
export type NoticeKind = "failure" | "connection" | "place";

/** 画面の上に出す知らせ。 */
export class Notice {
  readonly #panel = need("notice");
  readonly #text = element("span");
  readonly #shown = new Map<NoticeKind, string>();

  constructor() {
    this.#panel.append(
      this.#text,
      button(
        "×",
        () => {
          this.#shown.clear();
          this.#render();
        },
        { name: messages.dismiss },
      ),
    );
  }

  #render(): void {
    this.#panel.hidden = this.#shown.size === 0;
    this.#text.textContent = [...this.#shown.values()].join(" ");
  }

  show(kind: NoticeKind, text: string): void {
    this.#shown.set(kind, text);
    this.#render();
  }

  clear(kind: NoticeKind): void {
    if (this.#shown.delete(kind)) this.#render();
  }
}
