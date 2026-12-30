import type P5 from "p5";
import type { GraphRow } from "../../layout.js";
import { type Camera, LANE } from "./camera.js";

declare global {
  interface Window {
    /** 別のファイルとして読み込んだ p5.js。 */
    p5: typeof P5;
  }
}

/** 線の色の数。style.css の --lane-0 からの変数の数と合わせる。 */
const LANE_COLORS = 8;
const NODE = 4.5;

/** 光らせているコミット。 */
export interface Spotlight {
  row: number;
  style: "pulse" | "trace" | "zoom";
  /** 動きの進み具合。0 から 1。 */
  progress: number;
}

export interface Scene {
  rows: readonly GraphRow[];
  selected: number;
  /** 範囲の始まり。なければ -1。 */
  from: number;
  /** 選んだ印の大きさ。0 から 1。 */
  mark: number;
  head: number;
  /** コミット前の変更の行。なければ -1。 */
  changes: number;
  /** 複数の親を持つ行か。 */
  isMerge: (row: number) => boolean;
  spotlight: Spotlight | null;
}

/** グラフの線と点を、見えている範囲だけ描く。 */
export class Canvas {
  #sketch: P5 | null = null;
  #lanes: P5.Color[] = [];
  #background: P5.Color | undefined;
  #brand: P5.Color | undefined;
  #waiting = false;

  constructor(
    private readonly parent: HTMLElement,
    private readonly camera: Camera,
    private readonly scene: Scene,
  ) {
    new window.p5((sketch: P5) => {
      sketch.setup = () => {
        sketch.createCanvas(1, 1);
        sketch.noLoop();
        this.#sketch = sketch;
        this.readColors();
      };
      sketch.draw = () => {
        this.#draw(sketch);
      };
    }, parent);
  }

  /** テーマの色を読み直す。 */
  readColors(): void {
    const sketch = this.#sketch;
    if (!sketch) return;
    const style = getComputedStyle(this.parent);
    const read = (name: string) =>
      sketch.color(style.getPropertyValue(name).trim() || "#888888");
    this.#lanes = Array.from({ length: LANE_COLORS }, (_, index) =>
      read(`--lane-${index}`),
    );
    this.#background = read("--tako-color-background");
    this.#brand = read("--tako-color-brand");
    this.redraw();
  }

  /** 次の描画の機会に、1 度だけ描く。 */
  redraw(): void {
    if (this.#waiting) return;
    this.#waiting = true;
    requestAnimationFrame(() => {
      this.#waiting = false;
      const sketch = this.#sketch;
      if (!sketch) return;
      const { gutter, height } = this.camera;
      if (gutter < 1 || height < 1) return;
      if (sketch.width !== gutter || sketch.height !== height)
        sketch.resizeCanvas(gutter, height, true);
      void sketch.redraw();
    });
  }

  #x(column: number): number {
    return ((column + 1) * LANE - this.camera.x) * this.camera.scale;
  }

  #y(row: number): number {
    return this.camera.top(row + 0.5);
  }

  #lane(color: number): P5.Color {
    return this.#lanes[color % LANE_COLORS] as P5.Color;
  }

  #strand(p: P5, row: number, from: number, to: number): void {
    const [x1, y1, x2, y2] = [
      this.#x(from),
      this.#y(row),
      this.#x(to),
      this.#y(row + 1),
    ];
    if (from === to) p.line(x1, y1, x2, y2);
    else {
      const middle = (y1 + y2) / 2;
      p.bezier(x1, y1, x1, middle, x2, middle, x2, y2);
    }
  }

  #draw(p: P5): void {
    p.clear();
    const { rows } = this.scene;
    if (rows.length === 0 || !this.#background) return;
    const { first, last } = this.camera.visible();
    const { scale } = this.camera;
    p.noFill();
    p.strokeWeight(Math.max(1, 2 * scale));
    for (let row = Math.max(0, first - 1); row <= last; row += 1)
      for (const { from, to, color } of rows[row]?.strands ?? []) {
        p.stroke(this.#lane(color));
        this.#strand(p, row, from, to);
      }
    this.#drawTrace(p);
    for (let row = first; row <= last; row += 1) this.#node(p, row);
    this.#drawRings(p);
  }

  #node(p: P5, row: number): void {
    const { rows, head, changes, isMerge } = this.scene;
    const item = rows[row];
    if (!item) return;
    const size = Math.max(3, NODE * 2 * this.camera.scale);
    const [x, y] = [this.#x(item.column), this.#y(row)];
    const color = this.#lane(item.color);
    p.stroke(color);
    p.strokeWeight(Math.max(1, 2 * this.camera.scale));
    // 塗らない点は、マージとコミット前の変更
    if (row === changes || isMerge(row)) p.fill(this.#background as P5.Color);
    else p.fill(color);
    p.circle(x, y, size);
    if (row === head) {
      p.noFill();
      p.circle(x, y, size + 6 * this.camera.scale);
    }
  }

  #drawRings(p: P5): void {
    const { rows, selected, from, mark, spotlight } = this.scene;
    const ring = (row: number, size: number, alpha = 1) => {
      const item = rows[row];
      if (!item) return;
      const drawingContext = p.drawingContext as CanvasRenderingContext2D;
      drawingContext.globalAlpha = alpha;
      p.circle(this.#x(item.column), this.#y(row), size * this.camera.scale);
      drawingContext.globalAlpha = 1;
    };
    p.noFill();
    p.stroke(this.#brand as P5.Color);
    p.strokeWeight(2);
    ring(selected, 24 - 6 * mark, mark);
    if (from !== selected) ring(from, 24 - 6 * mark, mark);
    if (!spotlight || spotlight.style === "trace") return;
    const { row, style, progress } = spotlight;
    if (style === "zoom") ring(row, 60 - 42 * progress, progress);
    else {
      const wave = (progress * 3) % 1;
      ring(row, 18 + 26 * wave, 1 - wave);
    }
  }

  /** 光らせるコミットから、最初の親へ向かう線をなぞる。 */
  #drawTrace(p: P5): void {
    const { rows, spotlight } = this.scene;
    if (spotlight?.style !== "trace") return;
    const start = rows[spotlight.row];
    const parent = start?.strands.find(({ from }) => from === start.column);
    if (!start || !parent) return;
    const path: { row: number; from: number; to: number }[] = [];
    let { column } = start;
    for (let row = spotlight.row; row < rows.length; row += 1) {
      if (row > spotlight.row && rows[row]?.id === parent.parent) break;
      const strand = rows[row]?.strands.find(
        (item) => item.from === column && item.parent === parent.parent,
      );
      if (!strand) break;
      path.push({ row, from: strand.from, to: strand.to });
      column = strand.to;
    }
    p.noFill();
    p.stroke(this.#brand as P5.Color);
    p.strokeWeight(Math.max(3, 4 * this.camera.scale));
    const { first, last } = this.camera.visible();
    for (const { row, from, to } of path.slice(
      0,
      Math.ceil(path.length * spotlight.progress),
    ))
      if (row >= first - 1 && row <= last) this.#strand(p, row, from, to);
  }
}
