import type { App } from "./app.js";

/** セッションの場所が届くまで待つ間隔と、待つ回数。 */
const RETRY_MS = 1000;
const RETRIES = 10;

/** tako で開いているセッション。 */
export interface Session {
  id: string | null;
  /** 作業ディレクトリ。tako が渡さなければ null で、サーバーが覚えている場所を使う。 */
  directory: string | null;
}

/** tako:init のうち、セッションの追従に使う部分。 */
interface SessionMessage {
  sessionId: string | null;
  sessionCwd?: unknown;
}

const wait = (time: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, time));

/** tako で開いているセッションの、場所にあるリポジトリを開く。 */
export class Follower {
  /** 画面の準備が済んだか。済むまでは、届いたセッションを覚えるだけにする。 */
  started = false;
  readonly #app: App;
  #turn = 0;
  /** 追従が最後に開いたときの app.openings。違えば、利用者か URL がほかの場所を選んでいる。 */
  #openings: number | null = null;

  constructor(app: App) {
    this.#app = app;
  }

  async receive({ sessionId: id, sessionCwd }: SessionMessage): Promise<void> {
    const app = this.#app;
    const directory = typeof sessionCwd === "string" ? sessionCwd : null;
    const same = id === app.session.id;
    // 場所のない知らせで、わかっている場所を消さない
    if (same && (directory === null || directory === app.session.directory))
      return;
    app.session = { id, directory };
    if (!this.started) return;
    if (same && app.openings !== this.#openings) await app.listRepositories();
    else await this.follow();
  }

  async follow(): Promise<void> {
    const app = this.#app;
    const turn = ++this.#turn;
    const { openings } = app;
    this.#openings = openings;
    const stale = () => turn !== this.#turn || app.openings !== openings;
    for (let count = 0; count <= RETRIES; count += 1) {
      await app.listRepositories();
      if (stale()) return;
      if (app.repositories.directory || !app.session.id) break;
      await wait(RETRY_MS);
      if (stale()) return;
    }
    const { current, repositories } = app.repositories;
    const place = current ?? repositories[0]?.path;
    if (!place) return;
    const opening = app.open(place, true);
    this.#openings = app.openings;
    await opening;
  }
}
