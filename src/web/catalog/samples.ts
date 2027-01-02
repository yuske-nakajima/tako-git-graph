import type { ChangedFile } from "../../messages.js";
import { renderDiff } from "../pane/diff.js";
import { button, element } from "../pane/dom.js";
import { Files } from "../pane/files.js";
import { copyAndTell, showCopyMenu } from "../pane/menu.js";
import { Picker } from "../pane/picker.js";
import { markOf, selectionOf } from "../pane/reference.js";

export interface Sample {
  name: string;
  create: () => HTMLElement;
}

const ID = "a1b2c3d4".repeat(5);
const PLACE = { repository: "/srv/projects/example", id: ID, from: null };
const PATCH = `@@ -1,3 +1,3 @@
 const port = 4000;
-const host = "localhost";
+const host = "127.0.0.1";
 listen(port, host);
`;
const FILES: ChangedFile[] = (
  ["added", "modified", "deleted", "unmerged"] as const
).map((status) => ({
  path: `src/${status}.ts`,
  from: null,
  status,
  added: 12,
  removed: 3,
}));

const withId = (id: string, ...children: HTMLElement[]) => {
  const created = element("div", {}, ...children);
  created.id = id;
  return created;
};

function row(subject: string, selected: boolean, badges: [string, string][]) {
  const created = element(
    "div",
    {},
    ...badges.map(([kind, name]) => {
      const badge = element("span", { className: "badge" }, name);
      badge.dataset.kind = kind;
      return badge;
    }),
    element("span", { className: "subject" }, subject),
    element("span", { className: "author" }, "Alice"),
    element("time", {}, "2026-01-02 10:00"),
  );
  created.setAttribute("role", "option");
  created.setAttribute("aria-selected", String(selected));
  return created;
}

/** 画面の部品の見本。 */
export const SAMPLES: Sample[] = [
  {
    name: "Buttons",
    create: () => {
      const disabled = button("Disabled", () => {});
      disabled.disabled = true;
      return element(
        "div",
        { className: "group" },
        button("HEAD", () => {}),
        button("＋", () => {}),
        disabled,
      );
    },
  },
  {
    name: "Fields",
    create: () => {
      const search = element("input");
      search.type = "search";
      search.placeholder = "Message, author, or hash";
      const choice = element(
        "select",
        {},
        element("option", {}, "1: a1b2c3d4"),
      );
      return element("div", { className: "group" }, search, choice);
    },
  },
  {
    name: "Picker",
    create: () => {
      const picker = new Picker({
        load: async () => [
          {
            path: PLACE.repository,
            name: "example",
            branch: "main",
            worktree: false,
            group: "session",
          },
        ],
        onPick: () => {},
      });
      picker.show("example", PLACE.repository);
      return picker.element;
    },
  },
  {
    name: "Rows",
    create: () =>
      withId(
        "list",
        row("feat: add the graph", true, [
          ["head", "HEAD → main"],
          ["tag", "v1.0.0"],
        ]),
        row("fix: keep the place", false, [
          ["branch", "feat/search"],
          ["remote", "origin/main"],
        ]),
      ),
  },
  {
    name: "Lane colors",
    create: () =>
      element(
        "div",
        { className: "group" },
        ...Array.from({ length: 8 }, (_, lane) => {
          const swatch = element("div", { className: "swatch" });
          swatch.style.background = `var(--lane-${lane})`;
          return swatch;
        }),
      ),
  },
  {
    name: "Changed files and diff",
    create: () => {
      const files = new Files(
        { files: FILES, total: FILES.length, missing: false },
        {},
        new Set(),
      );
      const diff = { patch: PATCH, truncated: false };
      return withId("detail", files.element, renderDiff("src/server.ts", diff));
    },
  },
  {
    name: "Copy menu",
    create: () => {
      const open: HTMLButtonElement = button("▾", () => {
        const { left, bottom } = open.getBoundingClientRect();
        const mark = markOf(
          selectionOf(PLACE, { text: "feat: add the graph" }),
        );
        showCopyMenu(
          [
            [{ label: "For Claude", text: mark }],
            [{ label: "Hash", text: ID }],
          ],
          { x: left, y: bottom },
        );
      });
      return element(
        "div",
        { className: "group" },
        open,
        button("Copy hash", () => void copyAndTell(ID)),
      );
    },
  },
  {
    name: "Notice",
    create: () =>
      withId(
        "notice",
        element("span", {}, "Could not read the repository."),
        button("×", () => {}),
      ),
  },
];
