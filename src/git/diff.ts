import { lstat, open, readlink } from "node:fs/promises";
import path from "node:path";
import type {
  ChangedFile,
  CommitDetail,
  Comparison,
  FileDiff,
  FileList,
  FileStatus,
} from "../messages.js";
import { listChanges } from "./changes.js";
import { resolveCommit } from "./repository.js";
import { GitError, gitText, runGit, withoutFilters } from "./run.js";

export const MAX_FILES = 2000;
export const MAX_PATCH_BYTES = 512 * 1024;

/** 利用者の設定で形が変わらず、外のコマンドも動かさない diff。 */
const DIFF = [
  "diff",
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--no-relative",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--ignore-submodules=dirty",
  "--submodule=short",
  "--find-renames",
];

const STATUSES: Record<string, FileStatus> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "type-changed",
  U: "unmerged",
};

/** 中身のないツリー。親のないコミットを、これと比べる。 */
async function emptyTree(directory: string): Promise<string> {
  return (
    await gitText(directory, ["hash-object", "-t", "tree", "--stdin"])
  ).trim();
}

function parseFiles(output: string): ChangedFile[] {
  const fields = output.split("\0");
  const files = new Map<string, ChangedFile>();
  for (let at = 0; at < fields.length; at += 1) {
    const field = fields[at] ?? "";
    if (field.startsWith(":")) {
      const letter = field.split(" ")[4]?.[0] ?? "";
      const moved = letter === "R" || letter === "C";
      const from = moved ? (fields[++at] ?? null) : null;
      const name = fields[++at] ?? "";
      files.set(name, {
        path: name,
        from,
        status: STATUSES[letter] ?? "modified",
        added: null,
        removed: null,
      });
      continue;
    }
    const counts = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(field);
    if (!counts) continue;
    // 名前が変わったファイルでは、前と後の名前が後ろに続く
    let name = counts[3] ?? "";
    if (name === "") {
      at += 2;
      name = fields[at] ?? "";
    }
    const file = files.get(name);
    if (!file || counts[1] === "-") continue;
    file.added = Number(counts[1]);
    file.removed = Number(counts[2]);
  }
  return [...files.values()];
}

function limitFiles(files: ChangedFile[]): FileList {
  return { files: files.slice(0, MAX_FILES), total: files.length };
}

async function changedFiles(
  directory: string,
  revisions: string[],
  config: [string, string][] = [],
): Promise<ChangedFile[]> {
  return parseFiles(
    await gitText(
      directory,
      [...DIFF, "-z", "--raw", "--numstat", ...revisions, "--"],
      { config },
    ),
  );
}

async function isBoundary(directory: string, id: string): Promise<boolean> {
  const raw = await gitText(directory, ["cat-file", "commit", id]);
  return /^parent /m.test(raw.split("\n\n")[0] ?? "");
}

export async function readCommit(
  directory: string,
  revision: string,
): Promise<CommitDetail> {
  const id = await resolveCommit(directory, revision);
  const output = await gitText(directory, [
    "log",
    "-1",
    "-z",
    "--no-color",
    "--no-notes",
    "--no-patch",
    "--encoding=UTF-8",
    "--format=tformat:%P%x00%an%x00%ae%x00%at%x00%cn%x00%ct%x00%s%x00%B",
    id,
  ]);
  const [
    parentIds = "",
    author = "",
    email = "",
    time,
    committer = "",
    committedAt,
    subject = "",
    message = "",
  ] = output.split("\0");
  const parents = [...new Set(parentIds.split(" ").filter(Boolean))];
  const boundary = parents.length === 0 && (await isBoundary(directory, id));
  const files = boundary
    ? []
    : await changedFiles(directory, [
        parents[0] ?? (await emptyTree(directory)),
        id,
      ]);
  return {
    id,
    parents,
    author,
    email,
    time: Number(time),
    committer,
    committedAt: Number(committedAt),
    subject,
    message: message.trimEnd(),
    boundary,
    ...limitFiles(files),
  };
}

export async function compareCommits(
  directory: string,
  fromRevision: string,
  toRevision: string,
): Promise<Comparison> {
  const [from, to] = await Promise.all([
    resolveCommit(directory, fromRevision),
    resolveCommit(directory, toRevision),
  ]);
  const [files, commits] = await Promise.all([
    changedFiles(directory, [from, to]),
    gitText(directory, ["rev-list", "--count", `${from}..${to}`]),
  ]);
  return { from, to, commits: Number(commits), ...limitFiles(files) };
}

async function headOrEmpty(directory: string): Promise<string> {
  return resolveCommit(directory, "HEAD").catch((error) => {
    if (error instanceof GitError && error.code === "not-found")
      return emptyTree(directory);
    throw error;
  });
}

/** コミット前の変更。ステージしたものと、していないものを合わせて HEAD と比べる。 */
export async function readChanges(directory: string): Promise<FileList> {
  const [changes, config, head] = await Promise.all([
    listChanges(directory),
    withoutFilters(directory),
    headOrEmpty(directory),
  ]);
  const tracked = await changedFiles(directory, [head], config);
  const untracked = changes
    .filter(({ code }) => code === "??")
    .map(
      ({ path: file }): ChangedFile => ({
        path: file,
        from: null,
        status: "untracked",
        added: null,
        removed: null,
      }),
    );
  return limitFiles([...tracked, ...untracked]);
}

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
    const base =
      from === undefined
        ? await resolveCommit(directory, `${id}^1`).catch(() =>
            emptyTree(directory),
          )
        : await resolveCommit(directory, from);
    revisions = [base, id];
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
