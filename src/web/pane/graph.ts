import { motion, showTakoHighlight } from "@yuske-nakajima/tako-plugin-kit";
import { animate, cubicBezier } from "animejs";
import { CHANGES_ID } from "../../messages.js";
import { Camera, ROW } from "./camera.js";
import { Canvas, type Scene, type Spotlight } from "./canvas.js";
import { need } from "./dom.js";
import { listenGestures } from "./gestures.js";
import type { Model } from "./model.js";
import { RowList } from "./rows.js";

/** 端に近づいたら続きを読む行数。 */
const AHEAD = 300;
const SPOTLIGHT_MS = 2400;

export interface Selection {
  id: string;
  /** 範囲の始まり。1 つだけ選んでいれば null。 */
  from: string | null;
}

export interface GraphHandlers {
  onPick: (id: string, extend: boolean) => void;
  onError: (error: unknown) => void;
  onLoad: () => void;
}

/** グラフと一覧を、1 つのカメラで描く。 */
export class Graph {
  readonly camera = new Camera(() => this.render());
  selection: Selection | null = null;
  readonly #viewport = need("viewport");
  readonly #anchor = need("spotlight");
  readonly #canvas: Canvas;
  readonly #list: RowList;
  readonly #scene: Scene;
  #loading = false;
  #spotlight: { from: number; to: number } | null = null;
  #removeBubble: (() => void) | null = null;

  constructor(
    private readonly model: Model,
    private readonly handlers: GraphHandlers,
  ) {
    this.#scene = {
      rows: [],
      selected: -1,
      from: -1,
      mark: 1,
      head: -1,
      changes: -1,
      isMerge: (row) => (this.model.rows.commits[row]?.parents.length ?? 0) > 1,
      spotlight: null,
    };
    this.#canvas = new Canvas(need("gutter"), this.camera, this.#scene);
    this.#list = new RowList(need("list"), this.camera, model);
    listenGestures(this.#viewport, this.camera, handlers);
    new ResizeObserver(() => this.#measure()).observe(this.#viewport);
    this.#measure();
  }

  #measure(): void {
    const { clientWidth, clientHeight } = this.#viewport;
    Object.assign(this.camera, { width: clientWidth, height: clientHeight });
    this.camera.jump(this.camera.x, this.camera.y);
  }

  set reducedMotion(value: boolean) {
    this.camera.reducedMotion = value;
  }

  readColors(): void {
    this.#canvas.readColors();
  }

  /** 中身を入れ替えて描く。anchor の行を、画面の同じ高さに保つ。 */
  update(keep: boolean): void {
    const anchor = keep ? this.#anchorRow() : null;
    this.#spotlightOff();
    this.#list.reset();
    this.#sync();
    const { rows } = this.model;
    const at = anchor?.ids
      .map((id) => rows.indexOf(id))
      .find((row) => row >= 0);
    this.camera.jump(
      keep ? this.camera.x : 0,
      anchor && at !== undefined ? at * ROW - anchor.offset : 0,
    );
  }

  /** 更新する前の行の並び。並びが変わったあとに、場所を合わせるために使う。 */
  #lastIds: string[] = [];

  /** 選んだ行が見えていればその行、なければ一番上に見えている行からの並び。 */
  #anchorRow(): { ids: string[]; offset: number } | null {
    const { y } = this.camera;
    const { first, last } = this.camera.visible();
    const selected = this.selection
      ? this.#lastIds.indexOf(this.selection.id)
      : -1;
    const isShown = selected >= first && selected <= last;
    if (y <= 0 && !isShown) return null;
    const row = isShown ? selected : first;
    return { ids: this.#lastIds.slice(row), offset: row * ROW - y };
  }

