/** Claude が指し示す場所。書き方は skills/git-graph/SKILL.md にある。 */
export interface Target {
  /** コミットを指す文字。from と一緒なら、範囲の終わり。 */
  commit?: string;
  /** 範囲の始まり。 */
  from?: string;
  /** ブランチかタグの名前。 */
  branch?: string;
  /** コミット前の変更。 */
  changes?: true;
  /** ファイル。リポジトリの一番上からのパス。 */
  path?: string;
  /** リポジトリの絶対パス。 */
  repository?: string;
}

const NAMES = ["commit", "from", "branch", "path", "repository"] as const;

/** @returns JSON でないか、指す場所が 1 つに決まらなければ null */
export function parseTarget(text: string): Target | null {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const target: Target = {};
  for (const name of NAMES) {
    const item = value[name];
    if (item === undefined) continue;
    if (typeof item !== "string" || item === "") return null;
    target[name] = item;
  }
  // 印の属性は文字なので、"true" も同じ意味に読む
  const { changes = false } = value;
  if (changes === true || changes === "true") target.changes = true;
  else if (changes !== false) return null;
  const places = [target.commit, target.branch, target.changes].filter(Boolean);
  if (places.length > 1 || (places.length === 0 && !target.path)) return null;
  if (target.from && !target.commit) return null;
  return target;
}
