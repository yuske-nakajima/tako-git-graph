import type { ChangedFile, FileList, FileStatus } from "../messages.js";
import { resolveCommit } from "./repository.js";
import { GitError, gitText } from "./run.js";

export const MAX_FILES = 2000;

/** 利用者の設定で形が変わらず、外のコマンドも動かさない diff。 */
export const DIFF = [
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
export async function emptyTree(directory: string): Promise<string> {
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

export interface ChangedFiles {
  files: ChangedFile[];
  missing: boolean;
}

export function limitFiles({ files, missing }: ChangedFiles): FileList {
  return { files: files.slice(0, MAX_FILES), total: files.length, missing };
}

const isMissing = (error: unknown) =>
  error instanceof GitError && error.code === "missing";

export async function changedFiles(
  directory: string,
  revisions: string[],
  config: [string, string][] = [],
): Promise<ChangedFiles> {
  const read = async (...options: string[]) =>
    parseFiles(
      await gitText(
        directory,
        [...DIFF, "-z", "--raw", ...options, ...revisions, "--"],
        { config },
      ),
    );
  try {
    return { files: await read("--numstat"), missing: false };
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  // 名前の変更と行数は中身がないと調べられないが、変えたファイルは一覧だけでわかる
  const files = await read("--no-renames").catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });
  return { files, missing: true };
}

export async function headOrEmpty(directory: string): Promise<string> {
  return resolveCommit(directory, "HEAD").catch((error) => {
    if (error instanceof GitError && error.code === "not-found")
      return emptyTree(directory);
    throw error;
  });
}
