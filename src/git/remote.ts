import { gitText } from "./run.js";

/** GitHub のリモートの URL から、ブラウザーで開く場所を作る。認証情報は含めない。 */
export function webOf(remote: string): string | null {
  const [, owner, name] =
    /^(?:(?:https?|git):\/\/(?:[^@/]*@)?(?:www\.)?github\.com\/|ssh:\/\/(?:[^@/]*@)?(?:github\.com(?::\d+)?|ssh\.github\.com:443)\/|(?:[^@/:]+@)?github\.com:\/?)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(
      remote.trim(),
    ) ?? [];
  return owner && name ? `https://github.com/${owner}/${name}` : null;
}

/** origin が GitHub なら、その場所。 */
export async function readWeb(directory: string): Promise<string | null> {
  const remote = await gitText(directory, ["remote", "get-url", "origin"], {
    allow: [2, 128],
  });
  return webOf(remote);
}
