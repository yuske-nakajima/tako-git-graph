import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";
import path from "node:path";
import type { Change } from "./changes.js";
import { gitText, runGit } from "./run.js";

/** Git LFS が、中身の代わりにコミットする文。 */
const POINTER =
  /^version https:\/\/git-lfs\.github\.com\/spec\/v1\n[\s\S]*?oid sha256:([0-9a-f]{64})\nsize (\d+)\n/;
const MAX_POINTER_BYTES = 1024;
const MAX_HASHES = 1000;

/** 大きなファイルを、変化を調べるたびに読み直さないための控え。 */
const hashes = new Map<string, string>();

async function hashOf(
  file: string,
  { mtimeMs, size }: { mtimeMs: number; size: number },
): Promise<string> {
  const key = `${file}\0${mtimeMs}\0${size}`;
  const known = hashes.get(key);
  if (known) return known;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const value = hash.digest("hex");
  hashes.set(key, value);
  for (const old of [...hashes.keys()].slice(0, -MAX_HASHES))
    hashes.delete(old);
  return value;
}

/** フィルターの付いたファイル。 */
async function filtered(
  directory: string,
  paths: string[],
): Promise<Set<string>> {
  const fields = (
    await gitText(directory, ["check-attr", "-z", "--stdin", "filter"], {
      input: paths.map((file) => `${file}\0`).join(""),
    })
  ).split("\0");
  const found = new Set<string>();
  for (let at = 0; at + 2 < fields.length; at += 3)
    if (!["unspecified", "unset", "set"].includes(fields[at + 2] ?? ""))
      found.add(fields[at] ?? "");
  return found;
}

/** ハッシュごとの、LFS の文が指す中身。LFS の文でないものは入らない。 */
async function readPointers(
  directory: string,
  blobs: string[],
): Promise<Map<string, { oid: string; size: number }>> {
  const input = (ids: string[]) => ids.map((id) => `${id}\n`).join("");
  const sizes = await gitText(directory, ["cat-file", "--batch-check"], {
    input: input(blobs),
  });
  const small = sizes.split("\n").flatMap((line) => {
    const [id = "", type, size] = line.split(" ");
    return type === "blob" && Number(size) <= MAX_POINTER_BYTES ? [id] : [];
  });
  const found = new Map<string, { oid: string; size: number }>();
  if (small.length === 0) return found;
  const { stdout } = await runGit(directory, ["cat-file", "--batch"], {
    input: input(small),
  });
  for (let at = 0; at < stdout.length; ) {
    const end = stdout.indexOf("\n", at);
    if (end < 0) break;
    const [id = "", , length] = stdout.toString("latin1", at, end).split(" ");
    const next = end + 1 + Number(length);
    if (!Number.isFinite(next)) break;
    const [, oid, size] =
      POINTER.exec(stdout.toString("latin1", end + 1, next)) ?? [];
    if (oid) found.set(id, { oid, size: Number(size) });
    at = next + 1;
  }
  return found;
}

/**
 * Git LFS のファイルのうち、中身がコミットしたものと同じものを、変更から除く。
 * フィルターを動かさない git は、日時が違うだけのファイルも、LFS の文と違うとみなす。
 */
export async function dropUntouched(
  directory: string,
  changes: Change[],
): Promise<Change[]> {
  const suspects = changes.filter(({ code, blob }) => code[1] === "M" && blob);
  if (suspects.length === 0) return changes;
  const names = await filtered(
    directory,
    suspects.map(({ path: file }) => file),
  );
  const targets = suspects.filter(({ path: file }) => names.has(file));
  if (targets.length === 0) return changes;
  const pointers = await readPointers(directory, [
    ...new Set(targets.map(({ blob }) => blob ?? "")),
  ]);
  const same = new Set<Change>();
  for (const change of targets) {
    const pointer = pointers.get(change.blob ?? "");
    if (!pointer) continue;
    const place = path.join(directory, change.path);
    const info = await lstat(place).catch(() => null);
    if (!info?.isFile() || info.size !== pointer.size) continue;
    const hash = await hashOf(place, info).catch(() => null);
    if (hash === pointer.oid) same.add(change);
  }
  return changes.flatMap((change) => {
    if (!same.has(change)) return [change];
    const code = `${change.code[0]} `;
    return code === "  " ? [] : [{ ...change, code }];
  });
}
