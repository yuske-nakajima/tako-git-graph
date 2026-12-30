import type { App } from "./app.js";
import { Toolbar } from "./toolbar.js";
import { go } from "./travel.js";

/** 上の欄の操作を、画面の動きにつなぐ。 */
export function createToolbar(app: App): Toolbar {
  const run = (action: Promise<unknown>) =>
    void action.catch((error) => app.fail(error));
  return new Toolbar({
    onRepository: (path) =>
      void app.open(path).catch((error) => {
        app.fail(error);
        app.showRepositories();
      }),
    onFilter: (filter) => run(app.filter(filter, true, true)),
    onJump: (id) => run(go(app, id)),
    onHead: () => {
      const head = app.model.info?.head.commit;
      if (head) run(go(app, head));
    },
    onZoom: (factor) => {
      const { camera } = app.graph;
      camera.zoomAt(factor, 0, camera.height / 2);
    },
  });
}
