import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import path from "node:path";
import { listChanges } from "./git/changes.js";
import { listRefs, readHead } from "./git/refs.js";
import type { Repository } from "./git/repository.js";

const INTERVAL_MS = 1500;
/** 重いリポジトリで調べ続けないよう、かかった時間のこの倍だけ休む。 */
const REST_RATIO = 10;
/** 日時まで見る、変わったファイルの数。 */
const MAX_FILES = 200;

/** コミット、ブランチ、作業中のファイルのどれかが変わると変わる値。 */
export async function fingerprint({
  path: directory,
  bare,
}: Repository): Promise<string> {
  const [head, refs, changes] = await Promise.all([
    readHead(directory),
    listRefs(directory),
    bare ? [] : listChanges(directory),
  ]);
  const times = await Promise.all(
    changes.slice(0, MAX_FILES).map(({ path: file }) =>
      lstat(path.join(directory, file)).then(
        ({ mtimeMs, size }) => `${mtimeMs}:${size}`,
        () => null,
      ),
    ),
  );
  return createHash("sha256")
    .update(JSON.stringify([head, refs, changes, times]))
    .digest("hex");
}

interface Watched {
  listeners: Set<() => void>;
  stop: () => void;
}

/** 画面が見ている間だけ、リポジトリの変化を調べる。 */
export class Watcher {
  readonly #watched = new Map<string, Watched>();

  constructor(private readonly interval = INTERVAL_MS) {}

  /** @returns 見るのをやめる処理 */
  watch(repository: Repository, listener: () => void): () => void {
    const { path: key } = repository;
    const watched = this.#watched.get(key) ?? this.#start(repository);
    this.#watched.set(key, watched);
    watched.listeners.add(listener);
    return () => {
      watched.listeners.delete(listener);
      if (watched.listeners.size > 0) return;
      watched.stop();
      if (this.#watched.get(key) === watched) this.#watched.delete(key);
    };
  }

  #start(repository: Repository): Watched {
    const listeners = new Set<() => void>();
    let last: string | null = null;
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;
    const check = async () => {
      const started = Date.now();
      // 途中のリポジトリを読んで失敗することがある。次の回で読み直す
      const value = await fingerprint(repository).catch(() => last);
      if (stopped) return;
      if (last !== null && value !== last)
        for (const listener of listeners) listener();
      last = value;
      timer = setTimeout(
        check,
        Math.max(this.interval, (Date.now() - started) * REST_RATIO),
      );
      timer.unref();
    };
    void check();
    return {
      listeners,
      stop: () => {
        stopped = true;
        clearTimeout(timer);
      },
    };
  }
}
