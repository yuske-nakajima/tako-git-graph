# tako-git-graph

[日本語](./README.ja.md)

See your git history as a graph beside the conversation, read diffs, and point at commits together with Claude. A plugin for [tako](https://github.com/yuske-nakajima/tako), a local app that runs Claude sessions and adds views to them.

## Install

```bash
npx @yuske-nakajima/tako plugin add https://github.com/yuske-nakajima/tako-git-graph.git
```

It needs `git` on your PATH. The pane does not open on Windows.

## The graph

Open "Git Graph" from tako's sidebar. It shows the repository in the session's working directory: every branch, remote branch, and tag, HEAD, and uncommitted changes on top. Opening another session switches to its repository. It follows the repository as it changes and keeps your place.

- Select a commit to read its message, author, date, changed files, and diffs
- Shift-click another commit to compare the two
- Narrow the list by message, author, or hash, or by a file's path
- Switch between worktrees and repositories you opened before
- Type a question under a commit and press "Ask about this" to send it to the conversation. Select diff lines first to send them too

| To | Mouse | Keyboard (in the list) |
| --- | --- | --- |
| Move | Scroll or drag | ↑ ↓ PageUp PageDown Home End |
| Zoom | Pinch, or Ctrl / ⌘ + scroll | + − |
| Go to the parent / child | | → ← |
| Compare | Shift-click | Shift + the keys that move |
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
See [docs/releasing.md](./docs/releasing.md) (Japanese) for releases.

This is not an official Anthropic product and is not affiliated with Anthropic.

## License

[MIT](./LICENSE). The graph is drawn with [p5.js](https://p5js.org/) (LGPL-2.1), which is installed as a dependency and served unmodified.
