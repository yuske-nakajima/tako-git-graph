import {
  reportTakoViewing,
  type TakoSelection,
} from "@yuske-nakajima/tako-plugin-kit";
import type { App } from "./app.js";
import { selectionOf } from "./reference.js";

/**
 * 見ているリポジトリと、利用者が選んだ場所を、tako のチャットに知らせる。
 * tako は、送るか外した内容と違うものが届くと札を出す。そのため、添える内容は、利用者が選んだときにだけ変える。
 */
export class Viewing {
  #attached: TakoSelection | null = null;
  #reported = "";

  /** 終わるまで知らせない処理の数。 */
  #holds = 0;

  constructor(private readonly app: App) {}

  /** run の途中の場所を知らせない。利用者が選んだものは、途中でもすぐに知らせる。 */
  async hold<T>(run: () => Promise<T>): Promise<T> {
    this.#holds += 1;
    try {
      return await run();
    } finally {
      this.#holds -= 1;
      this.report();
    }
  }

  /** 選んでいるコミット、範囲、比べる親を、チャットに添える。 */
  choose(): void {
    const { asked } = this.app.detail;
    const text =
      asked && !asked.from ? this.app.model.subjectOf(asked.id) : undefined;
    this.#attached = asked && selectionOf(asked, { text });
  }

  /** 利用者が、別の場所か比べる親を選んだ。 */
  chooseNow(): void {
    this.choose();
    this.#send();
  }

  /** 利用者が、diff の行を選ぶか、選択を外した。 */
  chooseLines(): void {
    const { asked, selected } = this.app.detail;
    if (asked && selected.lines)
      this.#attached = selectionOf(asked, { lines: selected.lines });
    // コミットに戻すと、外したコミットの札がまた出る
    else if (this.#attached?.attributes.lines) this.#attached = null;
    this.#send();
  }

  report(): void {
    // 途中の「何も選んでいない」を知らせると、tako は外した札を出し直す
    if (this.#holds === 0) this.#send();
  }

  #send(): void {
    const { app } = this;
    if (!app.detail.place) this.#attached = null;
    const viewing = {
      cwd: app.isBare ? null : app.model.repository,
      selection: this.#attached,
    };
    const reported = JSON.stringify(viewing);
    if (reported === this.#reported) return;
    this.#reported = reported;
    reportTakoViewing(viewing);
  }
}
