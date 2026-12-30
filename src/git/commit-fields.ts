import type { GraphCommit } from "../messages.js";

/** 区切りの NUL は、コミットの中に現れない。`-z` で、コミットの間も NUL になる。 */
export const FIELDS = ["%H", "%P", "%an", "%ae", "%at", "%s"];
export const format = (fields: string[]) =>
  `--format=tformat:${fields.join("%x00")}`;
export const LOG = [
  "log",
  "-z",
  "--topo-order",
  "--no-color",
  "--no-notes",
  "--encoding=UTF-8",
];

export function toCommit(fields: string[]): GraphCommit {
  const [id = "", parents = "", author = "", email = "", time = "0"] = fields;
  return {
    id,
    // 同じ親を 2 度書いたコミットも作れる
    parents: [...new Set(parents.split(" ").filter(Boolean))],
    author,
    email,
    time: Number(time),
    subject: fields[5] ?? "",
  };
}
