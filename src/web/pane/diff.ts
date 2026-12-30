import type { FileDiff } from "../../messages.js";
import { messages } from "../language.js";
import { element } from "./dom.js";

export interface DiffLine {
  kind: "hunk" | "added" | "removed" | "same" | "note";
  /** 変更前と変更後の行番号。その側にない行は null。 */
  old: number | null;
  new: number | null;
  text: string;
}

/** 1 つのファイルの patch を行に分ける。変更箇所より前の見出しは、知らせる行だけを残す。 */
export function parsePatch(patch: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let [before, after] = [0, 0];
  let inHunk = false;
  const texts = patch.split("\n");
  if (texts.at(-1) === "") texts.pop();
  for (const text of texts) {
    // 変更箇所の行は、空白か + - \\ で始まる。種類の変更では、見出しが 2 度出る
    if (text.startsWith("diff --git ")) inHunk = false;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      inHunk = true;
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      lines.push({ kind: "hunk", old: null, new: null, text });
    } else if (!inHunk) {
      if (/^(Binary|old mode|new mode|rename|copy|similarity)/.test(text))
        lines.push({ kind: "note", old: null, new: null, text });
    } else if (text.startsWith("+"))
      lines.push({ kind: "added", old: null, new: after++, text });
    else if (text.startsWith("-"))
      lines.push({ kind: "removed", old: before++, new: null, text });
    else if (text.startsWith("\\"))
      lines.push({ kind: "note", old: null, new: null, text });
    else lines.push({ kind: "same", old: before++, new: after++, text });
  }
  return lines;
}

const parsed = new WeakMap<Element, DiffLine>();

/** 行番号は、選んだ文字に混ざらないよう CSS で描く。 */
export function renderDiff(path: string, diff: FileDiff): HTMLElement {
  const lines = parsePatch(diff.patch);
  const view = element("div", { className: "diff" });
  view.dataset.path = path;
  for (const line of lines) {
    const row = element("div", { className: "line" }, line.text || " ");
    row.dataset.kind = line.kind;
    row.dataset.old = String(line.old ?? "");
    row.dataset.new = String(line.new ?? "");
    parsed.set(row, line);
    view.append(row);
  }
  if (lines.length === 0)
    view.append(element("p", { className: "hint" }, messages.noDiff));
  if (diff.truncated)
    view.append(element("p", { className: "hint" }, messages.diffTruncated));
  return view;
}

export interface SelectedLines {
  path: string;
  side: "old" | "new";
  from: number;
  to: number;
  lines: string[];
}

/** 選んだ文字がかかっている diff の行の要素。1 つのファイルの中だけを扱う。 */
export function selectedRows(selection = window.getSelection()): Element[] {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0)
    return [];
  const range = selection.getRangeAt(0);
  const node = range.startContainer;
  const start = node instanceof Element ? node : node.parentElement;
  const view = start?.closest<HTMLElement>(".diff");
  if (!view) return [];
  return [...view.querySelectorAll(".line")].filter((row) => {
    if (!range.intersectsNode(row)) return false;
    // 行の端に触れただけで、文字を 1 つも選んでいない行は除く
    const part = document.createRange();
    part.selectNodeContents(row);
    if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0)
      part.setStart(range.startContainer, range.startOffset);
    if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0)
      part.setEnd(range.endContainer, range.endOffset);
    return part.toString() !== "";
  });
}

/** 選んだ行の場所。消した行があって足した行がなければ、変更前の行として扱う。 */
export function selectedLines(
  selection = window.getSelection(),
): SelectedLines | null {
  const rows = selectedRows(selection);
  const path = rows[0]?.closest<HTMLElement>(".diff")?.dataset.path;
  if (!path) return null;
  const chosen = rows.flatMap((row) => parsed.get(row) ?? []);
  const has = (kind: DiffLine["kind"]) =>
    chosen.some((line) => line.kind === kind);
  const side = has("removed") && !has("added") ? "old" : "new";
  const numbers = chosen.flatMap((line) => line[side] ?? []);
  const [from, to] = [numbers.at(0), numbers.at(-1)];
  if (from === undefined || to === undefined) return null;
  return { path, side, from, to, lines: chosen.map(({ text }) => text) };
}

/** diff の 1 行の場所。行番号のない行では null。 */
export function lineAt(row: Element): SelectedLines | null {
  const line = parsed.get(row);
  const path = row.closest<HTMLElement>(".diff")?.dataset.path;
  const side = line?.new ? "new" : "old";
  const at = line?.[side];
  if (!line || !path || !at) return null;
  return { path, side, from: at, to: at, lines: [line.text] };
}

/** ファイルの中身としての文字。反対の側の行、見出し、行の頭の印を除く。 */
export function contentOf({ side, lines }: SelectedLines): string {
  const marks = side === "new" ? " +" : " -";
  return lines
    .filter((text) => text === "" || marks.includes(text.charAt(0)))
    .map((text) => text.slice(1))
    .join("\n");
}
