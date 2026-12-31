import { element } from "./dom.js";
import type { Dropdown } from "./dropdown.js";

const levelOf = (item: HTMLElement) => Number(item.getAttribute("aria-level"));

/** @param level 一番外を 1 とする深さ */
export function treeItem(
  key: string,
  level: number,
  properties: { title: string },
  ...children: HTMLElement[]
): HTMLElement {
  const item = element("div", properties, ...children);
  item.dataset.key = key;
  item.setAttribute("role", "treeitem");
  item.setAttribute("aria-level", String(level));
  item.style.setProperty("--level", String(level - 1));
  return item;
}

/**
 * 左右のキーで、まとまりを開け閉めし、中と外を行き来する。
 * 打っている間は、左右のキーを文字の移動に使う。
 * @returns 受け取ったキーなら true
 */
export function moveInTree(
  dropdown: Dropdown,
  key: string,
  active: HTMLElement | undefined,
  toggle: (key: string) => void,
): boolean {
  const isRight = key === "ArrowRight";
  if (!active || dropdown.text || !(isRight || key === "ArrowLeft"))
    return false;
  const { options } = dropdown;
  const at = options.indexOf(active);
  const expanded = active.getAttribute("aria-expanded");
  if (expanded === String(!isRight)) toggle(active.dataset.key ?? "");
  else if (isRight) {
    if (expanded) dropdown.activate(at + 1);
  } else if (levelOf(active) > 1)
    dropdown.activate(
      options
        .slice(0, at)
        .findLastIndex((option) => levelOf(option) < levelOf(active)),
    );
  return true;
}
