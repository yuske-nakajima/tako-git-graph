import { createServer } from "node:http";
import { createPluginRuntime } from "@yuske-nakajima/tako-plugin-kit/runtime";
import { dataDirectory } from "./data-directory.js";
import { History } from "./git/log.js";
import { createHandler } from "./handler.js";
import { readWebFiles, VERSION } from "./package-info.js";
import { Places } from "./places.js";
import { Watcher } from "./watch.js";

/** 右のペインの画面と、リポジトリの中身を返すサーバーを動かす。 */
export async function startServer(): Promise<void> {
  const runtime = createPluginRuntime({ version: VERSION });
  const places = new Places(dataDirectory());
  const handle = createHandler({
    web: await readWebFiles(),
    history: new History(),
    places,
    watcher: new Watcher(),
  });
  const server = createServer((request, response) => {
    if (runtime.handleHealth(request, response)) return;
    const received = runtime.handleEvents(request, response, async (event) => {
      if (event.kind === "session" && event.event !== "ended")
        await places
          .setSession(event.sessionId, event.cwd)
          .catch(console.error);
    });
    if (!received) void handle(request, response);
  });
  await runtime.listen(server);
}
