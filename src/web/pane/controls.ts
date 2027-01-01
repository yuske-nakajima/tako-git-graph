import type { RepositoryChoice } from "../../messages.js";
import type { App } from "./app.js";
import { request } from "./request.js";
import { Toolbar } from "./toolbar.js";
import { go } from "./travel.js";
import { filterBy, pickRef } from "./view.js";

/** 上の欄の操作を、画面の動きにつなぐ。 */
export function createToolbar(app: App): Toolbar {
  const run = (action: Promise<unknown>) =>
    void action.catch((error) => app.fail(error));
  return new Toolbar({
    loadChoices: () =>
      request<RepositoryChoice[]>("/choices", {
        session: app.session.id,
        directory: app.session.directory,
        repository: app.model.repository,
      }),
    onRepository: (path) =>
      void app.open(path).catch((error) => {
        app.fail(error);
        app.showRepositories();
      }),
    onFilter: (filter) => run(filterBy(app, filter, true)),
    onRef: (ref) => run(pickRef(app, ref)),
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
