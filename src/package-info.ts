import { readFile } from "node:fs/promises";

const { version }: { version: string } = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
);

export const VERSION = version;

/** 画面で使うファイル。 */
export interface WebFiles {
  pane: string;
  /** p5.js は、差し替えられるよう、画面にまとめずに配布物のまま返す。 */
  p5: Buffer;
}

export async function readWebFiles(): Promise<WebFiles> {
  const [pane, p5] = await Promise.all([
    readFile(new URL("../dist/web/pane/index.html", import.meta.url), "utf8"),
    readFile(new URL("../lib/p5.min.js", import.meta.resolve("p5"))),
  ]);
  return { pane, p5 };
}
