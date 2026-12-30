import { lstat, open, readlink } from "node:fs/promises";
import path from "node:path";
import type { ChangedFile, FileDiff } from "../messages.js";
import { isBoundary, readChanges } from "./commit.js";
import { changedFiles, DIFF, emptyTree, headOrEmpty } from "./files.js";
import { resolveCommit } from "./repository.js";
import { runGit, withoutFilters } from "./run.js";

export const MAX_PATCH_BYTES = 512 * 1024;

/** 追跡していないファイルを、すべて足した行の diff にする。リンクの先は読まない。 */
async function untrackedPatch(
  directory: string,
  file: string,
): Promise<FileDiff> {
  const place = path.join(directory, file);
  const info = await lstat(place);
  let content: Buffer;
  if (info.isSymbolicLink()) content = Buffer.from(await readlink(place));
  else if (info.isFile()) {
    const handle = await open(place);
    try {
      const buffer = Buffer.alloc(Math.min(info.size, MAX_PATCH_BYTES));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      content = buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  } else return { patch: "", truncated: false };
  if (content.includes(0)) return { patch: "Binary file\n", truncated: false };
  const lines = content.toString("utf8").split("\n");
  const ended = lines.at(-1) === "";
  if (ended) lines.pop();
  if (lines.length === 0) return { patch: "", truncated: false };
  return {
    patch: `@@ -0,0 +1,${lines.length} @@\n${lines.map((text) => `+${text}\n`).join("")}${ended ? "" : "\\ No newline at end of file\n"}`,
    truncated: info.size > MAX_PATCH_BYTES,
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

export async function readDiff(
  directory: string,
  request: DiffRequest,
): Promise<FileDiff> {
  const { from, to, path: file } = request;
  let revisions: string[];
  let config: [string, string][] = [];
  let known: ChangedFile[] | null = null;
  if (to === undefined) {
    if (file !== undefined) {
      known = (await readChanges(directory)).files;
      if (
        known.some((item) => item.path === file && item.status === "untracked")
      )
        return untrackedPatch(directory, file);
    }
    config = await withoutFilters(directory);
    revisions = [await headOrEmpty(directory)];
  } else {
    const id = await resolveCommit(directory, to);
    const base = await resolveCommit(directory, from ?? `${id}^1`).catch(
      (error) => {
        if (from !== undefined) throw error;
        return null;
      },
    );
    if (base === null && (await isBoundary(directory, id)))
      return { patch: "", truncated: false };
    revisions = [base ?? (await emptyTree(directory)), id];
  }
  let paths: string[] = [];
  if (file !== undefined) {
    known ??= await changedFiles(directory, revisions, config);
    const before = known.find((item) => item.path === file)?.from;
    paths = [...(before ? [before] : []), file];
  }
  const { stdout, stopped } = await runGit(
    directory,
    [
      "--literal-pathspecs",
      ...DIFF,
      "--patch",
      "--unified=3",
      ...revisions,
      "--",
      ...paths,
    ],
    { limit: MAX_PATCH_BYTES, config },
  );
  const text = stdout.toString("utf8");
  return {
    // 途中で切れた最後の行は落とす
    patch: stopped ? text.slice(0, text.lastIndexOf("\n") + 1) : text,
    truncated: stopped,
  };
}
