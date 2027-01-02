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

  constructor(private readonly app: App) {}

  /** 利用者が、コミット、範囲、比べる親のどれかを選んだ。 */
  choose(): void {
    const { rows } = this.app.model;
    const { asked } = this.app.detail;
    const text =
      asked && !asked.from
        ? rows.commits[rows.indexOf(asked.id)]?.subject
        : undefined;
    this.#attached = asked && selectionOf(asked, { text });
  }

  /** 利用者が、diff の行を選ぶか、選択を外した。 */
  chooseLines(): void {
    const { asked, selected } = this.app.detail;
    if (asked && selected.lines)
      this.#attached = selectionOf(asked, { lines: selected.lines });
    // コミットに戻すと、外したコミットの札がまた出る
    else if (this.#attached?.attributes.lines) this.#attached = null;
    this.report();
  }

  report(): void {
    const { app } = this;
    // 戻す途中の「何も選んでいない」を知らせると、tako は外した札を出し直す
    if (app.isRestoring) return;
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
