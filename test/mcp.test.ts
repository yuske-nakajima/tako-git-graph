import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { createMcpServer } from "../src/mcp.js";
import { TestRepository, temporaryDirectory } from "./repository.js";

const clients: Client[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
});

async function connect(directory: string) {
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await createMcpServer(directory).connect(far);
  await client.connect(near);
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const { content, isError } = await client.callTool({
      name,
      arguments: args,
    });
    const [item] = content as { text: string }[];
    return isError ? { error: item?.text } : JSON.parse(item?.text ?? "");
  };
  return { client, call };
}

describe("ツール", () => {
  it("どれも読むだけと宣言する", async () => {
    const { client } = await connect(temporaryDirectory());
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual([
      "list_commits",
      "get_commit",
      "get_diff",
      "list_branches",
    ]);
    for (const { annotations } of tools)
      expect(annotations?.readOnlyHint).toBe(true);
  });

  it("履歴、詳細、diff、ブランチを返す", async () => {
    const git = TestRepository.create();
    git.write("a.txt", "one\n");
    git.git("add", ".");
    const first = git.commit("first");
    git.git("branch", "old");
    git.write("a.txt", "two\n");
    const second = git.commit("second", "-a");
    git.write("a.txt", "three\n");
    const { call } = await connect(git.path);

    expect(await call("list_commits", { limit: 1 })).toMatchObject({
      repository: git.path,
      head: { commit: second, branch: "main" },
      uncommittedFiles: 1,
      commits: [{ id: second, parents: [first], subject: "second" }],
      more: true,
    });
    const { commits } = await call("list_commits", { text: "FIRST" });
    expect(commits).toMatchObject([{ id: first }]);
    expect(commits[0].date).toMatch(/^2023-/);
    expect(await call("get_commit", { commit: "HEAD" })).toMatchObject({
      id: second,
      files: [{ path: "a.txt", added: 1, removed: 1 }],
    });
    expect((await call("get_diff", { to: "HEAD" })).patch).toContain("+two");
    expect(
      (await call("get_diff", { from: first, to: second })).patch,
    ).toContain("-one");
    expect(await call("get_diff", { path: "a.txt" })).toMatchObject({
      patch: expect.stringContaining("+three"),
      truncated: false,
    });
    expect((await call("list_branches")).refs).toHaveLength(2);
    expect(
      (await call("list_branches", { contains: second })).refs,
    ).toMatchObject([{ name: "main" }]);
  });

  it("読めない日時のコミットがあっても、ほかを返す", async () => {
    const git = TestRepository.create();
    const raw = `tree ${git.git("mktree")}\nauthor A <a@tako.example> 99999999999999 +0000\ncommitter A <a@tako.example> 99999999999999 +0000\n\nfar\n`;
    git.write("raw", raw);
    const id = git.git("hash-object", "-t", "commit", "-w", "raw");
    git.git("update-ref", "refs/heads/main", id);
    const { call } = await connect(git.path);
    expect((await call("list_commits")).commits).toMatchObject([
      { id, date: null },
    ]);
    expect(await call("get_commit", { commit: id })).toMatchObject({
      date: null,
      committedDate: null,
    });
  });

  it("長い diff は、会話に収まる長さで切る", async () => {
    const git = TestRepository.create();
    git.write("big.txt", "0123456789\n".repeat(20_000));
    for (let index = 0; index < 300; index += 1) git.write(`f${index}`, "x\n");
    git.git("add", ".");
    const to = git.commit("big");
    const { call } = await connect(git.path);
    const diff = await call("get_diff", { to });
    expect(diff).toMatchObject({ truncated: true, total: 301 });
    expect(JSON.stringify(diff).length).toBeLessThan(70_000);
    const commit = await call("get_commit", { commit: to });
    expect(commit.total).toBe(301);
    expect(commit.files).toHaveLength(200);
  });

  it("多すぎるブランチは切り、名前で絞れる", async () => {
    const git = TestRepository.create();
    const id = git.commit("root");
    for (let index = 0; index < 210; index += 1)
      git.write(`.git/refs/heads/b${index}`, `${id}\n`);
    const { call } = await connect(git.path);
    const all = await call("list_branches");
    expect(all.refs).toHaveLength(200);
    expect(all.total).toBe(211);
    expect(await call("list_branches", { name: "B209" })).toMatchObject({
      refs: [{ name: "b209" }],
      total: 1,
    });
  });

  it("誤りの理由を返す", async () => {
    const { call } = await connect(temporaryDirectory());
    expect(await call("list_commits")).toMatchObject({
      error: expect.stringContaining("リポジトリ"),
    });
    const git = TestRepository.create();
    git.commit("root");
    const repository = git.path;
    expect(
      await call("get_commit", { repository, commit: "--all" }),
    ).toMatchObject({ error: expect.any(String) });
    expect(await call("get_diff", { repository, from: "HEAD" })).toMatchObject({
      error: expect.any(String),
    });
  });
});
