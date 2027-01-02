/** tako の URL に書く、画面の場所。 */
export interface Location {
  repository: string | null;
  /** 示すブランチかタグの refKey。すべてなら null。 */
  ref: string | null;
  commit: string | null;
  from: string | null;
  /** 利用者ではなく、Claude が指した場所か。 */
  pointed: boolean;
  text: string;
  path: string;
}

const HASH = /^(?:changes|[0-9a-f]{40,64})$/;

export function writeLocation(location: Location): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(location))
    if (value) query.set(name, String(value));
  return query.toString();
}

/** ほかのサイトも URL を開かせられるので、形の違うものは捨てる。 */
export function readLocation(text: string | null): Location {
  const query = new URLSearchParams(text ?? "");
  const hash = (name: string) => {
    const value = query.get(name) ?? "";
    return HASH.test(value) ? value : null;
  };
  return {
    repository: query.get("repository"),
    ref: query.get("ref"),
    commit: hash("commit"),
    from: hash("from"),
    pointed: query.get("pointed") === "true",
    text: query.get("text") ?? "",
    path: query.get("path") ?? "",
  };
}
