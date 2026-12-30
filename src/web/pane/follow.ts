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
  #following: Promise<void> = Promise.resolve();
  /** 追従を始めたときの app.openings。 */
  #since = 0;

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
    if (same && (await app.hasChosen(this.#since)))
      await app.listRepositories();
    else await this.follow();
  }

  /** 途中でやり直しになったら、新しいほうが終わるまで待つ。 */
  async follow(): Promise<void> {
    let following = this.#run();
    this.#following = following;
    await following;
    while (following !== this.#following) {
      following = this.#following;
      await following;
    }
  }

  async #run(): Promise<void> {
    const app = this.#app;
    const turn = ++this.#turn;
    const since = app.openings;
    this.#since = since;
    const isStale = async () =>
      (await app.hasChosen(since)) || turn !== this.#turn;
    for (let count = 0; count <= RETRIES; count += 1) {
      await app.listRepositories();
      if (await isStale()) return;
      if (app.repositories.directory || !app.session.id) break;
      await wait(RETRY_MS);
      if (await isStale()) return;
    }
    const { current, repositories } = app.repositories;
    const place = current ?? repositories[0]?.path;
    if (place) await app.follow(place);
  }
}
