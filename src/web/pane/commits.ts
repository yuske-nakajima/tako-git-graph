import { GraphLayout } from "../../layout.js";
import type { GraphCommit } from "../../messages.js";

/** 画面に並べるコミット。 */
export class Rows {
  readonly commits: GraphCommit[] = [];
  readonly graph = new GraphLayout();
  readonly #positions = new Map<string, number>();

  constructor(commits: readonly GraphCommit[] = []) {
    this.append(commits);
  }

  append(commits: readonly GraphCommit[]): void {
    for (const commit of commits) {
      this.#positions.set(commit.id, this.commits.length);
      this.commits.push(commit);
    }
    this.graph.add(commits);
  }

  /** @returns なければ -1 */
  indexOf(id: string): number {
    return this.#positions.get(id) ?? -1;
  }
}
