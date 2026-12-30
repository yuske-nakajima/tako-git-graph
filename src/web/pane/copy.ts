import { CHANGES_ID } from "../../messages.js";
import { messages } from "../language.js";
import type { App } from "./app.js";
import type { Place } from "./ask.js";
import {
  type CopyItem,
  commitCopies,
  fileCopies,
  lineCopies,
  rangeCopies,
  type Sides,
} from "./copies.js";
import { contentOf, lineAt, selectedLines } from "./diff.js";
import { need } from "./dom.js";
import type { Files } from "./files.js";
import { showCopyMenu } from "./menu.js";
import { placeOf } from "./place.js";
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

/** コミットか範囲の項目。 */
async function placeCopies(
  app: App,
  { repository, id, from }: Place,
): Promise<CopyItem[]> {
  const { web } = app;
  if (from) return rangeCopies(from, id, web);
  const refs = app.model.info?.refs ?? [];
  // 一覧には件名しかない。読めなくても、ほかの項目は写せる
  const { message } = await request<{ message: string | null }>("/message", {
    repository,
    id,
  }).catch(() => ({ message: null }));
  return commitCopies({ id, message }, refs, web);
}

/** 求められた回数。読んでいる間に別のメニューを求められたら、古いほうを出さない。 */
let latest = 0;

async function showPlace(app: App, place: Place, point: Point): Promise<void> {
  const turn = ++latest;
  const items = await placeCopies(app, place);
  if (turn === latest && place.repository === app.model.repository)
    showCopyMenu([items], point);
}

/** diff の行の項目。選んだ行の外を押したら、押した行を対象にする。 */
function linesOf(
  files: Files,
  target: Element,
  sides: Sides,
  web: string | null,
): CopyItem[] {
  const file = files.fileOf(target);
  if (!file) return [];
  const row = target.closest(".line");
  const selected = selectedLines();
  const isSelected =
    selected?.path === file.path &&
    (!row || window.getSelection()?.containsNode(row, true));
  const lines = isSelected ? selected : row && lineAt(row);
  if (!lines) return [];
  const text = contentOf(lines);
  return [
    ...lineCopies(file, lines, sides, web),
    ...(text ? [{ label: messages.copies.content, text }] : []),
  ];
}

/** ファイルと、その diff の行のメニュー。 */
function showFile(app: App, target: Element, point: Point): boolean {
  const { files } = app.detail;
  const file = files?.fileOf(target);
  if (!files || !file) return false;
  // コミット前の変更は、HEAD と比べている
  const sides = files.sides.new
    ? files.sides
    : { old: app.model.info?.head.commit ?? null, new: null };
  latest += 1;
  showCopyMenu(
    [linesOf(files, target, sides, app.web), fileCopies(file, sides, app.web)],
    point,
  );
  return true;
}

/** 詳細の見出しのボタンから開く。 */
export function showDetailCopies(app: App, button: HTMLElement): void {
  const place = app.detail.asked;
  if (place) void showPlace(app, place, below(button));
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
  detail.addEventListener("click", (event) => {
    const button = (event.target as Element).closest(".copy-file");
    if (button) showFile(app, button, below(button));
  });
}
