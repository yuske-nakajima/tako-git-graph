import { lstat, open, readlink } from "node:fs/promises";
import path from "node:path";
import type { FileDiff } from "../messages.js";
import { isBoundary } from "./commit.js";
import { changedFiles, DIFF, emptyTree, headOrEmpty } from "./files.js";
import { resolveCommit } from "./repository.js";
import { runGit, withoutFilters } from "./run.js";
import { workingFiles } from "./working.js";

export const MAX_PATCH_BYTES = 512 * 1024;
/** 1 度に引数で渡すパスの数。 */
const MAX_PATHS = 1000;

const EMPTY: FileDiff = { patch: "", truncated: false };

/** 追跡していないファイルを、すべて足した行の diff にする。リンクの先は読まない。 */
async function untrackedPatch(
  directory: string,
  file: string,
  limit: number,
): Promise<FileDiff> {
  const place = path.join(directory, file);
  const info = await lstat(place);
  let content: Buffer;
  if (info.isSymbolicLink()) content = Buffer.from(await readlink(place));
  else if (info.isFile()) {
    const handle = await open(place);
    try {
      const buffer = Buffer.alloc(Math.min(info.size, limit));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      content = buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  } else return EMPTY;
  if (content.includes(0)) return { patch: "Binary file\n", truncated: false };
  const truncated = info.size > limit;
  const lines = content.toString("utf8").split("\n");
  const ended = lines.at(-1) === "";
  // 途中で切れた最後の行は落とす
  if (ended || (truncated && lines.length > 1)) lines.pop();
  if (lines.length === 0) return EMPTY;
  return {
    patch: `@@ -0,0 +1,${lines.length} @@\n${lines.map((text) => `+${text}\n`).join("")}${ended || truncated ? "" : "\\ No newline at end of file\n"}`,
    truncated,
  };
}

export interface DiffRequest {
  /** 比べる元。省くと、to の最初の親。 */
  from?: string;
  /** 省くと、コミット前の変更。 */
  to?: string;
  /** 省くと、すべてのファイル。 */
  path?: string;
}

interface PatchOptions {
  paths?: string[];
  /** 省くファイル。paths とは一緒に使わない。 */
  exclude?: string[];
  config?: [string, string][];
  limit: number;
}

async function patchOf(
  directory: string,
  revisions: string[],
  { paths = [], exclude = [], config = [], limit }: PatchOptions,
): Promise<FileDiff> {
  const { stdout, stopped } = await runGit(
    directory,
    [
      ...(exclude.length > 0 ? [] : ["--literal-pathspecs"]),
      ...DIFF,
      "--patch",
      "--unified=3",
      ...revisions,
      "--",
      ...paths,
      ...exclude
        .slice(0, MAX_PATHS)
        .map((place) => `:(top,exclude,literal)${place}`),
    ],
    { limit, config },
  );
  const text = stdout.toString("utf8");
  return {
    // 途中で切れた最後の行は落とす
    patch: stopped ? text.slice(0, text.lastIndexOf("\n") + 1) : text,
    truncated: stopped,
  };
}

async function readWorkingDiff(
  directory: string,
  file: string | undefined,
  limit: number,
): Promise<FileDiff> {
  const [{ files, staged, same }, config, head] = await Promise.all([
    workingFiles(directory),
    withoutFilters(directory),
    headOrEmpty(directory),
  ]);
  if (file !== undefined) {
    if (same.includes(file)) return EMPTY;
    const item = files.find(({ path: place }) => place === file);
    if (item?.status === "untracked")
      return untrackedPatch(directory, file, limit);
    return patchOf(directory, staged.has(file) ? ["--cached", head] : [head], {
      paths: [...(item?.from ? [item.from] : []), file],
      config,
      limit,
    });
  }
  const main = await patchOf(directory, [head], {
    exclude: same,
    config,
    limit,
  });
  if (main.truncated || staged.size === 0) return main;
  const rest = await patchOf(directory, ["--cached", head], {
    paths: [...staged].slice(0, MAX_PATHS),
    config,
    limit: limit - Buffer.byteLength(main.patch),
  });
  return {
    patch: main.patch + rest.patch,
    truncated: rest.truncated || staged.size > MAX_PATHS,
  };
}

/** @param limit 返す patch のバイト数の上限 */
export async function readDiff(
  directory: string,
  { from, to, path: file }: DiffRequest,
  limit = MAX_PATCH_BYTES,
): Promise<FileDiff> {
  if (to === undefined) return readWorkingDiff(directory, file, limit);
  const id = await resolveCommit(directory, to);
  const base = await resolveCommit(directory, from ?? `${id}^1`).catch(
    (error) => {
      if (from !== undefined) throw error;
      return null;
    },
  );
  if (base === null && (await isBoundary(directory, id))) return EMPTY;
  const revisions = [base ?? (await emptyTree(directory)), id];
  if (file === undefined) return patchOf(directory, revisions, { limit });
  const { files } = await changedFiles(directory, revisions);
  const before = files.find((item) => item.path === file)?.from;
  return patchOf(directory, revisions, {
    paths: [...(before ? [before] : []), file],
    limit,
  });
}
