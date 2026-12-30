import { type Camera, ROW } from "./camera.js";

/** 押したまま動かしたとみなす距離。 */
const DRAG_PX = 4;

export interface GestureHandlers {
  /** 行を押した。 */
  onPick: (id: string, extend: boolean) => void;
}

const distance = ([a, b]: PointerEvent[]) =>
  a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;

/** ホイール、ドラッグ、2 本の指で、カメラを動かす。 */
export function listenGestures(
  viewport: HTMLElement,
  camera: Camera,
  { onPick }: GestureHandlers,
): void {
  viewport.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? ROW : 1;
      const [dx, dy] = [event.deltaX * unit, event.deltaY * unit];
      const { left, top } = viewport.getBoundingClientRect();
      // トラックパッドのつまむ動きは、ctrl を押したホイールとして届く
      if (event.ctrlKey || event.metaKey)
        camera.zoomAt(
          Math.exp(-Math.max(-50, Math.min(dy, 50)) * 0.01),
          event.clientX - left,
          event.clientY - top,
        );
      else if (event.shiftKey && dx === 0) camera.moveBy(dy, 0);
      else camera.moveBy(dx, dy);
    },
    { passive: false },
  );

  const pointers = new Map<number, PointerEvent>();
  let dragged = false;
  let start: PointerEvent | null = null;
  viewport.addEventListener("pointerdown", (event) => {
    if (pointers.size === 0) {
      dragged = false;
      start = event;
    }
    // macOS では、ctrl を押したクリックでメニューが開く
    if (event.button !== 0 || event.ctrlKey) return;
    pointers.set(event.pointerId, event);
  });
  viewport.addEventListener("pointermove", (event) => {
    const last = pointers.get(event.pointerId);
    if (!last || !start) return;
    // メニューなどが開くと、離したことが届かない
    if (event.buttons === 0) {
      pointers.delete(event.pointerId);
      return;
    }
    const moved = Math.hypot(
      event.clientX - start.clientX,
      event.clientY - start.clientY,
    );
    if (!dragged && moved < DRAG_PX && pointers.size === 1) return;
    if (!dragged) {
      dragged = true;
      viewport.setPointerCapture(event.pointerId);
    }
    const before = distance([...pointers.values()]);
    pointers.set(event.pointerId, event);
    const after = distance([...pointers.values()]);
    if (before > 0 && after > 0) {
      const { left, top } = viewport.getBoundingClientRect();
      const points = [...pointers.values()];
      const middle = (read: (item: PointerEvent) => number) =>
        points.reduce((sum, item) => sum + read(item), 0) / points.length;
      camera.zoomAt(
        after / before,
        middle(({ clientX }) => clientX) - left,
        middle(({ clientY }) => clientY) - top,
      );
    }
    camera.moveBy(
      (last.clientX - event.clientX) / pointers.size,
      (last.clientY - event.clientY) / pointers.size,
    );
  });
  const release = ({ pointerId }: PointerEvent) => pointers.delete(pointerId);
  // 行の外で離したときも、押したままにしない
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  viewport.addEventListener("click", (event) => {
    if (dragged) return;
    const row = (event.target as Element).closest<HTMLElement>("[data-id]");
    if (row?.dataset.id) onPick(row.dataset.id, event.shiftKey);
  });
}
