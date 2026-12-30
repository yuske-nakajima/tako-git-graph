import type { RepositoryChoice } from "../../messages.js";
import { element } from "./dom.js";

/** macOS のファイル名は、濁点を分けた形で保存されていることがある。 */
const plain = (text: string) => text.normalize("NFC").toLowerCase();

/** 空白で区切ったすべての文字を含むか。大文字と小文字を区別しない。 */
export function includesWords(target: string, text: string): boolean {
  const words = plain(text).split(/\s+/).filter(Boolean);
  const whole = plain(target);
  return words.every((word) => whole.includes(word));
}

/**
 * 打った文字と同じ名前、その文字が最後の段にある名前、その文字で始まる名前の順に選ぶ。
 * @param options 名前を title に持つ項目。まとまりは選ばない
 */
export function closestOf(
  options: readonly HTMLElement[],
  text: string,
): number {
  const typed = plain(text);
  const tests: ((name: string) => boolean)[] = [
    (name) => name === typed,
    (name) => name.endsWith(`/${typed}`),
    (name) => name.startsWith(typed),
    () => true,
  ];
  for (const test of tests) {
    const at = options.findIndex(
      (option) =>
        !option.hasAttribute("aria-expanded") && test(plain(option.title)),
    );
    if (at >= 0) return at;
  }
  return 0;
}

/** 打った文字を、名前、場所、ブランチのどれかに含むもの。 */
export const matchChoices = (
  choices: readonly RepositoryChoice[],
  text: string,
): RepositoryChoice[] =>
  choices.filter(({ name, path, branch }) =>
    includesWords(`${name}\n${path}\n${branch ?? ""}`, text),
  );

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
export function groupOf(label: string, options: HTMLElement[]): HTMLElement {
  const heading = element("div", { className: "picker-heading" }, label);
  heading.setAttribute("aria-hidden", "true");
  const created = element("div", {}, heading, ...options);
  created.setAttribute("role", "group");
  created.setAttribute("aria-label", label);
  return created;
}
