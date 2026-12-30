import {
  listenTakoInit,
  listenTakoLocation,
} from "@yuske-nakajima/tako-plugin-kit";
import { isJapanese } from "../language.js";
import { App } from "./app.js";
import { need } from "./dom.js";
import { listenKeys } from "./keys.js";
import { readLocation } from "./location.js";
import { listenPoint } from "./point.js";
import { createRestore } from "./restore.js";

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
  const { openings } = app;
  for (let count = 0; count <= RETRIES; count += 1) {
    await app.listRepositories();
    if (app.session !== session) return;
    if (app.repositories.directory || !session) break;
    await wait(RETRY_MS);
    // 待つ間に、利用者が別のリポジトリを選んだ
    if (app.session !== session || app.openings !== openings) return;
  }
  if (app.openings !== openings) return;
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

const restore = createRestore(app);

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
