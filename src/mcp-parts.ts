import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { FileList } from "./messages.js";

/** 1 度に返す件数。 */
export const MAX_LISTED = 200;

export const repository = z
  .string()
  .optional()
  .describe(
    "Absolute path inside the repository. Defaults to the session's working directory",
  );
export const revision = z.string().min(1).max(1000);

/** 誤りは、エージェントが直せるよう理由を返す。 */
export async function run(
  action: () => Promise<object>,
): Promise<CallToolResult> {
  try {
    return {
      content: [{ type: "text", text: JSON.stringify(await action()) }],
    };
  } catch (error) {
    return {
      isError: true,
      content: [{ type: "text", text: (error as Error).message }],
    };
  }
}

/** 壊れたコミットは、表せない日時を持つことがある。 */
export function isoDate(time: number): string | null {
  const date = new Date(time * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export const withDate = <T extends { time: number }>({ time, ...rest }: T) => ({
  ...rest,
  date: isoDate(time),
});

export const brief = <T extends FileList>(list: T): T => ({
  ...list,
  files: list.files.slice(0, MAX_LISTED),
});
