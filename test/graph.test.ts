import { describe, expect, it } from "vitest";
import { History } from "../src/git/log.js";
import { openRepository } from "../src/git/repository.js";
import { GraphLayout } from "../src/layout.js";
import { readAsciiGraph } from "./ascii-graph.js";
import { readLayout } from "./read-layout.js";
import { TestRepository } from "./repository.js";

/** 線のつながりと並び順が、git の絵と同じかを確かめる。 */
async function expectSameGraph(repository: TestRepository) {
  const output = repository.git(
    "log",
    "--graph",
    "--all",
    "--no-color",
    "--format=%H [%P]",
  );
  const drawn = output.replace(/ \[(.*)\]$/gm, (_, parents) =>
    parents ? "" : " root",
  );
  const history = new History();
  const start = await history.start(await openRepository(repository.path), 7);
  const commits = [...start.commits];
  for (let done = start.done; !done; ) {
    const page = await history.more(
      repository.path,
      start.snapshot,
      commits.length,
      7,
    );
    commits.push(...page.commits);
    done = page.done;
  }
  const graph = new GraphLayout();
  graph.add(commits);
  const cut = new Set<string>();
  const expected = readAsciiGraph(drawn, cut);
  // git が線を切ったコミットは、同じ出力にある親のハッシュで補う
  for (const id of cut) {
    const listed = new RegExp(`${id} \\[(.*)\\]`).exec(output)?.[1] ?? "";
    const parents = new Set(listed.split(" "));
    for (const parent of expected.get(id) ?? [])
      expect(parents).toContain(parent);
    expect(parents.size).toBeGreaterThan(2);
    expected.set(id, parents);
  }
  expect(readLayout(graph.rows)).toEqual(expected);
  expect(new Set(commits.map(({ id }) => id))).toEqual(
    new Set(expected.keys()),
  );
  for (const { id, parents } of commits)
    expect(new Set(parents)).toEqual(expected.get(id));
  return { commits, graph, start };
}

describe("絵の読み取り", () => {
  it("git 2.56 が、親のないコミットを右へ寄せて描いた線をたどる", () => {
    const [a, b, c, root, d, e] = [..."abcdef"].map((letter) =>
      letter.repeat(40),
    ) as [string, string, string, string, string, string];
    const drawn = [
      `* ${a}`,
      `| * ${b}`,
      `| | * ${c}`,
      " \\ | | ",
      `  * | | ${root} root`,
      " / /    ",
      `| * ${d} root`,
      `* ${e} root`,
    ].join("\n");
    const edges = readAsciiGraph(drawn);
    expect(edges.get(a)).toEqual(new Set([root]));
    expect(edges.get(b)).toEqual(new Set([e]));
    expect(edges.get(c)).toEqual(new Set([d]));
  });
});

describe("git log --graph との一致", () => {
  it("分岐とマージ", async () => {
    const repository = TestRepository.create();
    repository.commit("root");
    repository.git("branch", "side");
    repository.commit("main 1");
    repository.git("checkout", "--quiet", "side");
    repository.commit("side 1");
    repository.commit("side 2");
    repository.git("checkout", "--quiet", "main");
    repository.git("merge", "--quiet", "--no-ff", "-m", "merge", "side");
    repository.commit("main 2");
    const { graph } = await expectSameGraph(repository);
    expect(graph.columns).toBe(2);
  });

  it("3 つ以上の親を持つマージと、孤立したブランチ", async () => {
    const repository = TestRepository.create();
    const root = repository.commit("root");
    const arms = ["a", "b", "c", "d"].map((name) =>
      repository.commitTree(name, root),
    );
    const octopus = repository.commitTree("octopus", ...arms);
    repository.git("update-ref", "refs/heads/main", octopus);
    repository.git("checkout", "--quiet", "--orphan", "lonely");
    repository.commit("lonely 1");
    repository.commit("lonely 2");
    await expectSameGraph(repository);
  });

  it("でたらめに枝分かれした履歴", async () => {
    // 同じ形で失敗を再現できるよう、決まった順の数を使う
    let seed = 7;
    const random = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return Math.floor((seed / 2 ** 31) * limit);
    };
    for (let round = 0; round < 4; round += 1) {
      const repository = TestRepository.create();
      const made = [repository.commit("root")];
      for (let index = 0; index < 45; index += 1) {
        const pick = () =>
          made[made.length - 1 - random(Math.min(6, made.length))];
        const parents = new Set<string>();
        const count = random(10) === 0 ? 3 : random(3) === 0 ? 2 : 1;
        while (parents.size < Math.min(count, made.length))
          parents.add(pick() as string);
        if (random(15) === 0) parents.clear();
        made.push(repository.commitTree(`commit ${index}`, ...parents));
      }
      made.forEach((id, index) => {
        repository.git("update-ref", `refs/heads/b${index}`, id);
      });
      const { commits } = await expectSameGraph(repository);
      expect(commits).toHaveLength(made.length);
    }
  });

  it("浅い clone は、端で線を止める", async () => {
    const origin = TestRepository.create();
    for (let index = 0; index < 5; index += 1) origin.commit(`c${index}`);
    const clone = new TestRepository();
    clone.git("clone", "--quiet", "--depth=2", `file://${origin.path}`, ".");
    const { commits, start, graph } = await expectSameGraph(clone);
    expect(commits).toHaveLength(2);
    expect(start.shallow).toBe(true);
    expect(graph.rows[1]?.strands).toEqual([]);
  });

  it("空のリポジトリ", async () => {
    const repository = TestRepository.create();
    const start = await new History().start(
      await openRepository(repository.path),
    );
    expect(start).toMatchObject({
      commits: [],
      done: true,
      refs: [],
      head: { commit: null, branch: "main" },
      shallow: false,
    });
  });
});
