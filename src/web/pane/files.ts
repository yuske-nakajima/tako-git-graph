import type { ChangedFile, FileDiff, FileList } from "../../messages.js";
import { messages } from "../language.js";
import { renderDiff } from "./diff.js";
import { element } from "./dom.js";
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
  readonly element: HTMLElement;
  readonly #list: string;
  readonly #missing: boolean;
  /** 読んだ diff。中身が変わったかを比べるために使う。 */
  readonly #diffs = new Map<string, string>();

  constructor(
    list: FileList,
    private readonly query: Record<string, string>,
    opened: ReadonlySet<string>,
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
      ),
    );
    row.addEventListener("toggle", () => {
      if (row.open) void this.open(file.path);
    });
    this.#rows.set(file.path, row);
    return row;
  }

  readonly #loads = new Map<string, Promise<void>>();

  /** @returns 開いたファイルの要素。一覧になければ null */
  async open(path: string): Promise<HTMLElement | null> {
    const row = this.#rows.get(path);
    if (!row) return null;
    row.open = true;
    let load = this.#loads.get(path);
    if (!load) {
      load = this.#load(path, row);
      this.#loads.set(path, load);
    }
    await load;
    return row;
  }

  async #load(path: string, row: HTMLElement): Promise<void> {
    row.querySelector(".failed")?.remove();
    try {
      const diff = await request<FileDiff>("/diff", { ...this.query, path });
      this.#diffs.set(path, JSON.stringify(diff));
      row.append(renderDiff(path, diff));
    } catch (error) {
      // 開き直したときに、読み直せるようにする
      this.#loads.delete(path);
      row.append(element("p", { className: "hint failed" }, reasonOf(error)));
    }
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
