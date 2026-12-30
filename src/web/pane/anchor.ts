import { type Camera, ROW } from "./camera.js";

/** 並びが変わったあとに、見ていた場所を合わせるための目印。 */
export class Anchor {
  /** 更新する前の行の並び。 */
  ids: string[] = [];

  /** 選んだ行が見えていればその行、なければ一番上に見えている行からの並び。 */
  find(
    camera: Camera,
    selection: string | undefined,
  ): { ids: string[]; offset: number } | null {
    const { y } = camera;
    const { first, last } = camera.visible();
    const selected = selection === undefined ? -1 : this.ids.indexOf(selection);
    const isShown = selected >= first && selected <= last;
    if (y <= 0 && !isShown) return null;
    const row = isShown ? selected : first;
    return { ids: this.ids.slice(row), offset: row * ROW - y };
  }
}
