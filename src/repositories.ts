import { stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { findRoot, isWorktree, openedPlace, readBranch } from "./git/places.js";
import {
  listChildren,
  listWorktrees,
  type Repository,
} from "./git/repository.js";
import type {
  ChoiceGroup,
  RepositoryChoice,
  RepositoryInfo,
  RepositoryList,
} from "./messages.js";
import type { Places } from "./places.js";

const isDirectory = (place: string) =>
  stat(place).then(
    (found) => found.isDirectory(),
    () => false,
  );

/** 直下にあるリポジトリを、開いたときの場所で挙げる。 */
const childrenOf = async (directory: string) =>
  Promise.all(
    (await listChildren(directory)).map(async (item) => ({
      ...item,
      path: await openedPlace(item.path),
    })),
  );

/** 先に見つけたものを残して、場所ごとに 1 つにまとめる。 */
class Found<T extends RepositoryInfo> {
  readonly #items = new Map<string, T>();

  add(items: T[]): void {
    for (const item of items)
      if (!this.#items.has(item.path)) this.#items.set(item.path, item);
  }

  has(place: string): boolean {
    return this.#items.has(place);
  }

  get list(): T[] {
    return [...this.#items.values()];
  }
}

export class Repositories {
  constructor(
    private readonly places: Places,
    private readonly open: (directory: string) => Promise<Repository>,
  ) {}

  /** セッションの場所と、そこにあるリポジトリ。 */
  async #ofSession(session: string | null, place: string | null) {
    const known = session ? await this.places.session(session) : null;
    // 相対パスと消えた worktree では、覚えている場所を使う
    const given = place && path.isAbsolute(place) && (await isDirectory(place));
    const directory = given ? place : known;
    const current = directory
      ? await this.open(directory).catch(() => null)
      : null;
    const found = new Found();
    if (current) found.add(await listWorktrees(current.path).catch(() => []));
    if (directory) found.add(await childrenOf(directory));
    return { current: current?.path ?? null, directory, found };
  }

  async #addRecent(found: Found<RepositoryInfo>): Promise<void> {
    for (const place of await this.places.recent()) {
      if (found.has(place)) continue;
      // 消したリポジトリは、一覧に出さない
      const items = await listWorktrees(place).catch(() => []);
      found.add(items.filter((item) => item.path === place));
    }
  }

  /** セッションの場所にあるものと、前に開いたもの。 */
  async list(
    session: string | null,
    place: string | null,
  ): Promise<RepositoryList> {
    const { current, directory, found } = await this.#ofSession(session, place);
    await this.#addRecent(found);
    return { current, directory, repositories: found.list };
  }

  /** これまでのセッションの場所にあるもの。 */
  async #ofPastSessions(): Promise<RepositoryInfo[]> {
    const directories = new Set(await this.places.sessionDirectories());
    const roots = await Promise.all([...directories].map(findRoot));
    return Promise.all(
      [...new Set(roots)]
        .filter((root) => root !== null)
        .map(async (root) => ({
          path: await openedPlace(root),
          name: path.basename(root),
          worktree: await isWorktree(root),
        })),
    );
  }

  /** 同じ階層にあるもの。worktree は離れた場所にも作れるので、本体の階層を見る。 */
  async #near(base: string): Promise<RepositoryInfo[]> {
    const [main] = await listWorktrees(base).catch(() => []);
    if (!main) return [];
    // bare の本体は、proj/.git や proj/.bare のように、proj の中に置かれることがある
    const outer = path.dirname(main.path);
    const isInside = (await openedPlace(outer)) === main.path;
    const parent = isInside ? path.dirname(outer) : outer;
    // ホームの直下を見ると、macOS が書類などへのアクセスの許可を求める
    if (parent === os.homedir() || parent === path.dirname(parent)) return [];
    const items = await childrenOf(parent);
    return items.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * 選び直すときに並べる候補。
   * @param shown 画面に出しているリポジトリ
   */
  async choices(
    session: string | null,
    place: string | null,
    shown: string | null,
  ): Promise<RepositoryChoice[]> {
    const { current, found: mine } = await this.#ofSession(session, place);
    const recent = new Found();
    await this.#addRecent(recent);
    recent.add(await this.#ofPastSessions());
    const bases = [...new Set([current, shown])].filter(
      (base) => base !== null,
    );
    const near = (
      await Promise.all(bases.map((base) => this.#near(base)))
    ).flat();
    const all = new Found<RepositoryInfo & { group: ChoiceGroup }>();
    const add = (group: ChoiceGroup, items: RepositoryInfo[]) =>
      all.add(items.map((item) => ({ ...item, group })));
    add("session", mine.list);
    add("recent", recent.list);
    add("nearby", near);
    return Promise.all(
      all.list.map(async (item) => ({
        ...item,
        branch: await readBranch(item.path),
      })),
    );
  }
}
