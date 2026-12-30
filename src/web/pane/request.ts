import { messages } from "../language.js";

/** サーバーから読む。値のない項目は送らない。 */
export async function request<T>(
  path: string,
  query: Record<string, string | number | null | undefined> = {},
  init: RequestInit = {},
): Promise<T> {
  const parameters = new URLSearchParams();
  for (const [name, value] of Object.entries(query))
    if (value !== null && value !== undefined && value !== "")
      parameters.set(name, String(value));
  const response = await fetch(`${path}?${parameters}`, init);
  const value = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(value.message), { code: value.code });
  return value as T;
}

export const codeOf = (error: unknown) =>
  (error as { code?: string } | null)?.code;

export function reasonOf(error: unknown): string {
  switch (codeOf(error)) {
    case "not-repository":
      return messages.notRepository;
    case "not-found":
      return messages.notFound;
    case "invalid":
      return messages.invalid;
    case "missing":
      return messages.missing;
    case "no-git":
      return messages.noGit;
    default:
      return messages.failed;
  }
}
