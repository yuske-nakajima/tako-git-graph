import { columnsAround } from "../../layout.js";
import { CHANGES_ID, type GraphCommit, type GraphRef } from "../../messages.js";
import { dateText, messages } from "../language.js";
import type { Camera } from "./camera.js";
import { element } from "./dom.js";
import type { Model } from "./model.js";

/** 画面の外に、余分に作っておく行の数。 */
const MARGIN = 3;
/** 文字の始まりを、前後のこの行数の線に合わせる。1 行ごとにがたつかせない。 */
const NEIGHBORS = 4;
/** これより低い行には、文字を出さない。 */
const MIN_TEXT_HEIGHT = 15;

export const rowId = (id: string) => `row-${id}`;

const KINDS = {
  branch: messages.branches,
  remote: messages.remotes,
  tag: messages.tags,
};

/** コミットの文字の一覧。見えている行だけを、グラフと同じカメラで置く。 */
export class RowList {
  readonly #elements = new Map<string, HTMLElement>();
  #refs = new Map<string, GraphRef[]>();

  constructor(
    private readonly list: HTMLElement,
    private readonly camera: Camera,
    private readonly model: Model,
  ) {}

  /** 中身が変わったので、すべての行を作り直す。 */
  reset(): void {
    this.#elements.clear();
    this.list.replaceChildren();
    this.#refs = new Map();
    for (const ref of this.model.info?.refs ?? []) {
      const known = this.#refs.get(ref.commit);
      if (known) known.push(ref);
      else this.#refs.set(ref.commit, [ref]);
    }
  }

  #badges(id: string): HTMLElement[] {
    const { head } = this.model.info ?? {};
    const badges: HTMLElement[] = [];
    const add = (kind: string, name: string, title: string) => {
      const badge = element("span", { className: "badge", title }, name);
      badge.dataset.kind = kind;
      badges.push(badge);
    };
    if (head?.commit === id)
      add("head", head.branch ? `HEAD → ${head.branch}` : "HEAD", "HEAD");
    for (const { kind, name } of this.#refs.get(id) ?? [])
      if (!(kind === "branch" && name === head?.branch))
        add(kind, name, `${KINDS[kind]}: ${name}`);
    return badges;
  }

  #create(commit: GraphCommit): HTMLElement {
    const isChanges = commit.id === CHANGES_ID;
    const row = element(
      "div",
      {},
      ...this.#badges(commit.id),
      element(
        "span",
        { className: "subject" },
        isChanges
          ? messages.changes(this.model.info?.changes ?? 0)
          : commit.subject,
      ),
      element("span", { className: "author" }, commit.author),
      !isChanges && element("time", {}, dateText(commit.time)),
    );
    row.id = rowId(commit.id);
    row.dataset.id = commit.id;
    row.setAttribute("role", "option");
    if (isChanges) row.dataset.changes = "";
    return row;
  }

  render(isSelected: (row: number) => boolean, active: string | null): void {
    const { camera, model } = this;
    const { commits } = model.rows;
    const height = camera.rowHeight;
    this.list.classList.toggle("compact", height < MIN_TEXT_HEIGHT);
    const { first, last } = camera.visible();
    const wanted = new Set<string>();
    const start = Math.max(0, first - MARGIN);
    const end = Math.min(commits.length - 1, last + MARGIN);
    for (let index = start; index <= end; index += 1) {
      const commit = commits[index];
      if (!commit) continue;
      wanted.add(commit.id);
      let row = this.#elements.get(commit.id);
      if (!row) {
        row = this.#create(commit);
        this.#elements.set(commit.id, row);
        // 読み上げが並びの順にたどれるよう、次の行の前に入れる
        const after = commits
          .slice(index + 1, end + 1)
          .map(({ id }) => this.#elements.get(id))
          .find((item) => item?.isConnected);
        this.list.insertBefore(row, after ?? null);
      }
      row.style.transform = `translateY(${camera.top(index)}px)`;
      row.style.height = `${height}px`;
      const columns = columnsAround(model.rows.graph.rows, index, NEIGHBORS);
      row.style.paddingLeft = `${camera.indent(columns)}px`;
      row.setAttribute("aria-selected", String(isSelected(index)));
      row.setAttribute("aria-posinset", String(index + 1));
      row.setAttribute(
        "aria-setsize",
        String(model.done ? commits.length : -1),
      );
    }
    for (const [id, row] of this.#elements)
      if (!wanted.has(id)) {
        row.remove();
        this.#elements.delete(id);
      }
    if (active && this.#elements.has(active))
      this.list.setAttribute("aria-activedescendant", rowId(active));
    else this.list.removeAttribute("aria-activedescendant");
  }
}
