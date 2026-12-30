import { motion } from "@yuske-nakajima/tako-plugin-kit";
import { animate, cubicBezier } from "animejs";

/** 拡大率 1 での、1 行の高さと 1 列の幅。 */
export const ROW = 28;
export const LANE = 16;
export const MIN_SCALE = 0.3;
export const MAX_SCALE = 2;
/** 画面の幅のうち、グラフに使う割合の上限。 */
const MAX_GUTTER = 0.4;
/** 選んだ行を画面の端に付けないための行数。 */
const MARGIN = 2;

const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(value, Math.max(low, high)));

interface FlyOptions {
  /** 画面の中央に置く。省くと、見える所まで最小限だけ動く。 */
  center?: boolean;
  scale?: number;
}

/** 移っている先。 */
interface Goal extends FlyOptions {
  row: number;
  column: number;
  arrive: () => void;
}

/** グラフと一覧が同じ場所を見るための、共通の位置と拡大率。 */
export class Camera {
  /** 画面の左上に来る、グラフの上の位置。 */
  x = 0;
  y = 0;
  scale = 1;
  rows = 0;
  columns = 1;
  width = 0;
  height = 0;
  reducedMotion = false;
  #flight: { cancel(): unknown } | null = null;
  #goal: Goal | null = null;

  constructor(private readonly onChange: () => void) {}

  /** グラフを描く幅。残りに文字を出す。 */
  get gutter(): number {
    const wanted = (this.columns + 1) * LANE * this.scale;
    return Math.round(Math.min(wanted, this.width * MAX_GUTTER));
  }

  /** 線が占める列の右端。グラフを描く幅は超えない。 */
  indent(columns: number): number {
    const right = ((columns + 1) * LANE - this.x) * this.scale;
    return Math.max(0, Math.min(right, this.gutter));
  }

  get rowHeight(): number {
    return ROW * this.scale;
  }

  top(row: number): number {
    return (row * ROW - this.y) * this.scale;
  }

  visible(): { first: number; last: number } {
    return {
      first: clamp(Math.floor(this.y / ROW), 0, this.rows - 1),
      last: clamp(
        Math.ceil((this.y + this.height / this.scale) / ROW),
        0,
        this.rows - 1,
      ),
    };
  }

  get isMoving(): boolean {
    return this.#goal !== null;
  }

  /** 拡大率 scale のときに見える、グラフの横の範囲。 */
  #span(scale: number): number {
    return Math.min(
      (this.columns + 1) * LANE,
      (this.width * MAX_GUTTER) / scale,
    );
  }

  /** 動かせる範囲に収めた位置。 */
  #inside(x: number, y: number, scale: number) {
    const gutter = this.#span(scale);
    return {
      x: clamp(x, 0, (this.columns + 1) * LANE - gutter),
      y: clamp(y, 0, this.rows * ROW - this.height / scale),
      scale,
    };
  }

  stop(): void {
    this.#flight?.cancel();
    this.#flight = null;
    this.#goal?.arrive();
    this.#goal = null;
  }

  /** 移っている途中なら、新しい大きさに合わせて飛び直す。 */
  resize(width: number, height: number): void {
    Object.assign(this, { width, height });
    this.shift(this.x, this.y);
  }

  /** 並びや大きさの変化に合わせて、位置をずらす。移っている途中なら、続きから移る。 */
  shift(x: number, y: number, moved?: { row: number; column: number }): void {
    if (!this.#goal) {
      this.jump(x, y);
      return;
    }
    this.#flight?.cancel();
    this.#flight = null;
    Object.assign(this.#goal, moved);
    Object.assign(this, this.#inside(x, y, this.scale));
    this.onChange();
    this.#fly(this.#goal);
  }

  /** 動きを付けずに移る。 */
  jump(x: number, y: number, scale = this.scale): void {
    this.stop();
    Object.assign(this, this.#inside(x, y, scale));
    this.onChange();
  }

  /** 画面の上の距離だけ動かす。 */
  moveBy(dx: number, dy: number): void {
    this.jump(this.x + dx / this.scale, this.y + dy / this.scale);
  }

  /** 画面の上の点を動かさずに、拡大率を変える。 */
  zoomAt(factor: number, px: number, py: number): void {
    const scale = clamp(this.scale * factor, MIN_SCALE, MAX_SCALE);
    this.jump(
      this.x + px / this.scale - px / scale,
      this.y + py / this.scale - py / scale,
      scale,
    );
  }

  /** 行が見えるところまで、動きを付けて移る。着くか、途中で操作されたら終わる。 */
  flyTo(row: number, column: number, options: FlyOptions = {}): Promise<void> {
    this.stop();
    return new Promise((resolve) => {
      const goal = { ...options, row, column, arrive: resolve };
      this.#goal = goal;
      this.#fly(goal);
    });
  }

  #target({ row, column, center, scale: wanted }: Goal) {
    const scale = clamp(wanted ?? this.scale, MIN_SCALE, MAX_SCALE);
    const height = this.height / scale;
    const middle = (row + 0.5) * ROW - height / 2;
    const margin = Math.min(MARGIN * ROW, Math.max(0, (height - ROW) / 2));
    const y = center
      ? middle
      : clamp(this.y, (row + 1) * ROW + margin - height, row * ROW - margin);
    const gutter = this.#span(scale);
    const x = clamp(this.x, (column + 2) * LANE - gutter, column * LANE);
    return this.#inside(x, y, scale);
  }

  #fly(goal: Goal): void {
    const target = this.#target(goal);
    const still =
      target.x === this.x && target.y === this.y && target.scale === this.scale;
    if (this.reducedMotion || still) {
      this.jump(target.x, target.y, target.scale);
      return;
    }
    this.#flight = animate(this, {
      ...target,
      duration: motion.duration.long,
      ease: cubicBezier(...motion.easing.standard),
      onUpdate: () => this.onChange(),
      onComplete: () => {
        this.#flight = null;
        this.stop();
      },
    });
  }
}
