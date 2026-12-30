import type { ChangedFile, FileDiff, FileList } from "../../messages.js";
import { messages } from "../language.js";
import type { Sides } from "./copies.js";
import { renderDiff } from "./diff.js";
import { button, element } from "./dom.js";
import { reasonOf, request } from "./request.js";

const LETTERS: Record<ChangedFile["status"], string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  copied: "C",
  "type-changed": "T",
  unmerged: "U",
  untracked: "?",
};

/** 変えたファイルの一覧。押すと、その下に diff を開く。 */
export class Files {
  readonly #rows = new Map<string, HTMLDetailsElement>();
  readonly #files = new Map<HTMLElement, ChangedFile>();
  readonly element: HTMLElement;
  readonly #list: string;
  readonly #missing: boolean;
  /** 読んだ diff。中身が変わったかを比べるために使う。 */
  readonly #diffs = new Map<string, string>();

  /** @param parent query に始まりがないときに、比べている親 */
  constructor(
    list: FileList,
    private readonly query: Record<string, string>,
    opened: ReadonlySet<string>,
    private readonly parent: string | null = null,
  ) {
    const { files, total, missing } = list;
    this.#list = JSON.stringify(list);
    this.#missing = missing;
    this.element = element(
      "section",
      {},
      element("h3", {}, messages.files(total)),
      ...files.map((file) => this.#row(file)),
      files.length < total &&
        element(
          "p",
          { className: "hint" },
          messages.moreFiles(files.length, total),
        ),
      missing && element("p", { className: "hint" }, messages.missing),
    );
    for (const path of opened) void this.open(path);
  }

  #row(file: ChangedFile): HTMLElement {
    const status = element(
      "span",
      { className: "status", title: messages.statuses[file.status] },
      LETTERS[file.status],
    );
    status.dataset.status = file.status;
    const counts =
      file.added === null
        ? file.status === "untracked" || this.#missing
          ? null
          : element("span", { className: "hint" }, messages.binary)
        : element(
            "span",
            { className: "counts" },
            element("ins", {}, `+${file.added}`),
            element("del", {}, `−${file.removed}`),
          );
    const row = element(
      "details",
      {},
      element(
        "summary",
        {},
        status,
        element(
          "span",
          { className: "path" },
          file.from ? `${file.from} → ${file.path}` : file.path,
        ),
        counts,
        // 押したことは、詳細の欄でまとめて受ける
        button("⧉", () => {}, {
          className: "copy-file",
          name: messages.copyMenu,
        }),
      ),
    );
    row.addEventListener("toggle", () => {
      if (row.open) void this.open(file.path);
    });
    this.#rows.set(file.path, row);
    this.#files.set(row, file);
    return row;
  }

  get sides(): Sides {
    return { old: this.query.from ?? this.parent, new: this.query.to ?? null };
  }

  /** 要素を含むファイル。 */
  fileOf(target: Element): ChangedFile | null {
    const row = target.closest<HTMLElement>("details");
    return (row && this.#files.get(row)) ?? null;
  }

  readonly #loads = new Map<string, Promise<void>>();

  /** @returns 開いたファイルの要素。一覧になければ null */
  async open(path: string): Promise<HTMLElement | null> {
    const row = this.#rows.get(path);
    if (!row) return null;
    row.open = true;
    let load = this.#loads.get(path);
    if (!load) {
      const isCurrent = () => this.#loads.get(path) === load;
      load = this.#load(path, row, isCurrent);
      this.#loads.set(path, load);
    }
    await load;
    return row;
  }

  async #load(
    path: string,
    row: HTMLElement,
    isCurrent: () => boolean,
  ): Promise<void> {
    row.querySelector(".failed")?.remove();
    try {
      const diff = await request<FileDiff>("/diff", { ...this.query, path });
      if (!isCurrent()) return;
      this.#diffs.set(path, JSON.stringify(diff));
      row.append(renderDiff(path, diff));
    } catch (error) {
      if (!isCurrent()) return;
      // 開き直したときに、読み直せるようにする
      this.#loads.delete(path);
      row.append(element("p", { className: "hint failed" }, reasonOf(error)));
    }
  }

  /** 閉じているファイルの diff を捨て、開き直したときに読み直す。 */
  forgetClosed(): void {
    for (const [path, row] of this.#rows) {
      if (row.open) continue;
      this.#loads.delete(path);
      this.#diffs.delete(path);
      for (const old of row.querySelectorAll(":scope > :not(summary)"))
        old.remove();
    }
  }

  /** ほかの一覧で開いているファイルを、こちらでも開く。 */
  async openSame({ opened }: Files): Promise<void> {
    for (const [path, row] of this.#rows)
      if (!opened.has(path)) row.open = false;
    await Promise.all([...opened].map((path) => this.open(path)));
  }

  /** 一覧も、開いている diff も同じか。 */
  equals(other: Files): boolean {
    return (
      this.#list === other.#list &&
      [...this.opened, ...other.opened].every((path) => {
        const diff = this.#diffs.get(path);
        return diff !== undefined && diff === other.#diffs.get(path);
      })
    );
  }

  get opened(): Set<string> {
    return new Set(
      [...this.#rows].filter(([, row]) => row.open).map(([path]) => path),
    );
  }
}
