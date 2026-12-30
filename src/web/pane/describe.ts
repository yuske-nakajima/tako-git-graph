import type { CommitDetail } from "../../messages.js";
import { dateText, messages } from "../language.js";
import { button, element, shortId } from "./dom.js";

/** コミットのメッセージ、作者、日時、親。 */
export function describeCommit(
  commit: CommitDetail,
  onJump: (id: string) => void,
  parentChoice: HTMLElement | null,
): HTMLElement[] {
  const person = (label: string, name: string, time: number) =>
    element(
      "p",
      { className: "person" },
      element("span", { className: "hint" }, label),
      element("span", {}, name),
      element("time", { className: "hint" }, dateText(time)),
    );
  const parents = element(
    "p",
    { className: "parents" },
    element("span", { className: "hint" }, messages.parents),
    ...commit.parents.map((id) => button(shortId(id), () => onJump(id))),
  );
  return [
    element("pre", { className: "message" }, commit.message),
    person(
      messages.authored,
      `${commit.author} <${commit.email}>`,
      commit.time,
    ),
    ...(commit.committer !== commit.author || commit.committedAt !== commit.time
      ? [person(messages.committed, commit.committer, commit.committedAt)]
      : []),
    ...(commit.parents.length > 0 ? [parents] : []),
    ...(parentChoice ? [parentChoice] : []),
    ...(commit.boundary
      ? [element("p", { className: "hint" }, messages.boundary)]
      : []),
  ];
}
