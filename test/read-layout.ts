import { expect } from "vitest";
import type { GraphRow } from "../src/layout.js";

/** 並べた線を行ごとにたどり、子と親のつながりを読み取る。 */
export function readLayout(rows: GraphRow[]): Map<string, Set<string>> {
  const edges = new Map(rows.map(({ id }) => [id, new Set<string>()]));
  let incoming = new Map<string, Set<string>>();
  for (const row of rows) {
    for (const [key, children] of [...incoming]) {
      const [column, parent] = key.split(" ");
      if (parent !== row.id) continue;
      expect(Number(column)).toBe(row.column);
      for (const child of children) edges.get(child)?.add(row.id);
      incoming.delete(key);
    }
    const next = new Map<string, Set<string>>();
    for (const { from, to, parent } of row.strands) {
      const key = `${to} ${parent}`;
      const children = next.get(key) ?? new Set();
      if (from === row.column && !incoming.has(`${from} ${parent}`))
        children.add(row.id);
      for (const child of incoming.get(`${from} ${parent}`) ?? [])
        children.add(child);
      next.set(key, children);
    }
    incoming = next;
  }
  return edges;
}
