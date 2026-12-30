import { CHANGES_ID } from "../../messages.js";
import { messages } from "../language.js";
import type { Model } from "./model.js";

/** 並べているコミットの数。 */
export function statusText(model: Model): string {
  const { info, rows, filtering, truncated, done } = model;
  if (!info) return "";
  const count = rows.commits.length - (rows.indexOf(CHANGES_ID) >= 0 ? 1 : 0);
  return [
    filtering ? messages.found(count, truncated) : messages.loaded(count, done),
    info.shallow ? messages.shallow : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 並べるコミットがないときの説明。 */
export function emptyText({ info, filtering }: Model): string {
  if (!info) return messages.noRepository;
  return filtering ? messages.noMatches : messages.noCommits;
}
