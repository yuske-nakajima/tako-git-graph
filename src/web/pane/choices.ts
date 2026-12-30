import type { ChoiceGroup, RepositoryChoice } from "../../messages.js";
import { messages } from "../language.js";
import { element } from "./dom.js";

/** macOS のファイル名は、濁点を分けた形で保存されていることがある。 */
const plain = (text: string) => text.normalize("NFC").toLowerCase();

/** 空白で区切ったすべての文字を、名前、場所、ブランチのどれかに含むもの。 */
export function matchChoices(
  choices: readonly RepositoryChoice[],
  text: string,
): RepositoryChoice[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  return choices.filter(({ name, path, branch }) => {
    const target = plain(`${name}\n${path}\n${branch ?? ""}`);
    return words.every((word) => target.includes(word));
  });
}

export const nameText = (name: string) =>
  element("span", { className: "picker-name" }, name);

/** 場所は後ろのほうで見分けるので、長ければ前を省く。bdi がないと、記号の並びが入れ替わる。 */
export const pathText = (path: string) =>
  element("span", { className: "picker-path" }, element("bdi", {}, path));

export const choiceTexts = ({ name, path, branch }: RepositoryChoice) => [
  nameText(name),
  element("span", { className: "picker-branch" }, branch),
  pathText(path),
];

/** 見出しを付けたまとまり。 */
export function groupOf(
  group: ChoiceGroup,
  options: HTMLElement[],
): HTMLElement {
  const label = messages.groups[group];
  const heading = element("div", { className: "picker-heading" }, label);
  heading.setAttribute("aria-hidden", "true");
  const created = element("div", {}, heading, ...options);
  created.setAttribute("role", "group");
  created.setAttribute("aria-label", label);
  return created;
}
