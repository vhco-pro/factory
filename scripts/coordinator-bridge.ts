import { closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readdirSync } from "node:fs";
import { nativeReceiptObserved } from "../src/coordinator-native";

type BridgeConfig = { origin: string; thread: string; cwd: string; profile: string; credential: string; codex: string; state: string };
type Attempt = { id: string; key: string; thread: string; reply: string; source: string; title: string };
type Intent = { attempt: Attempt; queued: boolean; offset?: number };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
const configFile = Bun.argv[2];
if (!configFile) { console.error("Supply the private coordinator bridge configuration file"); process.exit(2); }
const configStat = statSync(configFile);
if (configStat.uid !== process.getuid?.() || !configStat.isFile() || configStat.mode & 0o077) throw new Error("Coordinator configuration must be a private owner file");
const config = await Bun.file(configFile).json() as BridgeConfig;
const endpoint = URL.parse(config.origin);
if (!endpoint || endpoint.origin !== config.origin || endpoint.protocol !== "https:" || !uuid.test(config.thread) ||
    !digest.test(config.credential) || ![config.cwd, config.profile, config.codex, config.state].every((path) => typeof path === "string" && resolve(path) === path)) {
  throw new Error("Invalid coordinator bridge enrollment");
}
process.umask(0o077);
mkdirSync(config.state, { recursive: true, mode: 0o700 });
const stateStat = statSync(config.state);
if (stateStat.uid !== process.getuid?.() || !stateStat.isDirectory() || stateStat.mode & 0o077) throw new Error("Coordinator state must be a private owner directory");

function transcript() {
  const root = join(config.profile, "sessions");
  const paths = [...new Bun.Glob(`*/*/*/*-${config.thread}.jsonl`).scanSync({ cwd: root, absolute: true, onlyFiles: true })];
  if (paths.length !== 1) return;
  const fd = openSync(paths[0], "r");
  try {
    const buffer = Buffer.alloc(65536);
    const count = readSync(fd, buffer, 0, buffer.length, 0);
    const newline = buffer.subarray(0, count).indexOf(10);
    if (newline < 0) return;
    const meta = JSON.parse(buffer.subarray(0, newline).toString());
    if (meta.type === "session_meta" && meta.payload?.id === config.thread && meta.payload?.cwd === config.cwd) return paths[0];
  } finally { closeSync(fd); }
}

function marker(id: string) { return `Factory owner decision receipt ${id}`; }
function save(path: string, value: Intent) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value) + "\n", { mode: 0o600 });
  renameSync(temporary, path);
}
async function call(action: string, data: object) {
  const response = await fetch(config.origin + `/api/v1/local/mac/coordinator/${action}`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(25_000),
    headers: { authorization: `Bearer ${config.credential}`, "content-type": "application/json" }, body: JSON.stringify(data) });
  if (!response.ok) throw new Error(`Coordinator ${action} refused (${response.status})`);
  return response.json();
}
async function observed(path: string, attempt: Attempt, offset = 0) {
  // Read only the exact enrolled transcript and require a native user message containing our unique marker.
  const file = Bun.file(path);
  if (offset > file.size) return false;
  const lines = (await file.slice(offset).text()).split("\n");
  return lines.some((line) => nativeReceiptObserved(line, marker(attempt.id), attempt.reply));
}
async function acknowledge(intent: Intent, path: string, nativePath: string) {
  if (!intent.queued && !(await observed(nativePath, intent.attempt, intent.offset))) return;
  await call("ack", { id: intent.attempt.id, key: intent.attempt.key });
  renameSync(path, path.replace(/\.pending\.json$/, ".acknowledged.json"));
  console.log(`Coordinator receipt ${intent.attempt.id} acknowledged`);
}
async function tick() {
  const nativePath = transcript();
  if (!nativePath) throw new Error("Enrolled native conversation is unavailable");
  for (const name of readdirSync(config.state).filter((entry) => entry.endsWith(".pending.json"))) {
    const path = join(config.state, name);
    const intent = await Bun.file(path).json() as Intent;
    if (intent.attempt?.thread === config.thread && uuid.test(intent.attempt.id) && digest.test(intent.attempt.key)) await acknowledge(intent, path, nativePath);
  }
  const attempt = await call("poll", {}) as Attempt & { waiting?: boolean };
  if (attempt.waiting) return;
  if (!uuid.test(attempt.id) || !digest.test(attempt.key) || attempt.thread !== config.thread || typeof attempt.reply !== "string" ||
      typeof attempt.source !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+(?:#issuecomment-\d+)?$/.test(attempt.source) ||
      attempt.reply.length > 12000) throw new Error("Decision does not match enrolled native conversation");
  const path = join(config.state, `${attempt.id}.pending.json`);
  if (existsSync(path) || existsSync(path.replace(/\.pending\.json$/, ".acknowledged.json"))) return;
  // Retain the intent before invoking the native host. A crash or uncertain reply is never retried as another chat message.
  const intent: Intent = { attempt, queued: false, offset: statSync(nativePath).size };
  save(path, intent);
  const message = `${attempt.reply}\n\n${marker(attempt.id)}\nSource: ${attempt.source}\nOwner choice confirmed in Factory. Recheck the recorded scope and apply the existing vh-adlc workflow.`;
  const result = Bun.spawnSync([config.codex, "queue", "--thread", config.thread, "--resume", "-C", config.cwd, "--message", message],
    { cwd: config.cwd, env: { ...process.env, CODEX_HOME: config.profile }, stdout: "pipe", stderr: "pipe", timeout: 20_000 });
  if (result.exitCode !== 0) throw new Error("Native message queue outcome unconfirmed; retained for reconciliation");
  const queued = { ...intent, queued: true };
  save(path, queued);
  await acknowledge(queued, path, nativePath);
}

const once = Bun.argv.includes("--once");
do {
  try { await tick(); } catch (error) { console.error(error instanceof Error ? error.message : "Coordinator bridge unavailable"); if (once) process.exitCode = 1; }
  if (!once) await Bun.sleep(5000);
} while (!once);
