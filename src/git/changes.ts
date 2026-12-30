import { dropUntouched } from "./lfs.js";
import { gitText, withoutFilters } from "./run.js";

export interface Change {
  /** `git status` の 2 文字の状態。変わっていない側は空白。 */
  code: string;
  path: string;
  from: string | null;
  /** index にある中身のハッシュ。なければ null。 */
  blob: string | null;
}

/** `git status --porcelain=v2` の 1 件。数字は、状態からパスまでの項目の数。 */
const PATTERNS = [
  /^1 (..) (?:\S+ ){5}(\S+) ([\s\S]*)$/,
  /^2 (..) (?:\S+ ){5}(\S+) \S+ ([\s\S]*)$/,
  /^u (..) (?:\S+ ){8}()([\s\S]*)$/,
];

/** コミット前の変更。index は書き直さない。 */
export async function listChanges(directory: string): Promise<Change[]> {
  const config = await withoutFilters(directory);
  const output = await gitText(
    directory,
    [
      "status",
      "--porcelain=v2",
      "-z",
      "--untracked-files=all",
      "--renames",
      // サブモジュールの中で git を動かすと、その設定のコマンドを止められない
      "--ignore-submodules=dirty",
    ],
    { config },
  );
  const fields = output.split("\0");
  const changes: Change[] = [];
  for (let at = 0; at < fields.length; at += 1) {
    const field = fields[at] ?? "";
    if (field.startsWith("? ")) {
      changes.push({
        code: "??",
        path: field.slice(2),
        from: null,
        blob: null,
      });
      continue;
    }
    const [, code, blob, path] =
      PATTERNS.map((pattern) => pattern.exec(field)).find(Boolean) ?? [];
    if (code === undefined || path === undefined) continue;
    changes.push({
      code: code.replaceAll(".", " "),
      path,
      from: field.startsWith("2 ") ? (fields[++at] ?? null) : null,
      blob: blob || null,
    });
  }
  return config.length > 0 ? dropUntouched(directory, changes) : changes;
}

export async function countChanges(directory: string): Promise<number> {
  const changes = await listChanges(directory);
  return new Set(changes.map(({ path }) => path)).size;
}
