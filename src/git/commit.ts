import type {
  ChangedFile,
  CommitDetail,
  Comparison,
  FileList,
} from "../messages.js";
import { listChanges } from "./changes.js";
import { changedFiles, emptyTree, headOrEmpty, limitFiles } from "./files.js";
import { resolveCommit } from "./repository.js";
import { gitText, withoutFilters } from "./run.js";

/** 浅い clone の端か。親はあるが、読めない。 */
export async function isBoundary(
  directory: string,
  id: string,
): Promise<boolean> {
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

/** コミット前の変更。ステージしたものと、していないものを合わせて HEAD と比べる。 */
export async function readChanges(directory: string): Promise<FileList> {
  const [changes, config, head] = await Promise.all([
    listChanges(directory),
    withoutFilters(directory),
    headOrEmpty(directory),
  ]);
  const tracked = await changedFiles(directory, [head], config);
  // 追跡をやめて残したファイルは、削除と未追跡の両方に出る
  const known = new Set(tracked.map(({ path: file }) => file));
  const untracked = changes
    .filter(({ code, path: file }) => code === "??" && !known.has(file))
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
