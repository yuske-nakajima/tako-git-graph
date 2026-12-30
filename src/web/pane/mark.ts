import { motion } from "@yuske-nakajima/tako-plugin-kit";
import { animate, cubicBezier } from "animejs";
import type { Scene } from "./scene.js";

/** 選んだ印を、小さいところから広げる。 */
export function growMark(scene: Scene, redraw: () => void): void {
  scene.mark = 0;
  animate(scene, {
    mark: 1,
    duration: motion.duration.medium,
    ease: cubicBezier(...motion.easing.enter),
    onUpdate: redraw,
  });
}
