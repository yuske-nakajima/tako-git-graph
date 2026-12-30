import { messages } from "../language.js";
import type { CopyItem } from "./copies.js";
import { copyText, element } from "./dom.js";

/** コピーしたことを出しておく時間。 */
const SHOWN_MS = 1500;
/** 画面の端との間。 */
const EDGE = 8;

/** 区切り線で分けて並べる項目。 */
export type CopyGroups = readonly (readonly CopyItem[])[];

let close: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/** コピーできたかを、画面の下に少しの間だけ出す。 */
function tell(text: string): void {
  let status = document.getElementById("copied");
  if (!status) {
    status = element("div");
    status.id = "copied";
    status.setAttribute("role", "status");
    document.body.append(status);
  }
  status.textContent = text;
  clearTimeout(timer);
  timer = setTimeout(() => {
    status.textContent = "";
  }, SHOWN_MS);
}

export async function copyAndTell(text: string): Promise<void> {
  tell((await copyText(text)) ? messages.copied : messages.copyFailed);
}

function choice({ label, text }: CopyItem): HTMLElement {
  const created = element(
    "div",
    { title: text },
    element("span", {}, label),
    element("span", { className: "menu-value" }, text),
  );
  created.setAttribute("role", "menuitem");
  created.tabIndex = -1;
  // キーで選んだ項目と、マウスを載せた項目を 1 つにそろえる
  created.addEventListener("pointermove", () =>
    created.focus({ preventScroll: true }),
  );
  created.addEventListener("click", () => {
    close?.();
    void copyAndTell(text);
  });
  return created;
}

/** コピーのメニューを出す。閉じたら、前にいたところへフォーカスを戻す。 */
export function showCopyMenu(
  groups: CopyGroups,
  { x, y }: { x: number; y: number },
): void {
  close?.();
  const filled = groups.filter((group) => group.length > 0);
  if (filled.length === 0) return;
  const before = document.activeElement;
  const menu = element("div");
  menu.id = "menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", messages.copyMenu);
  for (const group of filled) {
    if (menu.childElementCount > 0) {
      const line = element("div");
      line.setAttribute("role", "separator");
      menu.append(line);
    }
    menu.append(...group.map(choice));
  }
  document.body.append(menu);
  const { offsetWidth, offsetHeight } = menu;
  const clamp = (at: number, size: number, room: number) =>
    Math.max(EDGE, Math.min(at, room - size - EDGE));
  menu.style.left = `${clamp(x, offsetWidth, window.innerWidth)}px`;
  menu.style.top = `${clamp(y, offsetHeight, window.innerHeight)}px`;

  const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const move = (to: number) =>
    items[(to + items.length) % items.length]?.focus();
  const outside = ({ target }: Event) => {
    if (!menu.contains(target as Node)) remove();
  };
  const remove = () => {
    close = null;
    menu.remove();
    for (const type of ["pointerdown", "wheel"])
      document.removeEventListener(type, outside, true);
    window.removeEventListener("blur", remove);
    window.removeEventListener("resize", remove);
  };
  close = () => {
    remove();
    if (before instanceof HTMLElement) before.focus({ preventScroll: true });
  };
  for (const type of ["pointerdown", "wheel"])
    document.addEventListener(type, outside, true);
  window.addEventListener("blur", remove);
  window.addEventListener("resize", remove);
  // 押したときに、diff で選んだ文字を外さない
  menu.addEventListener("mousedown", (event) => event.preventDefault());
  menu.addEventListener("contextmenu", (event) => event.preventDefault());
  menu.addEventListener("keydown", (event) => {
    const at = items.indexOf(document.activeElement as HTMLElement);
    const moves: Record<string, () => void> = {
      ArrowDown: () => move(at + 1),
      ArrowUp: () => move(at < 0 ? -1 : at - 1),
      Home: () => move(0),
      End: () => move(-1),
      Enter: () => items[at]?.click(),
      " ": () => items[at]?.click(),
      Escape: () => close?.(),
      Tab: () => close?.(),
    };
    const run = moves[event.key];
    if (!run) return;
    event.preventDefault();
    run();
  });
  move(0);
}
