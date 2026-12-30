import type { CommitDetail, Comparison } from "../messages.js";
import { changedFiles, emptyTree, limitFiles } from "./files.js";
import { resolveCommit } from "./repository.js";
import { gitText } from "./run.js";

/** 浅い clone の端か。親はあるが、読めない。 */
export async function isBoundary(
  directory: string,
  id: string,
): Promise<boolean> {
  const raw = await gitText(directory, ["cat-file", "commit", id]);
  return /^parent /m.test(raw.split("\n\n")[0] ?? "");
}

/** メッセージだけを読む。変えたファイルは調べない。 */
export async function readMessage(
  directory: string,
  revision: string,
): Promise<string> {
  const id = await resolveCommit(directory, revision);
  const message = await gitText(directory, [
    "log",
    "-1",
    "--no-color",
    "--no-notes",
    "--no-patch",
    "--encoding=UTF-8",
    "--format=tformat:%B",
    id,
  ]);
  return message.trimEnd();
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
    ? { files: [], missing: false }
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
