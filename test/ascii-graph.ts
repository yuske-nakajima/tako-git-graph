interface Line {
  /** この線をさかのぼった先の子。 */
  children: Set<string>;
  /** コミットから出たばかりなら star、左へ動いた線なら left。 */
  from: "star" | "left" | "other";
}

/** 読めなかった行までの絵。git の版で描き方が違うときに、見比べられるようにする。 */
function around(output: string, last: string): string {
  const lines = output.split("\n");
  const end = lines.indexOf(last) + 1;
  return lines
    .slice(Math.max(0, end - 16), end + 4)
    .map((line) => line.replace(/([0-9a-f]{8})[0-9a-f]{32}/, "$1"))
    .join("\n");
}

/**
 * `git log --graph` の文字の絵から、子と親のつながりを読み取る。
 * 線を 1 行ずつ下へたどり、当たったコミットを親とする。
 * 絵では、親のないコミットの真下に別の履歴が来ても線と見分けられないので、
 * 親がないコミットの行には、ハッシュのあとに root と書いてある前提で読む。
 * @param cut 絵の端で線が切れたコミットを足す
 */
export function readAsciiGraph(
  output: string,
  cut = new Set<string>(),
): Map<string, Set<string>> {
  const edges = new Map<string, Set<string>>();
  let lines = new Map<number, Line[]>();
  for (const text of output.split("\n")) {
    const id = /[0-9a-f]{40}/.exec(text)?.[0];
    const drawing = id ? text.slice(0, text.indexOf(id)) : text;
    if (drawing.trim() === "") continue;
    const next = new Map<number, Line[]>();
    const pass = (column: number, line: Line) =>
      next.set(column, [...(next.get(column) ?? []), line]);

    // git 2.56 は、寄せた線を 4 列まとめて戻し、`/` を行き先の右に描く。
    // すぐ右に線のない `/` が、その始まりになる
    const back = [...drawing].findIndex(
      (mark, at) => mark === "/" && !lines.has(at + 1) && lines.has(at + 3),
    );

    for (const [column, arrived] of lines) {
      if (back >= 0 && column >= back + 3 && drawing[column - 3] === "/") {
        for (const { children } of arrived)
          pass(column - 4, { children, from: "left" });
        continue;
      }
      // マージの行では、まっすぐ降りる線も、次の行の向きに合わせて \\ や / で描かれる
      const straight = "|*\\/".includes(drawing[column] || " ");
      // git 2.56 は、親のないコミットを右へ寄せる行で、一緒に右へ動く線を `|` で描く
      const right = "\\|".includes(drawing[column + 1] || " ");
      const left = drawing[column - 1] === "/";
      if (!straight && !right && !left) {
        // git 2.54 と 2.56 は、3 つの親を持つマージの次の行を、短く切ることがある
        if (column >= drawing.length) {
          for (const { children } of arrived)
            for (const child of children) cut.add(child);
          continue;
        }
        throw new Error(
          `線の先がありません (${column} 列): ${text}\n${around(output, text)}`,
        );
      }
      // `|_|/` は、間の線をまたいで左へ長く伸びる
      let end = column - 1;
      while (drawing[end - 2] === "_") end -= 2;
      for (const { children, from } of arrived) {
        const everywhere = from === "star";
        // 交わったところでは、左へ動いてきた線が、そのまま左へ動く
        const turns = left && (from === "left" || !straight);
        if (left && (everywhere || turns))
          pass(end - 1, { children, from: "left" });
        if (right && (everywhere || !straight))
          pass(column + 2, { children, from: "other" });
        if (straight && (everywhere || !turns))
          pass(column, { children, from: "other" });
      }
    }

    const star = drawing.indexOf("*");
    if (star >= 0) {
      if (!id) throw new Error(`コミットのない行です: ${text}`);
      edges.set(id, new Set());
      for (const { children } of next.get(star) ?? [])
        for (const child of children) edges.get(child)?.add(id);
      next.delete(star);
      if (!text.endsWith(" root")) {
        const line: Line = { children: new Set([id]), from: "star" };
        pass(star, line);
        // 3 つ以上の親は、`*-.` や `*---.` の形で右へ伸びる
        const arm = /^\*([-.]*)/.exec(drawing.slice(star))?.[1] ?? "";
        for (let at = 2; at <= arm.length; at += 2) pass(star + at, line);
      }
    }
    lines = next;
  }
  return edges;
}
