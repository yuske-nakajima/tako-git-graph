import { CHANGES_ID } from "../../messages.js";
import { messages } from "../language.js";
import type { App } from "./app.js";
import {
  type CopyItem,
  commitCopies,
  fileCopies,
  lineCopies,
  rangeCopies,
  type Sides,
} from "./copies.js";
import { contentOf, lineAt, selectedLines, selectedRows } from "./diff.js";
import { need } from "./dom.js";
import type { Files } from "./files.js";
import { showCopyMenu } from "./menu.js";
import { type Place, placeOf } from "./place.js";
import { markOf, selectionOf } from "./reference.js";
import { request } from "./request.js";

interface Point {
  x: number;
  y: number;
}

function below(target: Element): Point {
  const { left, bottom } = target.getBoundingClientRect();
  return { x: left, y: bottom };
}

/** 押したところ。キーボードで求められたときは、対象の下。 */
const pointOf = ({ clientX, clientY }: MouseEvent, target: Element): Point =>
  clientX !== 0 || clientY !== 0 ? { x: clientX, y: clientY } : below(target);

function markItem(
  place: Place,
  contents: Parameters<typeof selectionOf>[1] = {},
): CopyItem {
  const { mark, markLines, markFile } = messages.copies;
  return {
    label: contents.lines ? markLines : contents.file ? markFile : mark,
    text: markOf(selectionOf(place, contents)),
  };
}

/** コミットか範囲の項目。コミットの変更を親と比べていれば、その範囲も添える。 */
async function placeCopies(
  app: App,
  { repository, id, from }: Place,
  parent: string | null,
): Promise<CopyItem[][]> {
  const { web } = app;
  if (from)
    return [[markItem({ repository, id, from })], rangeCopies(from, id, web)];
  const refs = app.model.info?.refs ?? [];
  // 一覧には件名しかない。読めなくても、ほかの項目は写せる
  const { message } = await request<{ message: string | null }>("/message", {
    repository,
    id,
  }).catch(() => ({ message: null }));
  return [
    [
      markItem(
        { repository, id, from: parent },
        { text: parent ? "" : (message ?? "") },
      ),
    ],
    commitCopies({ id, message }, refs, web),
    parent ? rangeCopies(parent, id, web) : [],
  ];
}

/** ほかの操作を始めたとみなすもの。 */
const ACTIONS = ["pointerdown", "keydown", "wheel"];
let cancel = () => {};

/** 読んでいる間にほかの操作を始めたら、メニューを出さない。 */
async function showPlace(
  app: App,
  place: Place,
  point: Point,
  parent: string | null = null,
): Promise<void> {
  cancel();
  const abort = new AbortController();
  const { signal } = abort;
  cancel = () => abort.abort();
  for (const type of ACTIONS)
    document.addEventListener(type, cancel, { capture: true, signal });
  window.addEventListener("blur", cancel, { signal });
  const groups = await placeCopies(app, place, parent);
  if (signal.aborted) return;
  abort.abort();
  if (place.repository === app.model.repository) showCopyMenu(groups, point);
}

/** diff の行の項目。選んだ行の外を押したら、押した行を対象にする。 */
function linesOf(
  files: Files,
  target: Element,
  sides: Sides,
  { web, detail }: App,
): CopyItem[] {
  const file = files.fileOf(target);
  if (!file) return [];
  const row = target.closest(".line");
  const selected = selectedLines();
  const isSelected =
    selected?.path === file.path && (!row || selectedRows().includes(row));
  const lines = isSelected ? selected : row && lineAt(row);
  if (!lines) return [];
  const text = contentOf(lines);
  return [
    ...(detail.asked ? [markItem(detail.asked, { lines })] : []),
    ...lineCopies(file, lines, sides, web),
    ...(text ? [{ label: messages.copies.content, text }] : []),
  ];
}

/** ファイルと、その diff の行のメニュー。 */
function showFile(app: App, target: Element, point: Point): boolean {
  const { files, asked } = app.detail;
  const file = files?.fileOf(target);
  if (!files || !file) return false;
  // コミット前の変更は、HEAD と比べている
  const sides = files.sides.new
    ? files.sides
    : { old: app.model.info?.head.commit ?? null, new: null };
  cancel();
  showCopyMenu(
    [
      linesOf(files, target, sides, app),
      [
        ...(asked ? [markItem(asked, { file: file.path })] : []),
        ...fileCopies(file, sides, app.web),
      ],
    ],
    point,
  );
  return true;
}

/** 詳細の見出しのボタンから開く。 */
export function showDetailCopies(app: App, button: HTMLElement): void {
  const { place, asked } = app.detail;
  if (!place) return;
  const parent = place.from ? null : (asked?.from ?? null);
  void showPlace(app, place, below(button), parent);
}

/** 右クリックと、ファイルごとのボタンで、コピーのメニューを開く。 */
export function listenCopies(app: App): void {
  const list = need("list");
  list.addEventListener("contextmenu", (event) => {
    const { repository } = app.model;
    const active = list.getAttribute("aria-activedescendant");
    const row =
      (event.target as Element).closest<HTMLElement>("[data-id]") ??
      (active ? document.getElementById(active) : null);
    const id = row?.dataset.id;
    if (!row || !id || !repository || id === CHANGES_ID) return;
    event.preventDefault();
    const { selection } = app.graph;
    // 範囲の中を押したら、範囲を対象にする
    const isRange =
      selection?.from && row.getAttribute("aria-selected") === "true";
    const place = isRange
      ? placeOf(app.model, selection)
      : { repository, id, from: null };
    if (place) void showPlace(app, place, pointOf(event, row));
  });
  const detail = need("detail");
  detail.addEventListener("contextmenu", (event) => {
    const target = event.target as Element;
    if (showFile(app, target, pointOf(event, target))) event.preventDefault();
  });
  detail.addEventListener("mousedown", (event) => {
    // 押したときに、diff で選んだ文字を外さない
    if ((event.target as Element).closest(".copy-file")) event.preventDefault();
  });
  detail.addEventListener("click", (event) => {
    const button = (event.target as Element).closest(".copy-file");
    if (button) showFile(app, button, below(button));
  });
}
