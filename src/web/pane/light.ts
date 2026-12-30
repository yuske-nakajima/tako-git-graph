import { motion, showTakoHighlight } from "@yuske-nakajima/tako-plugin-kit";
import { animate } from "animejs";
import type { Scene, Spotlight } from "./scene.js";

const SPOTLIGHT_MS = 2400;
const BUBBLE_MS = 6000;

/** 選んでいるコミットを、グラフと行の両方で光らせる。 */
export class Light {
  #removeBubble: (() => void) | null = null;

  constructor(
    private readonly anchor: HTMLElement,
    private readonly scene: Scene,
    private readonly redraw: () => void,
  ) {}

  off(): void {
    this.#removeBubble?.();
    this.#removeBubble = null;
    this.scene.spotlight = null;
  }

  on(
    style: Spotlight["style"],
    message: string | null,
    reducedMotion: boolean,
  ): void {
    this.off();
    const { scene } = this;
    if (!reducedMotion) {
      const spotlight: Spotlight = { row: scene.selected, style, progress: 0 };
      scene.spotlight = spotlight;
      animate(spotlight, {
        progress: 1,
        duration: style === "zoom" ? motion.duration.long : SPOTLIGHT_MS,
        ease: style === "pulse" ? "linear" : "inOut(2)",
        onUpdate: this.redraw,
        onComplete: () => {
          if (scene.spotlight !== spotlight || style === "trace") return;
          scene.spotlight = null;
          this.redraw();
        },
      });
    }
    this.#removeBubble = showTakoHighlight(this.anchor, {
      style,
      message,
      reducedMotion,
      duration: BUBBLE_MS,
    });
  }
}
