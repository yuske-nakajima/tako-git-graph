import {
  CHANGES_ID,
  type CommitDetail,
  type Comparison,
  type FileList,
} from "../../messages.js";
import { messages } from "../language.js";
import { describeCommit } from "./describe.js";
import { element, shortId } from "./dom.js";
import { Files } from "./files.js";
import type { Place } from "./place.js";
import { request } from "./request.js";

export interface ContentHandlers {
  onJump: (id: string) => void;
  parentChoice: (commit: CommitDetail) => HTMLElement;
}

/** 選んだ場所の説明と、変えたファイルの一覧を読む。 */
export async function readContent(
  { repository, id, from }: Place,
  opened: ReadonlySet<string>,
  { onJump, parentChoice }: ContentHandlers,
): Promise<[HTMLElement[], Files]> {
  if (id === CHANGES_ID) {
    const list = await request<FileList>("/changes", { repository });
    return [[], new Files(list, { repository }, opened)];
  }
  if (from) {
    const range = await request<Comparison>("/comparison", {
      repository,
      from,
      to: id,
    });
    return [
      [element("p", {}, messages.rangeCommits(range.commits))],
      new Files(range, { repository, from, to: id }, opened),
    ];
  }
  const commit = await request<CommitDetail>("/commit", { repository, id });
  return [
    describeCommit(
      commit,
      onJump,
      commit.parents.length > 1 ? parentChoice(commit) : null,
    ),
    new Files(
      commit,
      { repository, to: id },
      opened,
      commit.parents[0] ?? null,
    ),
  ];
}

/** マージの親を並べた選択欄。 */
export function parentSelect(parents: readonly string[]): HTMLSelectElement {
  return element(
    "select",
    {},
    ...parents.map((parent, index) => {
      const option = element(
        "option",
        {},
        messages.parent(index + 1, shortId(parent)),
      );
      option.value = parent;
      return option;
    }),
  );
}
