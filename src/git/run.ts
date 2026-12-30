import { spawn } from "node:child_process";

export type GitErrorCode =
  | "not-repository"
  | "not-found"
  | "stale"
  | "invalid"
  | "no-git"
  | "missing"
  | "failed";

/** 利用者に理由を示せる誤り。 */
export class GitError extends Error {
  constructor(
    readonly code: GitErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

/**
 * リポジトリの設定が動かせるコマンドを止める設定。
 * 引数でなく環境変数で渡すと、名前に `=` を含む設定も上書きできる。
 */
const SAFE_CONFIG: [string, string][] = [
  ["core.hooksPath", "/dev/null"],
  ["core.fsmonitor", "false"],
  ["log.showSignature", "false"],
];

function environment(config: [string, string][]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // GIT_DIR や GIT_EXTERNAL_DIFF などを引き継ぐと、別の場所を読んだり、外のコマンドを動かしたりする
  for (const [name, value] of Object.entries(process.env))
    if (!/^GIT_/i.test(name)) env[name] = value;
  const settings = [...SAFE_CONFIG, ...config];
  settings.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return {
    ...env,
    GIT_CONFIG_COUNT: String(settings.length),
    // status と diff は、許すと index を書き直す
    GIT_OPTIONAL_LOCKS: "0",
    // 一部だけの clone が、足りないものを取りに行かないようにする
    GIT_NO_LAZY_FETCH: "1",
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
  };
}

export interface GitOptions {
  /** 標準入力に渡す文。 */
  input?: string;
  config?: [string, string][];
  /** 受け取るバイト数。超えたら git を止め、そこまでを返す。 */
  limit?: number;
  /** 失敗とみなさない終了コード。 */
  allow?: number[];
  /** 出力を届いた順に受け取る。false を返すと git を止める。 */
  onData?: (chunk: Buffer) => boolean;
  /** 中断したら、git を止めて失敗にする。 */
  signal?: AbortSignal | undefined;
}

export interface GitOutput {
  stdout: Buffer;
  /** 途中で止めたか。 */
  stopped: boolean;
  code: number | null;
}

/** git を、シェルを通さずに引数の配列で動かす。 */
export function runGit(
  directory: string,
  args: string[],
  options: GitOptions = {},
): Promise<GitOutput> {
  const { input, config = [], limit, allow = [], onData, signal } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new GitError("failed", "中断しました"));
      return;
    }
    const child = spawn("git", args, {
      cwd: directory,
      env: environment(config),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let stopped = false;
    let timedOut = false;
    let errors = "";
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, TIMEOUT_MS);
    const abort = () => {
      child.stdout.destroy();
      child.stderr.destroy();
      child.kill("SIGKILL");
    };
    signal?.addEventListener("abort", abort);
    const stop = () => {
      stopped = true;
      child.stdout.destroy();
      child.kill();
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (stopped) return;
      if (onData) {
        if (!onData(chunk)) stop();
        return;
      }
      const room = (limit ?? MAX_OUTPUT_BYTES) - size;
      chunks.push(chunk.subarray(0, room));
      size += chunk.length;
      if (chunk.length > room) stop();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (errors.length < 4096) errors += chunk.toString("utf8");
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      // git がないときも、cwd がないときも ENOENT になる
      reject(
        error.code === "ENOENT"
          ? new GitError("no-git", "git を起動できないか、場所がありません")
          : error,
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (signal?.aborted) reject(new GitError("failed", "中断しました"));
      else if (timedOut)
        reject(new GitError("failed", "git の応答に時間がかかりすぎました"));
      else if (stopped && limit === undefined && !onData)
        reject(new GitError("failed", "git の出力が大きすぎます"));
      else if (stopped || code === 0 || allow.includes(code ?? -1))
        resolve({ stdout: Buffer.concat(chunks), stopped, code });
      else if (/not a git repository/i.test(errors))
        reject(
          new GitError("not-repository", "git のリポジトリではありません"),
        );
      else if (
        /lazy fetching disabled|unable to read (?:tree|[0-9a-f]{40})/i.test(
          errors,
        )
      )
        reject(
          new GitError("missing", "この clone は、変更の中身を持っていません"),
        );
      else
        reject(new GitError("failed", errors.trim() || "git が失敗しました"));
    });
    // 先に終わった git への書き込みの誤りは、終了コードで扱う
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "");
  });
}

export async function gitText(
  directory: string,
  args: string[],
  options?: GitOptions,
): Promise<string> {
  return (await runGit(directory, args, options)).stdout.toString("utf8");
}

/**
 * 作業ツリーのファイルを読むと動く、clean などのフィルターを止める設定。
 * 何が設定されているかは、リポジトリごとに違う。
 */
export async function withoutFilters(
  directory: string,
): Promise<[string, string][]> {
  const names = await gitText(
    directory,
    ["config", "-z", "--name-only", "--get-regexp", "^filter\\..*"],
    { allow: [1] },
  );
  const drivers = new Set<string>();
  for (const name of names.split("\0")) {
    const driver = /^filter\.([\s\S]*)\.[^.]*$/.exec(name)?.[1];
    if (driver !== undefined) drivers.add(driver);
  }
  return [...drivers].flatMap((driver): [string, string][] => [
    [`filter.${driver}.clean`, ""],
    [`filter.${driver}.smudge`, ""],
    [`filter.${driver}.process`, ""],
    [`filter.${driver}.required`, "false"],
  ]);
}
