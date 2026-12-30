import { ENGLISH } from "./english.js";
import { JAPANESE } from "./japanese.js";

export const isJapanese = /^ja\b/i.test(navigator.language);

/** ブラウザーの言語に合わせた文言。 */
export const messages = isJapanese ? JAPANESE : ENGLISH;

const DATE = new Intl.DateTimeFormat(navigator.language, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** @param time UNIX 時間の秒 */
export function dateText(time: number): string {
  const date = new Date(time * 1000);
  return Number.isNaN(date.getTime()) ? "" : DATE.format(date);
}
