import { isAbsolute } from "node:path";

export function bunChild(...args: string[]) {
  const config = process.env.WORKSTREAM_VERIFY_BUN_CONFIG;
  if (!config) return [process.execPath, ...args];
  if (!isAbsolute(config)) throw new Error("Workstream verification requires an absolute Bun configuration path");
  return [process.execPath, `--config=${config}`, "--no-env-file", "--no-install", ...args];
}
