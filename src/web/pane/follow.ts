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

/** tako:init から、開いているセッションを読む。 */
export function readSession(message: {
  sessionId: string | null;
  sessionCwd?: unknown;
}): Session {
  const { sessionId, sessionCwd } = message;
  return {
    id: sessionId,
    directory: typeof sessionCwd === "string" ? sessionCwd : null,
  };
}

const wait = (time: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, time));

/** セッションの場所にあるリポジトリを開く。 */
export async function followSession(app: App, session: Session): Promise<void> {
  app.session = session;
  const { id } = session;
  const { openings } = app;
  for (let count = 0; count <= RETRIES; count += 1) {
    await app.listRepositories();
    if (app.session.id !== id) return;
    if (app.repositories.directory || !id) break;
    await wait(RETRY_MS);
    // 待つ間に、利用者が別のリポジトリを選んだ
    if (app.session.id !== id || app.openings !== openings) return;
  }
  if (app.openings !== openings) return;
  const { current, repositories } = app.repositories;
  const place = current ?? repositories[0]?.path;
  if (place) await app.open(place, true);
}