  #sync(): void {
    const { rows, info } = this.model;
    this.camera.rows = rows.commits.length;
    this.camera.columns = Math.max(1, rows.graph.columns);
    this.#lastIds = rows.commits.map(({ id }) => id);
    this.#scene.rows = rows.graph.rows;
    this.#scene.changes = rows.indexOf(CHANGES_ID);
    this.#scene.head = info?.head.commit ? rows.indexOf(info.head.commit) : -1;
    this.#syncSelection();
  }

  #syncSelection(): void {
    const { rows } = this.model;
    const { id, from } = this.selection ?? { id: "", from: null };
    this.#scene.selected = rows.indexOf(id);
    this.#scene.from = from === null ? -1 : rows.indexOf(from);
  }

  select(selection: Selection | null): void {
    const changed = selection?.id !== this.selection?.id;
    this.selection = selection;
    this.#syncSelection();
    if (changed && selection && !this.camera.reducedMotion) {
      this.#scene.mark = 0;
      animate(this.#scene, {
        mark: 1,
        duration: motion.duration.medium,
        ease: cubicBezier(...motion.easing.enter),
        onUpdate: () => this.#canvas.redraw(),
      });
    }
    this.render();
  }

  /** 行が見えるところまで移る。 */
  async reveal(
    id: string,
    options: { center?: boolean; scale?: number } = {},
  ): Promise<void> {
    const row = this.model.rows.indexOf(id);
    if (row < 0) return;
    const column = this.model.rows.graph.rows[row]?.column ?? 0;
    await this.camera.flyTo(row, column, options);
  }

  #spotlightOff(): void {
    this.#removeBubble?.();
    this.#removeBubble = null;
    this.#spotlight = null;
    this.#scene.spotlight = null;
  }

  /** 選んでいるコミットを光らせ、説明を添える。 */
  spotlight(style: Spotlight["style"], message: string | null): void {
    this.#spotlightOff();
    const { selected, from } = this.#scene;
    if (selected < 0) return;
    const rows = from < 0 ? [selected] : [selected, from];
    this.#spotlight = { from: Math.min(...rows), to: Math.max(...rows) };
    const { reducedMotion } = this.camera;
    if (!reducedMotion) {
      const spotlight: Spotlight = { row: selected, style, progress: 0 };
      this.#scene.spotlight = spotlight;
      animate(spotlight, {
        progress: 1,
        duration: style === "zoom" ? motion.duration.long : SPOTLIGHT_MS,
        ease: style === "pulse" ? "linear" : "inOut(2)",
        onUpdate: () => this.#canvas.redraw(),
        onComplete: () => {
          if (this.#scene.spotlight !== spotlight || style === "trace") return;
          this.#scene.spotlight = null;
          this.#canvas.redraw();
        },
      });
    }
    this.render();
    this.#removeBubble = showTakoHighlight(this.#anchor, {
      style,
      message,
      reducedMotion,
      duration: 6000,
    });
  }

  render(): void {
    const { camera } = this;
    this.#viewport.style.setProperty("--gutter", `${camera.gutter}px`);
    const { selected, from } = this.#scene;
    const low = from < 0 ? selected : Math.min(selected, from);
    const high = from < 0 ? selected : Math.max(selected, from);
    this.#list.render(
      (row) => row >= low && row <= high && low >= 0,
      this.selection?.id ?? null,
    );
    if (this.#spotlight) {
      const { from: top, to: bottom } = this.#spotlight;
      this.#anchor.style.transform = `translateY(${camera.top(top)}px)`;
      this.#anchor.style.height = `${(bottom - top + 1) * camera.rowHeight}px`;
    }
    this.#canvas.redraw();
    void this.#loadAhead();
  }

  async #loadAhead(): Promise<void> {
    if (
      this.#loading ||
      this.model.done ||
      this.camera.visible().last < this.camera.rows - AHEAD
    )
      return;
    this.#loading = true;
    try {
      await this.model.loadMore();
      this.#sync();
      this.handlers.onLoad();
    } catch (error) {
      this.handlers.onError(error);
      return;
    } finally {
      this.#loading = false;
    }
    this.render();
  }

  /** loadUntil で足した行を、並びに入れる。 */
  extended(): void {
    this.#sync();
    this.render();
  }
}
