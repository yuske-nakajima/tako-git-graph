# tako-git-graph

[English](./README.md)

git の履歴を、会話の横にグラフで出します。diff を読み、Claude とコミットを指し合えます。

[tako](https://github.com/yuske-nakajima/tako) のプラグインです。tako は、Claude のセッションを動かし、画面を足していく手元のアプリです。

## 入れ方

```bash
npx @yuske-nakajima/tako plugin add https://github.com/yuske-nakajima/tako-git-graph.git
```

`git` に PATH が通っている必要があります。ペインは Windows では開きません。

## グラフ

tako の左の一覧から「Git Graph」を開きます。セッションの作業ディレクトリにあるリポジトリの、すべてのブランチ、リモートブランチ、タグ、HEAD を示し、先頭にコミット前の変更を出します。別のセッションを開くと、そのリポジトリに切り替わります。リポジトリが変わると、見ている場所を保ったまま追いかけます。

- コミットを選ぶと、メッセージ、作者、日時、変更したファイル、diff を読めます
- Shift を押しながら別のコミットを押すと、2 つを比べます
- メッセージ、作者、ハッシュか、ファイルのパスで絞り込めます
- 左上のリポジトリ名を押すと、ほかのリポジトリに切り替えられます。セッションの場所にある worktree とリポジトリ、前に開いたかセッションで使ったもの、同じ親フォルダーにあるものが並びます。名前、パス、ブランチで探すか、絶対パスを入れます
- コミット、ファイル、diff の行を右クリックすると、ハッシュ、メッセージ、ブランチ名、パス、`a1b2c3d4:src/api.ts:42-50` のような場所をコピーできます。先に diff の文字を選ぶと、複数の行を指せます。`origin` が GitHub なら、リンクもコピーできます。リンクは、コミットを push してから開けます
- コミットの下に聞きたいことを書いて「ここについて聞く」を押すと、会話に送ります。先に diff の行を選ぶと、その行も送ります

| したいこと | マウス | キーボード（一覧の中） |
| --- | --- | --- |
| 動かす | スクロールかドラッグ | ↑ ↓ PageUp PageDown Home End |
| 拡大、縮小 | ピンチか、Ctrl / ⌘ + スクロール | + − |
| 親、子に移る | | → ← |
| 比べる | Shift + クリック | Shift + 動かすキー |
| コピーする内容を選ぶ | 右クリックか、詳細の ▾ と ⧉ | 詳細の ▾ か ⧉ まで Tab で移り、Enter |
| 詳細を閉じる | × | Esc |

## Claude と使う

「これはいつ変わった？」「そのコミットを見せて」と頼みます。Claude は `list_commits`、`get_commit`、`get_diff`、`list_branches` で履歴を読み、コミットをグラフで開いて光らせます。

このプラグインは読むだけです。checkout、commit、rebase の手段を持たず、リポジトリのフック、フィルター、外部の diff ツールも動かしません。フィルターを動かさないため、git-crypt など Git LFS 以外のフィルターを使うファイルは、日時が変わっただけでも変更として出ることがあります。

## 開発

```bash
mise install
pnpm install
pnpm run dev:plugin
npx @yuske-nakajima/tako plugin link .dev-plugin
```

`dev:plugin` は、手元のビルドを動かす写しを作ります。変更したら、もう一度実行して tako を起動し直します。
公開の手順は [docs/releasing.md](./docs/releasing.md) にあります。

Anthropic の公式製品ではなく、Anthropic の提携製品でもありません。

## ライセンス

[MIT](./LICENSE)。グラフの描画には、依存として入る [p5.js](https://p5js.org/)（LGPL-2.1）を、手を加えずに使います。
