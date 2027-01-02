import {
  formatTakoReference,
  TAKO_REFERENCE_LIMIT,
  type TakoSelection,
} from "@yuske-nakajima/tako-plugin-kit";
import { CHANGES_ID } from "../../messages.js";
import { messages } from "../language.js";
import type { SelectedLines } from "./diff.js";
import { shortId } from "./dom.js";
import type { Place } from "./place.js";

const PLUGIN = "git-graph";

interface Contents {
  /** コミットのメッセージ。 */
  text?: string;
  /** 変えたファイル。行を渡したら、その行のファイルを使う。 */
  file?: string;
  lines?: SelectedLines | null;
}

const nameOf = (path: string) => path.split("/").at(-1) ?? path;

/** 選んだ場所を、Claude がツールで読み直せる形にする。 */
export function selectionOf(
  { repository, id, from }: Place,
  { text = "", lines = null, file = lines?.path }: Contents = {},
): TakoSelection {
  const isChanges = id === CHANGES_ID;
  const range = lines && (lines.from === lines.to ? "" : `-${lines.to}`);
  const values: Record<string, string> = {
    repository,
    ...(isChanges ? { changes: "true" } : { commit: id }),
    ...(from ? { from } : {}),
    ...(file ? { file } : {}),
    ...(lines ? { lines: `${lines.from}${range}` } : {}),
    ...(lines?.side === "old" ? { side: "old" } : {}),
  };
  // 長すぎる属性が 1 つでもあると、tako は全体を受け取らない
  const entries = Object.entries(values);
  const fits = ([, value]: [string, string]) =>
    value.length <= TAKO_REFERENCE_LIMIT.attribute;
  const place = isChanges
    ? messages.uncommitted
    : from
      ? `${shortId(from)}..${shortId(id)}`
      : shortId(id);
  const label = [
    nameOf(repository),
    place,
    ...(file ? [`${nameOf(file)}${lines ? `:${values.lines}` : ""}`] : []),
  ].join(" ");
  const moved = entries.filter((entry) => !fits(entry));
  return {
    label: label.slice(0, TAKO_REFERENCE_LIMIT.label),
    attributes: {
      ...Object.fromEntries(entries.filter(fits)),
      // 本文に元からある「file: …」と、移した値を見分けられるようにする
      ...(moved.length > 0
        ? { overflow: moved.map(([name]) => name).join(" ") }
        : {}),
    },
    text: [
      ...moved.map(([name, value]) => `${name}: ${value}`),
      ...(lines?.lines ?? (text ? [text.trimEnd()] : [])),
    ].join("\n"),
  };
}

/** どこのものかを示す印で囲んだ、コピーする文。 */
export function markOf({ attributes, text }: TakoSelection): string {
  return formatTakoReference({ plugin: PLUGIN, attributes, text });
}
