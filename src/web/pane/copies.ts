import type { ChangedFile, GraphRef } from "../../messages.js";
import { messages } from "../language.js";
import type { SelectedLines } from "./diff.js";
import { shortId } from "./dom.js";

/** コピーのメニューの 1 項目。 */
export interface CopyItem {
  label: string;
  text: string;
}

/** 比べている 2 つのコミット。作業中のファイルと、ないものは null。 */
export interface Sides {
  old: string | null;
  new: string | null;
}

const item = (label: string, text: string): CopyItem => ({ label, text });
const link = (url: string | null, label = messages.copies.link): CopyItem[] =>
  url ? [item(label, url)] : [];

export function commitCopies(
  { id, message }: { id: string; message: string | null },
  refs: readonly GraphRef[],
  web: string | null,
): CopyItem[] {
  return [
    item(messages.copies.hash, id),
    item(messages.copies.shortHash, shortId(id)),
    ...(message ? [item(messages.copies.message, message.trimEnd())] : []),
    ...refs
      .filter(({ commit }) => commit === id)
      .map(({ kind, name }) => item(messages.copies.refs[kind], name)),
    ...link(web && `${web}/commit/${id}`),
  ];
}

export function rangeCopies(
  from: string,
  to: string,
  web: string | null,
): CopyItem[] {
  return [
    item(messages.copies.range, `${shortId(from)}..${shortId(to)}`),
    item(messages.copies.fullRange, `${from}..${to}`),
    ...link(web && `${web}/compare/${from}..${to}`),
  ];
}

/** ファイルのある側。消したファイルは、消す前のコミットにしかない。 */
function placeOf(
  { path, from, status }: ChangedFile,
  sides: Sides,
  side: "old" | "new",
) {
  return side === "old" || status === "deleted"
    ? { revision: sides.old, path: from ?? path }
    : { revision: sides.new, path };
}

const encode = (path: string) =>
  path.split("/").map(encodeURIComponent).join("/");

function blob(
  web: string | null,
  { revision, path }: { revision: string | null; path: string },
  lines = "",
): string | null {
  if (!web || !revision) return null;
  // 整形して表示されるファイルでは、行を指しても移らない
  const plain = lines && /\.(?:md|markdown|mdx)$/i.test(path) ? "?plain=1" : "";
  return `${web}/blob/${revision}/${encode(path)}${plain}${lines}`;
}

const pinned = (revision: string | null, text: string) =>
  revision ? `${shortId(revision)}:${text}` : text;

export function fileCopies(
  file: ChangedFile,
  sides: Sides,
  web: string | null,
): CopyItem[] {
  const place = placeOf(file, sides, "new");
  return [
    item(messages.copies.path, place.path),
    ...(place.revision
      ? [item(messages.copies.pinnedPath, pinned(place.revision, place.path))]
      : []),
    ...(file.from && file.status !== "deleted"
      ? [item(messages.copies.oldPath, file.from)]
      : []),
    ...link(blob(web, place)),
  ];
}

export function lineCopies(
  file: ChangedFile,
  { side, from, to }: Pick<SelectedLines, "side" | "from" | "to">,
  sides: Sides,
  web: string | null,
): CopyItem[] {
  const place = placeOf(file, sides, side);
  const isOne = from === to;
  return [
    item(
      messages.copies.lines,
      pinned(place.revision, `${place.path}:${isOne ? from : `${from}-${to}`}`),
    ),
    ...link(
      blob(web, place, isOne ? `#L${from}` : `#L${from}-L${to}`),
      messages.copies.lineLink,
    ),
  ];
}
