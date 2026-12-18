import { closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readdirSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { nativeReceiptObserved, validNativeAttempt, verifiedNativeDecision, type NativeCoordinatorAttempt } from "../src/coordinator-native";
import { publicLedger } from "../src/public-ledger";

type BridgeConfig = { origin: string; ledger: string; thread: string; cwd: string; profile: string; credential: string; codex: string; state: string };
type Attempt = NativeCoordinatorAttempt;
type Intent = { attempt: Attempt; queued: boolean; offset?: number };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
const configFile = Bun.argv[2];
if (!configFile) { console.error("Supply the private coordinator bridge configuration file"); process.exit(2); }
const configStat = statSync(configFile);
if (configStat.uid !== process.getuid?.() || !configStat.isFile() || configStat.mode & 0o077) throw new Error("Coordinator configuration must be a private owner file");
const config = await Bun.file(configFile).json() as BridgeConfig;
const endpoint = URL.parse(config.origin);
const ledgerTarget = typeof config.ledger === "string" && /^https:\/\/github\.com\/([a-z0-9-]+\/[a-z0-9_.-]+)\/issues\/([1-9]\d*)$/i.exec(config.ledger);
if (!endpoint || endpoint.origin !== config.origin || endpoint.protocol !== "https:" || !uuid.test(config.thread) ||
    !ledgerTarget || !digest.test(config.credential) || ![config.cwd, config.profile, config.codex, config.state].every((path) => typeof path === "string" && resolve(path) === path)) {
  throw new Error("Invalid coordinator bridge enrollment");
}
const readSource = publicLedger(`${ledgerTarget[1]}#${ledgerTarget[2]}`);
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
  const attempt: unknown = await call("poll", {});
  if (attempt && typeof attempt === "object" && "waiting" in attempt && attempt.waiting === true) return;
  if (!validNativeAttempt(attempt, config.thread)) throw new Error("Decision does not match enrolled native conversation");
  const base = join(config.state, attempt.id);
  if ([".review.json", ".pending.json", ".acknowledged.json"].some((suffix) => existsSync(base + suffix))) return;
  // The background service can hold a proposal, but cannot authorize a native message.
  save(base + ".review.json", { attempt, queued: false });
  console.log(`Coordinator receipt ${attempt.id} awaiting local owner review`);
}

function safeDisplay(value: string) {
  return JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`);
}

async function review(id: string) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !uuid.test(id)) throw new Error("Local interactive review requires a receipt ID and terminal");
  const base = join(config.state, id);
  const reviewPath = base + ".review.json";
  const path = base + ".pending.json";
  if (existsSync(path) || existsSync(base + ".acknowledged.json")) throw new Error("Receipt already dispatched or awaiting reconciliation");
  const { attempt } = await Bun.file(reviewPath).json() as Intent;
  if (!validNativeAttempt(attempt, config.thread) || attempt.id !== id) throw new Error("Invalid local review receipt");
  const verified = verifiedNativeDecision(attempt, config.thread, config.ledger, await readSource(true));
  if (!verified) throw new Error("Receipt differs from the current authoritative ledger");
  const nativePath = transcript();
  if (!nativePath) throw new Error("Enrolled native conversation is unavailable");
  console.log(`Source: ${safeDisplay(verified.decision.source)}\nRequest: ${safeDisplay(verified.decision.context ?? verified.decision.title)}\nChoice: ${safeDisplay(verified.choice.label)}\nReply: ${safeDisplay(verified.choice.reply)}\nDestination: ${config.thread}`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  let answer: string;
  try { answer = await terminal.question(`Type the receipt ID ${id} to confirm this exact reply: `); }
  finally { terminal.close(); }
  if (answer !== id) throw new Error("Native reply was not approved locally");
  if (!verifiedNativeDecision(attempt, config.thread, config.ledger, await readSource(true)) || transcript() !== nativePath) {
    throw new Error("Source or destination changed during local review");
  }
  // Claim the local review before submitting. A crash leaves a held receipt, never an automatic retry.
  renameSync(reviewPath, path);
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

if (Bun.argv[3] === "--review") {
  try { await review(Bun.argv[4] ?? ""); }
  catch (error) { console.error(error instanceof Error ? error.message : "Local review unavailable"); process.exitCode = 1; }
} else {
  const once = Bun.argv.includes("--once");
  do {
    try { await tick(); } catch (error) { console.error(error instanceof Error ? error.message : "Coordinator bridge unavailable"); if (once) process.exitCode = 1; }
    if (!once) await Bun.sleep(5000);
  } while (!once);
}
