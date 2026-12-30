import { sendTakoMessage } from "@yuske-nakajima/tako-plugin-kit";
import { CHANGES_ID } from "../../messages.js";
import { messages } from "../language.js";
import type { SelectedLines } from "./diff.js";
import { button, element, isComposing } from "./dom.js";

/** 会話に送る diff の行数。残りは Claude がツールで読める。 */
const MAX_LINES = 80;

export interface Place {
  repository: string;
  /** コミットか、範囲の終わり。 */
  id: string;
  /** 範囲の始まり。 */
  from: string | null;
}

/** 会話に送る文。選んだ場所を、Claude がツールで読み直せる形で添える。 */
export function askText(
  question: string,
  { repository, id, from }: Place,
  lines: SelectedLines | null,
): string {
  const place =
    id === CHANGES_ID
      ? messages.askChanges
      : from
        ? `${messages.askRange}: ${from}..${id}`
        : `${messages.askCommit}: ${id}`;
  const text = [
    question.trim() || messages.askDefault,
    "",
    `${messages.askContext}:`,
    `- ${messages.askRepository}: ${repository}`,
    `- ${place}`,
  ];
  if (lines) {
    text.push(
      `- ${messages.askFile}: ${JSON.stringify(lines.path)} (${messages.askLines(lines.side, lines.from, lines.to)})`,
    );
    const shown = lines.lines.slice(0, MAX_LINES);
    if (lines.lines.length > MAX_LINES) shown.push("…");
    // diff の中の ``` で囲みが閉じないよう、中のどれよりも長くする
    const longest = Math.max(
      2,
      ...(shown.join("\n").match(/`+/g) ?? []).map(({ length }) => length),
    );
    const fence = "`".repeat(longest + 1);
    text.push("", `${fence}diff`, ...shown, fence);
  }
  return text.join("\n");
}

export interface Ask {
  element: HTMLElement;
  /** 選んだ場所が変わった。前の場所の行と知らせを残さない。 */
  reset: () => void;
  /** diff を入れ替えると選んだ文字が外れるので、その前に覚える。 */
  keep: () => void;
}

/** 選んだ場所について、開いている会話で聞く欄。 */
export function createAsk(
  getPlace: () => Place | null,
  getLines: () => SelectedLines | null,
  sendText = sendTakoMessage,
): Ask {
  const input = element("textarea");
  input.rows = 1;
  input.placeholder = messages.askPlaceholder;
  input.setAttribute("aria-label", messages.askPlaceholder);
  const status = element("p", { className: "hint" }, messages.askHint);
  status.setAttribute("role", "status");
  // 欄に移ると diff で選んだ文字が外れるので、移る前の行を覚えておく
  let lines: SelectedLines | null = null;
  const remember = () => {
    if (document.activeElement !== input) lines = getLines();
  };
  input.addEventListener("pointerdown", remember);
  const send = async () => {
    const place = getPlace();
    if (!place || ask.disabled) return;
    ask.disabled = true;
    const sent = await sendText(
      askText(input.value, place, getLines() ?? lines),
    );
    ask.disabled = false;
    status.textContent = sent ? messages.asked : messages.notSent;
    if (!sent) return;
    input.value = "";
    lines = null;
  };
  const ask = button(messages.ask, () => void send(), { className: "primary" });
  // 押したときに、diff で選んだ文字を外さない
  ask.addEventListener("pointerdown", (event) => event.preventDefault());
  ask.addEventListener("mousedown", (event) => event.preventDefault());
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || isComposing(event)) return;
    event.preventDefault();
    void send();
  });
  const panel = element("div", { className: "ask" }, input, ask, status);
  const reset = () => {
    lines = null;
    status.textContent = messages.askHint;
  };
  // 文字を選び直すときと同じように、ほかの場所を押したら外す
  document.addEventListener("pointerdown", ({ target }) => {
    if (lines && !panel.contains(target as Node)) reset();
  });
  return {
    element: panel,
    reset,
    keep: () => {
      const now = getLines();
      if (!now) return;
      lines = now;
      status.textContent = messages.askKept(
        now.path,
        messages.askLines(now.side, now.from, now.to),
      );
    },
  };
}
