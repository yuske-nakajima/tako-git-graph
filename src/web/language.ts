const JAPANESE = {
  repository: "リポジトリ",
  otherRepository: "ほかの場所…",
  repositoryPath: "リポジトリの絶対パス",
  open: "開く",
  cancel: "やめる",
  jump: "ブランチかタグへ移る",
  jumpTo: "移る先",
  branches: "ブランチ",
  remotes: "リモート",
  tags: "タグ",
  search: "メッセージ・作者・ハッシュ",
  searchPath: "ファイルのパス",
  zoomIn: "拡大",
  zoomOut: "縮小",
  toHead: "HEAD へ移る",
  history: "コミットの履歴",
  historyHint:
    "上下で移動、Shift を押しながらで範囲、右で親、左で子、+ と - で拡大縮小",
  noRepository:
    "リポジトリが見つかりません。上の「ほかの場所…」から選ぶか、git のリポジトリでセッションを開いてください。",
  noCommits: "まだコミットはありません。",
  noMatches: "条件に合うコミットはありません。",
  notRepository: "git のリポジトリではありません。",
  notFound: "見つかりません。",
  invalid: "絶対パスを入れてください。",
  noGit: "git を起動できません。",
  failed: "読み込めませんでした。",
  unlisted: "URL のリポジトリは、一覧にないため開いていません:",
  disconnected: "プラグインのサーバーにつながりません。つなぎ直しています。",
  dismiss: "閉じる",
  loaded: (count: number, done: boolean) =>
    done ? `${count} コミット` : `${count} コミットまで表示`,
  found: (count: number, truncated: boolean) =>
    truncated ? `${count} 件まで表示` : `${count} 件`,
  shallow: "途中からの履歴だけを持つ clone",
  changes: (count: number) => `コミット前の変更（${count} ファイル）`,
  detail: "詳細",
  close: "詳細を閉じる",
  copyHash: "ハッシュをコピー",
  copied: "コピーしました",
  copyFailed: "コピーできません",
  authored: "作者",
  committed: "コミットした人",
  parents: "親",
  compareWith: "比べる親",
  parent: (order: number, id: string) => `${order} 番目 ${id}`,
  missing:
    "この clone は、変更の中身を持っていないため、行数と diff を示せません。",
  boundary: "この clone は、これより前の履歴を持っていません。",
  range: (from: string, to: string) => `${from} から ${to} まで`,
  rangeCommits: (count: number) => `${count} コミット`,
  files: (count: number) => `${count} ファイル`,
  moreFiles: (shown: number, total: number) =>
    `${total} ファイルのうち ${shown} ファイルを表示`,
  binary: "バイナリー",
  noDiff: "中身の変更はありません。",
  diffTruncated: "長いので途中まで表示しています。",
  askPlaceholder: "聞きたいこと（省略できます）",
  ask: "ここについて聞く",
  askHint: "diff の行を選ぶと、その行も送ります。",
  askKept: (path: string, lines: string) =>
    `選んでいた行も送ります: ${path} ${lines}`,
  asked: "会話に送りました。",
  notSent:
    "会話に送れませんでした。tako でセッションを開いてから送り直してください。",
  askDefault: "ここについて教えてください。",
  askContext: "git-graph で選んだ場所",
  askRepository: "リポジトリ",
  askCommit: "コミット",
  askRange: "範囲",
  askChanges: "コミット前の変更",
  askFile: "ファイル",
  askLines: (side: "old" | "new", from: number, to: number) =>
    `${side === "old" ? "変更前" : "変更後"}の ${from === to ? from : `${from}〜${to}`} 行`,
  statuses: {
    added: "追加",
    modified: "変更",
    deleted: "削除",
    renamed: "名前の変更",
    copied: "コピー",
    "type-changed": "種類の変更",
    unmerged: "未解決の衝突",
    untracked: "未追跡",
  },
};

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

const ENGLISH: typeof JAPANESE = {
  repository: "Repository",
  otherRepository: "Another place…",
  repositoryPath: "Absolute path of a repository",
  open: "Open",
  cancel: "Cancel",
  jump: "Go to a branch or tag",
  jumpTo: "Go to",
  branches: "Branches",
  remotes: "Remotes",
  tags: "Tags",
  search: "Message, author, or hash",
  searchPath: "File path",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  toHead: "Go to HEAD",
  history: "Commit history",
  historyHint:
    "Up and Down move, Shift extends a range, Right goes to the parent, Left to a child, + and - zoom",
  noRepository:
    "No repository was found. Choose “Another place…” above, or open a session in a git repository.",
  noCommits: "There are no commits yet.",
  noMatches: "No commits match.",
  notRepository: "This is not a git repository.",
  notFound: "Not found.",
  invalid: "Enter an absolute path.",
  noGit: "git could not be started.",
  failed: "Could not read the repository.",
  unlisted:
    "The repository in the URL was not opened, because it is not in your list:",
  disconnected: "Lost the connection to the plugin's server. Reconnecting.",
  dismiss: "Dismiss",
  loaded: (count, done) =>
    done ? plural(count, "commit") : `First ${plural(count, "commit")}`,
  found: (count, truncated) =>
    truncated
      ? `First ${plural(count, "match", "matches")}`
      : plural(count, "match", "matches"),
  shallow: "Shallow clone",
  changes: (count) => `Uncommitted changes (${plural(count, "file")})`,
  detail: "Details",
  close: "Close details",
  copyHash: "Copy hash",
  copied: "Copied",
  copyFailed: "Could not copy",
  authored: "Author",
  committed: "Committer",
  parents: "Parents",
  compareWith: "Compare with parent",
  parent: (order, id) => `${order}: ${id}`,
  missing:
    "This clone does not have the file contents, so line counts and diffs are unavailable.",
  boundary: "This clone does not have the history before this commit.",
  range: (from, to) => `${from} to ${to}`,
  rangeCommits: (count) => plural(count, "commit"),
  files: (count) => plural(count, "file"),
  moreFiles: (shown, total) => `Showing ${shown} of ${total} files`,
  binary: "Binary",
  noDiff: "The contents did not change.",
  diffTruncated: "This diff is long, so only the beginning is shown.",
  askPlaceholder: "Your question (optional)",
  ask: "Ask about this",
  askHint: "Select lines in a diff to send them too.",
  askKept: (path, lines) =>
    `The lines you selected will be sent too: ${path}, ${lines}`,
  asked: "Sent to the conversation.",
  notSent:
    "Could not send to the conversation. Open a session in tako and send it again.",
  askDefault: "Tell me about this.",
  askContext: "Selected in git-graph",
  askRepository: "Repository",
  askCommit: "Commit",
  askRange: "Range",
  askChanges: "Uncommitted changes",
  askFile: "File",
  askLines: (side, from, to) =>
    `${from === to ? `line ${from}` : `lines ${from}-${to}`} ${side === "old" ? "before" : "after"} the change`,
  statuses: {
    added: "Added",
    modified: "Modified",
    deleted: "Deleted",
    renamed: "Renamed",
    copied: "Copied",
    "type-changed": "Type changed",
    unmerged: "Unresolved conflict",
    untracked: "Untracked",
  },
};

export const isJapanese = /^ja\b/i.test(navigator.language);

/** ブラウザーの言語に合わせた文言。 */
export const messages = isJapanese ? JAPANESE : ENGLISH;

const DATE = new Intl.DateTimeFormat(navigator.language, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** @param time UNIX 時間の秒 */
export function dateText(time: number): string {
  const date = new Date(time * 1000);
  return Number.isNaN(date.getTime()) ? "" : DATE.format(date);
}
