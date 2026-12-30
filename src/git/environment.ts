/**
 * リポジトリの設定が動かせるコマンドを止める設定。
 * 引数でなく環境変数で渡すと、名前に `=` を含む設定も上書きできる。
 */
const SAFE_CONFIG: [string, string][] = [
  ["core.hooksPath", "/dev/null"],
  ["core.fsmonitor", "false"],
  ["log.showSignature", "false"],
];

/** git に渡す環境変数。 */
export function gitEnvironment(config: [string, string][]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // GIT_DIR や GIT_EXTERNAL_DIFF などを引き継ぐと、別の場所を読んだり、外のコマンドを動かしたりする
  for (const [name, value] of Object.entries(process.env))
    if (!/^GIT_/i.test(name)) env[name] = value;
  const settings = [...SAFE_CONFIG, ...config];
  settings.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return {
    ...env,
    GIT_CONFIG_COUNT: String(settings.length),
    // status と diff は、許すと index を書き直す
    GIT_OPTIONAL_LOCKS: "0",
    // 一部だけの clone が、足りないものを取りに行かないようにする
    GIT_NO_LAZY_FETCH: "1",
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
  };
}
