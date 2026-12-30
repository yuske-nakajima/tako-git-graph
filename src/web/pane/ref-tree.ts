import type { GraphRef } from "../../messages.js";

/** 名前か、名前のまとまり。 */
export interface RefNode {
  /** 種類ごとに重ならない、まとまりか名前の場所。 */
  key: string;
  label: string;
  /** まとまりなら null。 */
  ref: GraphRef | null;
  children: RefNode[];
  /** 中にある名前の数。 */
  count: number;
}

const natural = new Intl.Collator("en", { numeric: true });

/** 正式な版を、同じ番号の `-rc.1` などより新しいとみなす。 */
const isBefore = (a: string, b: string) =>
  /\d$/.test(b) && a.startsWith(`${b}-`);

/** タグは、新しい版を上に並べる。 */
function newestFirst(a: string, b: string): number {
  if (isBefore(a, b)) return 1;
  if (isBefore(b, a)) return -1;
  return natural.compare(b, a);
}

/** `v0.1.0` なら `v0`。版の形でなければ null。 */
const majorOf = (name: string) => /^(.*?\d+)\.\d/.exec(name)?.[1] ?? null;

interface Entry {
  ref: GraphRef;
  /** まとまりの中での、残りの名前。 */
  rest: string;
}

const leafOf = ({ ref, rest }: Entry): RefNode => ({
  key: `${ref.kind}:${ref.name}`,
  label: rest,
  ref,
  children: [],
  count: 1,
});

function build(entries: readonly Entry[], prefix: string): RefNode[] {
  const isTag = entries[0]?.ref.kind === "tag";
  const compare = isTag ? newestFirst : natural.compare;
  const folders = new Map<string, Entry[]>();
  const versions = new Map<string, Entry[]>();
  const leaves: Entry[] = [];
  const add = (map: Map<string, Entry[]>, name: string, entry: Entry) => {
    const known = map.get(name);
    if (known) known.push(entry);
    else map.set(name, [entry]);
  };
  for (const entry of entries) {
    const slash = entry.rest.indexOf("/");
    const major = isTag ? majorOf(entry.rest) : null;
    if (slash > 0)
      add(folders, entry.rest.slice(0, slash), {
        ref: entry.ref,
        rest: entry.rest.slice(slash + 1),
      });
    else if (major) add(versions, major, entry);
    else leaves.push(entry);
  }
  const folderOf = (key: string, label: string, children: RefNode[]) => ({
    key,
    label,
    ref: null,
    children,
    count: children.reduce((sum, { count }) => sum + count, 0),
  });
  const byLabel = (a: RefNode, b: RefNode) => compare(a.label, b.label);
  return [
    ...[...folders]
      .map(([name, items]) =>
        folderOf(`${prefix}${name}/`, name, build(items, `${prefix}${name}/`)),
      )
      .sort(byLabel),
    ...[...versions]
      .map(([name, items]) =>
        // `v1` のように番号だけのタグも、同じ版のまとまりに入れる
        folderOf(
          `${prefix}${name}.`,
          name,
          [...items, ...leaves.filter(({ rest }) => rest === name)]
            .map(leafOf)
            .sort(byLabel),
        ),
      )
      .sort(byLabel),
    ...leaves
      .filter(({ rest }) => !versions.has(rest))
      .map(leafOf)
      .sort(byLabel),
  ];
}

/** 同じ種類の名前を、`/` と、タグでは版の先頭の数字でまとめる。 */
export function refTree(refs: readonly GraphRef[]): RefNode[] {
  return build(
    refs.map((ref) => ({ ref, rest: ref.name })),
    `${refs[0]?.kind}:`,
  );
}
