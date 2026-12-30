import type { App } from "./app.js";
import { pick } from "./travel.js";

/** 一覧をキーボードで辿る。 */
export function listenKeys(list: HTMLElement, app: App): void {
  list.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const { rows } = app.model;
    const { commits } = rows;
    if (commits.length === 0) return;
    const { camera, selection } = app.graph;
    const row = selection ? rows.indexOf(selection.id) : -1;
    const page = Math.max(1, Math.floor(camera.height / camera.rowHeight) - 1);
    const toRow = (wanted: number) =>
      Math.max(0, Math.min(wanted, commits.length - 1));
    const related = (id: string | undefined) => {
      const at = id ? rows.indexOf(id) : -1;
      return at < 0 ? row : at;
    };
    const zoom = (factor: number) =>
      camera.zoomAt(factor, 0, Math.max(0, camera.top(Math.max(0, row))));
    const moves: Record<string, () => number | undefined> = {
      ArrowDown: () => toRow(row + 1),
      ArrowUp: () => toRow(row - 1),
      PageDown: () => toRow(row + page),
      PageUp: () => toRow(row - page),
      Home: () => 0,
      End: () => commits.length - 1,
      ArrowRight: () => related(commits[row]?.parents[0]),
      ArrowLeft: () =>
        related(
          commits
            .slice(0, Math.max(0, row))
            .findLast(({ parents }) => parents.includes(selection?.id ?? ""))
            ?.id,
        ),
      "+": () => void zoom(1.25),
      "=": () => void zoom(1.25),
      "-": () => void zoom(0.8),
      Escape: () => void app.select(null),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const next = move();
    const id = next === undefined ? undefined : commits[next]?.id;
    if (id) void pick(app, id, event.shiftKey, true);
  });
}
