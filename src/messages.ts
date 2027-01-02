/** サーバーと画面と MCP で受け渡す値の形。 */

/** コミット前の変更を、グラフの中で 1 つのコミットのように扱うための識別子。 */
export const CHANGES_ID = "changes";

export interface GraphCommit {
  id: string;
  parents: string[];
  author: string;
  email: string;
  /** 作者の日時。UNIX 時間の秒。 */
  time: number;
  subject: string;
}

export type RefKind = "branch" | "remote" | "tag";

export interface GraphRef {
  kind: RefKind;
  /** `refs/heads/` などを除いた名前。 */
  name: string;
  /** 指しているコミット。 */
  commit: string;
}

/** 種類と名前を合わせた、重ならない印。URL にも書く。 */
export const refKey = ({ kind, name }: Pick<GraphRef, "kind" | "name">) =>
  `${kind}:${name}`;

export interface Head {
  /** まだコミットがなければ null。 */
  commit: string | null;
  /** ブランチから離れていれば null。 */
  branch: string | null;
}

export interface GraphPage {
  commits: GraphCommit[];
  /** 続きがなければ true。 */
  done: boolean;
}

export interface GraphStart extends GraphPage {
  /** 続きを同じ並びで読むための印。 */
  snapshot: string;
  head: Head;
  refs: GraphRef[];
  /** 履歴を示すブランチかタグの refKey。すべてなら null。 */
  ref: string | null;
  /** コミット前に変わっているファイルの数。今のブランチでないものを示すなら 0。 */
  changes: number;
  /** 途中から先の履歴を持たない clone か。 */
  shallow: boolean;
}

export interface SearchResult {
  commits: GraphCommit[];
  /** 多すぎて、途中で打ち切ったか。 */
  truncated: boolean;
}

export type FileStatus =
  | "added"
  | "modified"
  | "deleted"
  | "renamed"
  | "copied"
  | "type-changed"
  | "unmerged"
  | "untracked";

export interface ChangedFile {
  path: string;
  /** 名前を変える前のパス。 */
  from: string | null;
  status: FileStatus;
  /** バイナリーか、中身を持っていなければ null。 */
  added: number | null;
  removed: number | null;
}

export interface FileList {
  files: ChangedFile[];
  /** すべてのファイルの数。files は途中までのことがある。 */
  total: number;
  /** 一部だけの clone で、比べる中身を持っていないか。行数か、一覧のすべてが欠ける。 */
  missing: boolean;
}

export interface CommitDetail extends GraphCommit, FileList {
  committer: string;
  committedAt: number;
  message: string;
  /** 浅い clone の端で、親を持っていないコミットか。 */
  boundary: boolean;
}

export interface Comparison extends FileList {
  from: string;
  to: string;
  /** to からたどれて、from からはたどれないコミットの数。 */
  commits: number;
}

export interface FileDiff {
  patch: string;
  truncated: boolean;
}

export interface RepositoryInfo {
  /** 作業ツリーの一番上。bare なら git のディレクトリー。 */
  path: string;
  name: string;
  /** 本体から分かれた worktree か。 */
  worktree: boolean;
}

/** セッションの場所、前に使ったもの、同じ階層にあるもの。 */
export type ChoiceGroup = "session" | "recent" | "nearby";

export interface RepositoryChoice extends RepositoryInfo {
  group: ChoiceGroup;
  /** 今のブランチ。ブランチから離れていれば null。 */
  branch: string | null;
}

export interface OpenedRepository {
  path: string;
  /** GitHub の場所。origin が GitHub でなければ null。 */
  web: string | null;
  /** 作業ツリーがなく、path が git のディレクトリーか。 */
  bare: boolean;
}

export interface RepositoryList {
  /** 開いているセッションのリポジトリ。わからなければ null。 */
  current: string | null;
  /** セッションの場所。リポジトリでないこともある。 */
  directory: string | null;
  repositories: RepositoryInfo[];
}
