import { gitText, withoutFilters } from "./run.js";

export interface Change {
  /** `git status` の 2 文字の状態。 */
  code: string;
  path: string;
  from: string | null;
}

/** コミット前の変更。index は書き直さない。 */
export async function listChanges(directory: string): Promise<Change[]> {
  const output = await gitText(
    directory,
    [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--renames",
      // サブモジュールの中で git を動かすと、その設定のコマンドを止められない
      "--ignore-submodules=dirty",
    ],
    { config: await withoutFilters(directory) },
  );
  const fields = output.split("\0");
  const changes: Change[] = [];
  for (let at = 0; at < fields.length; at += 1) {
    const field = fields[at] ?? "";
    if (field.length < 4) continue;
    const code = field.slice(0, 2);
    const renamed = /[RC]/.test(code);
    if (renamed) at += 1;
    changes.push({
      code,
      path: field.slice(3),
      from: renamed ? (fields[at] ?? null) : null,
    });
  }
  return changes;
}

export async function countChanges(directory: string): Promise<number> {
  const changes = await listChanges(directory);
  return new Set(changes.map(({ path }) => path)).size;
}
