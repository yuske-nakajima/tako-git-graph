type Child = Node | string | null | false;

/** 要素を作る。文字は、HTML として解釈しない。 */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: { className?: string; title?: string; hidden?: boolean } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  Object.assign(created, options);
  created.append(
    ...children.filter((child): child is Node | string => Boolean(child)),
  );
  return created;
}

/** 日本語などの変換中か。Safari は、変換を終えたあとに確定のキーを届ける。 */
export const isComposing = (event: KeyboardEvent) =>
  event.isComposing || event.keyCode === 229;

export function button(
  label: string,
  onClick: () => void,
  options: { className?: string; name?: string } = {},
): HTMLButtonElement {
  const created = element(
    "button",
    options.className ? { className: options.className } : {},
    label,
  );
  created.type = "button";
  if (options.name) {
    created.title = options.name;
    created.setAttribute("aria-label", options.name);
  }
  created.addEventListener("click", onClick);
  return created;
}

/** 画面の HTML に必ずある要素。 */
export function need<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} がありません`);
  return found as T;
}

/** 文字をクリップボードに写す。写せなければ false。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 埋め込まれた画面では、clipboard の許可がないことがある
  }
  const { activeElement } = document;
  const selection = window.getSelection();
  const chosen =
    selection && !selection.isCollapsed ? selection.getRangeAt(0) : null;
  const input = element("textarea", { className: "copying" });
  input.value = text;
  document.body.append(input);
  input.focus({ preventScroll: true });
  input.select();
  const done = document.execCommand("copy");
  input.remove();
  if (activeElement instanceof HTMLElement)
    activeElement.focus({ preventScroll: true });
  if (chosen) {
    selection?.removeAllRanges();
    selection?.addRange(chosen);
  }
  return done;
}

export const shortId = (id: string) => id.slice(0, 8);
