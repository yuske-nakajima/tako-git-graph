import {
  listenTakoInit,
  listenTakoLocation,
} from "@yuske-nakajima/tako-plugin-kit";
import { isJapanese } from "../language.js";
import { App } from "./app.js";
import { need } from "./dom.js";
import { Follower } from "./follow.js";
import { listenKeys } from "./keys.js";
import { readLocation } from "./location.js";
import { listenPoint } from "./point.js";
import { createRestore } from "./restore.js";

/** 最初の知らせを待つ時間。この仕組みのない版の tako は答えない。 */
const ANSWER_MS = 1000;

document.documentElement.lang = isJapanese ? "ja" : "en";
const app = new App();
const follower = new Follower(app);
listenKeys(need("list"), app);

const wait = (time: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, time));

let hasInit: () => void;
const init = new Promise<void>((resolve) => {
  hasInit = resolve;
});
let hasLocation: () => void;
const located = new Promise<void>((resolve) => {
  hasLocation = resolve;
});
let first: string | null = null;

const restore = createRestore(app);

listenTakoInit((message) => {
  const { theme, reducedMotion } = message;
  document.documentElement.dataset.theme = theme;
  app.graph.reducedMotion = reducedMotion;
  app.graph.readColors();
  hasInit();
  void follower.receive(message).catch((error) => app.fail(error));
});
listenTakoLocation((text) => {
  if (follower.started) {
    void restore(text).catch((error) => app.fail(error));
    return;
  }
  first = text;
  hasLocation();
});

async function start(): Promise<void> {
  if (window.parent !== window)
    await Promise.race([Promise.all([init, located]), wait(ANSWER_MS)]);
  follower.started = true;
  if (readLocation(first).repository) {
    await app.listRepositories();
    await restore(first);
  }
  if (!app.model.repository) await follower.follow();
}

const ready = start().catch((error) => app.fail(error));
listenPoint(app, ready);
