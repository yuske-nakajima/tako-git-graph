import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

/** 数が多い一覧で使うので、git を動かさずにファイルだけで調べる。 */

const kindOf = async (place: string) => {
  const info = await stat(place).catch(() => null);
  return info?.isDirectory() ? "directory" : info?.isFile() ? "file" : null;
};

/** 作業ツリーの git のディレクトリー。worktree では `.git` がその場所を書いたファイルになる。 */
async function gitDirectory(place: string): Promise<string | null> {
  const own = path.join(place, ".git");
  const kind = await kindOf(own);
  if (kind === "directory") return own;
  // bare では、その場所が git のディレクトリーになっている
  if (kind === null) return place;
  const text = await readFile(own, "utf8").catch(() => "");
  const link = /^gitdir: (.+?)\r?\n?$/.exec(text)?.[1];
  return link ? path.resolve(place, link) : null;
}

/** 今のブランチ。ブランチから離れているか、読めなければ null。 */
export async function readBranch(place: string): Promise<string | null> {
  const directory = await gitDirectory(place);
  if (!directory) return null;
  const head = await readFile(path.join(directory, "HEAD"), "utf8").catch(
    () => "",
  );
  const name = /^ref: refs\/heads\/(.+?)\s*$/.exec(head)?.[1] ?? null;
  // reftable のリポジトリは、HEAD のファイルに決まった仮の名前を書く
  return name === ".invalid" ? null : name;
}

/** ディレクトリーを含む作業ツリーの一番上。 */
export async function findRoot(directory: string): Promise<string | null> {
  let place = await realpath(directory).catch(() => null);
  while (place) {
    if (await kindOf(path.join(place, ".git"))) return place;
    const parent = path.dirname(place);
    if (parent === place) return null;
    place = parent;
  }
  return null;
}

/** 本体から分かれた worktree か。サブモジュールの `.git` もファイルなので、指す先で見分ける。 */
export async function isWorktree(place: string): Promise<boolean> {
  const directory = await gitDirectory(place);
  return (
    directory !== null &&
    path.basename(path.dirname(directory)) === "worktrees" &&
    (await kindOf(path.join(directory, "commondir"))) === "file"
  );
}

/**
 * 開いたときの場所。
 * bare の本体を指す .git を置いた場所は、本体の場所として開く。
 */
export async function openedPlace(place: string): Promise<string> {
  if (!(await kindOf(path.join(place, ".git")))) return place;
  const directory = await gitDirectory(place);
  if (!directory) return place;
  const config = await readFile(path.join(directory, "config"), "utf8").catch(
    () => "",
  );
  return /^\s*bare\s*=\s*true\s*$/im.test(config) ? directory : place;
}
