import {
  listenTakoInit,
  listenTakoLocation,
} from "@yuske-nakajima/tako-plugin-kit";
import { CHANGES_ID } from "../../messages.js";
import { isJapanese, messages } from "../language.js";
import { App } from "./app.js";
import { need } from "./dom.js";
import { listenKeys } from "./keys.js";
import { readLocation } from "./location.js";
import { listenPoint } from "./point.js";

/** 最初の知らせを待つ時間。この仕組みのない版の tako は答えない。 */
const ANSWER_MS = 1000;
/** セッションの場所は、画面より遅れて届くことがある。 */
const RETRY_MS = 1000;
const RETRIES = 10;

document.documentElement.lang = isJapanese ? "ja" : "en";
const app = new App();
listenKeys(need("list"), app);

const wait = (time: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, time));

/** セッションの場所にあるリポジトリを開く。 */
async function followSession(session: string | null): Promise<void> {
  app.session = session;
  for (let count = 0; count <= RETRIES; count += 1) {
    await app.listRepositories();
    if (app.session !== session) return;
    if (app.repositories.directory || !session) break;
    await wait(RETRY_MS);
    if (app.session !== session) return;
  }
  const { current, repositories } = app.repositories;
  const place = current ?? repositories[0]?.path;
  if (place) await app.open(place, true);
}

let hasInit: () => void;
const init = new Promise<void>((resolve) => {
  hasInit = resolve;
});
let hasLocation: () => void;
const located = new Promise<void>((resolve) => {
  hasLocation = resolve;
});
let first: string | null = null;
let started = false;

/** URL に書かれた場所を開く。リポジトリは、一覧にあるものだけを開く。 */
async function restore(text: string | null): Promise<void> {
  const location = readLocation(text);
  app.isRestoring = true;
  try {
    const { repository, commit, from, ...filter } = location;
    if (repository) {
      if (!app.repositories.repositories.some((r) => r.path === repository)) {
        app.notify(`${messages.unlisted} ${repository}`);
        return;
      }
      await app.open(repository);
    }
    const { text: now, path } = app.model.filter;
    if (now !== filter.text || path !== filter.path) await app.filter(filter);
    const isShown = async (id: string) =>
      id === CHANGES_ID
        ? app.model.rows.indexOf(id) >= 0
        : app.model.rows.indexOf(id) >= 0 || (await app.load(id));
    if (!commit) app.select(null);
    else if (await isShown(commit)) {
      app.select({
        id: commit,
        from: from && (await isShown(from)) ? from : null,
      });
      await app.graph.reveal(commit);
    }
  } finally {
    app.isRestoring = false;
  }
}

listenTakoInit(({ theme, reducedMotion, sessionId }) => {
  document.documentElement.dataset.theme = theme;
  app.graph.reducedMotion = reducedMotion;
  app.graph.readColors();
  hasInit();
  if (started && sessionId !== app.session)
    void followSession(sessionId).catch((error) => app.fail(error));
  else app.session = sessionId;
});
listenTakoLocation((text) => {
  if (started) {
    void restore(text).catch((error) => app.fail(error));
    return;
  }
  first = text;
  hasLocation();
});

async function start(): Promise<void> {
  if (window.parent !== window)
    await Promise.race([Promise.all([init, located]), wait(ANSWER_MS)]);
  started = true;
  if (readLocation(first).repository) {
    await app.listRepositories();
    await restore(first);
  }
  if (!app.model.repository) await followSession(app.session);
}

const ready = start().catch((error) => app.fail(error));
listenPoint(app, ready);
