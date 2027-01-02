# tako-git-graph

[日本語](./README.ja.md)

See your git history as a graph, read diffs, and point at commits together with Claude. A plugin for [tako](https://github.com/yuske-nakajima/tako), a local app that runs Claude sessions and adds views to them.

## Install

```bash
npx @yuske-nakajima/tako plugin add https://github.com/yuske-nakajima/tako-git-graph.git
```

It needs tako 0.13.0 or later and `git` on your PATH. The pane does not open on Windows.

## The graph

Open the "Git Graph" tab at the top of tako. It shows the repository in the conversation's working directory: every branch, remote branch, and tag, HEAD, and uncommitted changes on top. Opening another conversation switches to its repository. It follows the repository as it changes and keeps your place.

- Select a commit to read its message, author, date, changed files, and diffs
- Shift-click another commit to compare the two
- Narrow the list by message, author, or hash, or by a file's path
- Press the repository name at the top left to switch to another one. The list has the worktrees and repositories in the conversation's directory, the ones you opened or used in earlier conversations, and the ones in the same parent folder. Search by name, path, or branch, or type an absolute path
- The second box shows what the graph covers. Pick a branch or tag to see only the commits you can reach from it, down to the first one, and pick "All branches" at the top to see everything again. Searches look only in the graph you are viewing. Nothing is checked out. Going to a commit outside the graph switches back to all branches. The current branch has a check mark, names are folded at each `/`, version tags are folded by major version, and you can search by name
- Right-click a commit, a file, or a diff line to copy its hash, message, branch, path, or location such as `a1b2c3d4:src/api.ts:42-50`. Select diff text first to copy a range of lines. "For Claude" copies the place with a mark that any Claude session, such as one in your terminal, can use to open the same place. If `origin` is on GitHub, you can copy a link too, which works once the commit is pushed
- Select a commit or diff lines, and a chip appears above the message box of tako's chat. The place goes along with the message you send. Places that Claude points at are not attached

| To | Mouse | Keyboard (in the list) |
| --- | --- | --- |
| Move | Scroll or drag | ↑ ↓ PageUp PageDown Home End |
| Zoom | Pinch, or Ctrl / ⌘ + scroll | + − |
| Go to the parent / child | | → ← |
| Compare | Shift-click | Shift + the keys that move |
| Choose what to copy | Right-click, or ▾ and ⧉ in the details | Tab to ▾ or ⧉ in the details, then Enter |
| Close the details | × | Esc |

## With Claude

Ask "when did this change?" or "show me that commit". Claude reads the history with `list_commits`, `get_commit`, `get_diff`, and `list_branches`, then opens the commit in the graph and lights it up.

The plugin only reads. It has no way to check out, commit, or rebase, and it does not run your repository's hooks, filters, or external diff tools. Because filters do not run, a file that uses one other than Git LFS (git-crypt, for example) can appear as changed when only its timestamp changed.

## Develop

```bash
mise install
pnpm install
pnpm run dev:plugin
npx @yuske-nakajima/tako plugin link .dev-plugin
```

`dev:plugin` builds the plugin and writes a copy that runs your local build. After a change, run it again and restart tako.
`pnpm run dev:catalog` shows samples of the UI parts at `http://127.0.0.1:6401`.
See [docs/releasing.md](./docs/releasing.md) (Japanese) for releases.

This is not an official Anthropic product and is not affiliated with Anthropic.

## License

[MIT](./LICENSE). The graph is drawn with [p5.js](https://p5js.org/) (LGPL-2.1), which is installed as a dependency and served unmodified.
