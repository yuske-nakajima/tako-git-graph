import { describe, expect, it } from "vitest";
import { columnsAround, GraphLayout } from "../src/layout.js";
import { readLayout } from "./read-layout.js";

function layout(...commits: [string, ...string[]][]): GraphLayout {
  const graph = new GraphLayout();
  graph.add(commits.map(([id, ...parents]) => ({ id, parents })));
  return graph;
}

describe("グラフの並び", () => {
  it("まっすぐな履歴を 1 列に並べる", () => {
    const graph = layout(["c", "b"], ["b", "a"], ["a"]);
    expect(graph.rows.map(({ column }) => column)).toEqual([0, 0, 0]);
    expect(graph.columns).toBe(1);
    expect(graph.rows[2]?.strands).toEqual([]);
  });

  it("分岐とマージで列を増やし、合わさったら戻す", () => {
    const graph = layout(["m", "a", "b"], ["b", "r"], ["a", "r"], ["r"]);
    expect(graph.rows.map(({ column }) => column)).toEqual([0, 1, 0, 0]);
    expect(graph.rows[0]?.strands.map(({ from, to }) => [from, to])).toEqual([
      [0, 0],
      [0, 1],
    ]);
    expect(graph.rows[2]?.strands.map(({ from, to }) => [from, to])).toEqual([
      [1, 0],
      [0, 0],
    ]);
  });

  it("つながらない履歴で、空いた列を使い直す", () => {
    const graph = layout(["b", "a"], ["a"], ["y", "x"], ["x"]);
    expect(graph.rows.map(({ column }) => column)).toEqual([0, 0, 0, 0]);
    expect(graph.rows[1]?.strands).toEqual([]);
  });

  it("続きを分けて足しても、1 度に並べたときと同じになる", () => {
    const commits = Array.from({ length: 200 }, (_, index) => ({
      id: String(index),
      parents: [index + 1, ...(index % 3 ? [] : [index + 5, index + 9])]
        .filter((parent) => parent < 200)
        .map(String),
    }));
    const whole = new GraphLayout();
    whole.add(commits);
    const parts = new GraphLayout();
    for (let at = 0; at < 200; at += 7) parts.add(commits.slice(at, at + 7));
    expect(parts.rows).toEqual(whole.rows);
    for (const { id, parents } of commits)
      expect(readLayout(whole.rows).get(id)).toEqual(new Set(parents));
  });

  it("線が占める幅を、前後の行も含めて数える", () => {
    const { rows } = layout(
      ["m", "a", "b"],
      ["b", "r"],
      ["a", "r"],
      ["r", "q"],
      ["q"],
    );
    expect(rows.map((_, row) => columnsAround(rows, row, 0))).toEqual([
      2, 2, 2, 1, 1,
    ]);
    expect(columnsAround(rows, 3, 1)).toBe(2);
  });
});
