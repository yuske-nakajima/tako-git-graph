import type { ChangedFile, FileList } from "../messages.js";
import { listChanges } from "./changes.js";
import {
  type ChangedFiles,
  changedFiles,
  headOrEmpty,
  limitFiles,
} from "./files.js";
import { withoutFilters } from "./run.js";

/** 衝突が残っていることを表す、`git status` の状態。 */
const UNMERGED = /U|AA|DD/;

export interface WorkingFiles extends ChangedFiles {
  /** 作業ツリーは HEAD と同じか、もうなくて、ステージだけが違うファイル。 */
  staged: Set<string>;
  /** `git diff` には出るが、中身は変わっていないファイル。 */
  same: string[];
}

/** コミット前の変更。ステージしたものと、していないものを合わせて HEAD と比べる。 */
export async function workingFiles(directory: string): Promise<WorkingFiles> {
  const [changes, config, head] = await Promise.all([
    listChanges(directory),
    withoutFilters(directory),
    headOrEmpty(directory),
  ]);
  const { files: tracked, missing } = await changedFiles(
    directory,
    [head],
    config,
  );
  const listed = new Set(
    changes.flatMap(({ path, from }) => (from ? [path, from] : [path])),
  );
  const unmerged = new Set(
    changes.filter(({ code }) => UNMERGED.test(code)).map(({ path }) => path),
  );
  const files = tracked
    .filter(({ path }) => listed.has(path))
    .map(
      (file): ChangedFile =>
        unmerged.has(file.path) ? { ...file, status: "unmerged" } : file,
    );
  // 追跡をやめて残したファイルは、削除と未追跡の両方に出る
  const known = new Set(files.map(({ path }) => path));
  const rest = changes.filter(({ path }) => !known.has(path));
  const hidden = new Set(
    rest.filter(({ code }) => code !== "??").map(({ path }) => path),
  );
  const staged =
    hidden.size > 0
      ? (await changedFiles(directory, ["--cached", head], config)).files
          .filter(({ path }) => hidden.has(path))
          .map(
            (file): ChangedFile =>
              unmerged.has(file.path) ? { ...file, status: "unmerged" } : file,
          )
      : [];
  const untracked = rest
    .filter(({ code }) => code === "??")
    .map(
      ({ path }): ChangedFile => ({
        path,
        from: null,
        status: "untracked",
        added: null,
        removed: null,
      }),
    );
  return {
    files: [...files, ...staged, ...untracked],
    missing,
    staged: new Set(staged.map(({ path }) => path)),
    same: tracked.map(({ path }) => path).filter((path) => !listed.has(path)),
  };
}

export async function readChanges(directory: string): Promise<FileList> {
  return limitFiles(await workingFiles(directory));
}
