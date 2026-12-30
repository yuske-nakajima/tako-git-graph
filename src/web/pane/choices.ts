import type { ChoiceGroup, RepositoryChoice } from "../../messages.js";
import { messages } from "../language.js";
import { element } from "./dom.js";

/** 空白で区切ったすべての文字を、名前、場所、ブランチのどれかに含むもの。 */
export function matchChoices(
  choices: readonly RepositoryChoice[],
  text: string,
): RepositoryChoice[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return choices.filter(({ name, path, branch }) => {
    const target = `${name}\n${path}\n${branch ?? ""}`.toLowerCase();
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
