import os from "node:os";
import path from "node:path";
import { DATA_DIRECTORY_ENV } from "@yuske-nakajima/tako-plugin-kit/runtime";

/**
 * tako が場所を渡すのはサーバーだけなので、MCP は、tako と同じ決め方で探す。
 * tako は、起動情報のファイルと同じディレクトリーの data に置く。
 */
export function dataDirectory(env = process.env): string {
  if (env[DATA_DIRECTORY_ENV]) return env[DATA_DIRECTORY_ENV];
  const runtime = env.TAKO_RUNTIME_FILE
    ? path.resolve(env.TAKO_RUNTIME_FILE)
    : path.join(os.homedir(), ".tako/server.json");
  return path.join(path.dirname(runtime), "data/git-graph");
}
