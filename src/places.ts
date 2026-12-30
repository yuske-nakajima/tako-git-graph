import { randomUUID } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

/** 場所を覚えておくセッションの数。 */
const MAX_SESSIONS = 500;
/** 切り替えの一覧に残す、最近のリポジトリの数。 */
const MAX_RECENT = 20;

const isSessionId = (id: string) => /^[\w-]{1,100}$/.test(id);

/** 書いている途中のファイルを、ほかのプロセスに読ませない。 */
async function writeAtomically(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, text, { mode: 0o600 });
  await rename(temporary, file);
}

async function readJson(file: string): Promise<unknown> {
  return readFile(file, "utf8")
    .then((text): unknown => JSON.parse(text))
    .catch(() => null);
}

/** セッションのファイルに書いた場所。 */
async function readDirectory(file: string): Promise<string | null> {
  const value = await readJson(file);
  const directory = (value as { directory?: unknown } | null)?.directory;
  return typeof directory === "string" ? directory : null;
}

/**
 * セッションの場所と、最近開いたリポジトリを覚える。
 * サーバーと、セッションごとの MCP が同時に書くので、セッションごとにファイルを分ける。
 */
export class Places {
  readonly #sessions: string;
  readonly #recent: string;
  #writing: Promise<unknown> = Promise.resolve();

  constructor(directory: string) {
    this.#sessions = path.join(directory, "sessions");
    this.#recent = path.join(directory, "recent.json");
  }

  async setSession(id: string, directory: string): Promise<void> {
    if (!isSessionId(id) || !path.isAbsolute(directory)) return;
    await writeAtomically(
      path.join(this.#sessions, `${id}.json`),
      JSON.stringify({ directory }),
    );
    await this.#prune();
  }

  async session(id: string): Promise<string | null> {
    if (!isSessionId(id)) return null;
    return readDirectory(path.join(this.#sessions, `${id}.json`));
  }

  /** セッションごとのファイル。新しいものを先に並べる。 */
  async #sessionFiles(names: string[]): Promise<string[]> {
    const files = await Promise.all(
      names.map(async (name) => {
        const file = path.join(this.#sessions, name);
        const info = await stat(file).catch(() => null);
        return { file, time: info?.mtimeMs ?? 0 };
      }),
    );
    files.sort((a, b) => b.time - a.time);
    return files.map(({ file }) => file);
  }

  /** 覚えているすべてのセッションの場所。新しいものを先に並べる。 */
  async sessionDirectories(): Promise<string[]> {
    const names = await readdir(this.#sessions).catch(() => []);
    const files = await this.#sessionFiles(
      names.filter((name) => name.endsWith(".json")),
    );
    const directories = await Promise.all(files.map(readDirectory));
    return directories.filter((directory) => directory !== null);
  }

  async #prune(): Promise<void> {
    const names = await readdir(this.#sessions);
    if (names.length <= MAX_SESSIONS) return;
    const files = await this.#sessionFiles(names);
    // ほかのプロセスが先に消していてもよい
    for (const file of files.slice(MAX_SESSIONS))
      await unlink(file).catch(() => {});
  }

  async recent(): Promise<string[]> {
    const value = await readJson(this.#recent);
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  }

  /** 開いたリポジトリを、最近のものの先頭に置く。 */
  addRecent(repository: string): Promise<void> {
    const next = this.#writing.then(async () => {
      const known = await this.recent();
      if (known[0] === repository) return;
      const list = [repository, ...known.filter((item) => item !== repository)];
      await writeAtomically(
        this.#recent,
        JSON.stringify(list.slice(0, MAX_RECENT)),
      );
    });
    this.#writing = next.catch(() => {});
    return next;
  }
}
