import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import { dispatchJournal } from "../src/dispatch";
import { coordinatorInbox } from "../src/coordinator-inbox";
import { factoryHandler } from "../src/server";
import { validateHubReport } from "../src/ledger";
import { nativeReceiptObserved } from "../src/coordinator-native";

const codex = Bun.which("codex");
if (!codex) throw new Error("An authenticated Codex installation is required");
const packagedBridge = Bun.argv[2] && resolve(Bun.argv[2]);
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
if (packagedBridge && ((await Bun.file(join(dirname(packagedBridge), "REVISION")).text()).trim() !== revision ||
    (await Bun.file(join(dirname(packagedBridge), "BUN_VERSION")).text()).trim() !== Bun.version)) throw new Error("Use the matching candidate bridge archive");
const profile = process.env.CODEX_HOME ?? join(process.env.HOME!, ".codex");
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "factory-coordinator-native-")));
const cert = join(scratch, "cert.pem"), key = join(scratch, "key.pem");
const credential = randomBytes(32).toString("hex");
const ownerLogin = "fixture-owner@example.invalid";
const ledger = "https://github.com/example/work/issues/179";
const reply = "I accept revision 89e772f6 for issue #168.";
const journal = join(scratch, "journal.sqlite"), marker = join(scratch, "marker.sqlite");
let server: ReturnType<typeof Bun.serve> | undefined;
let inbox: ReturnType<typeof coordinatorInbox> | undefined;
let thread = "";
try {
  const init = Bun.spawn([codex, "-a", "never", "exec", "--skip-git-repo-check", "--sandbox", "read-only", "--json",
    "This is a disposable Factory connectivity test. Do not use tools or change files. Reply exactly FACTORY_BRIDGE_WAITING. If a later message says I accept revision 89e772f6 for issue #168, reply exactly FACTORY_BRIDGE_RECEIVED. This is a synthetic issue and requires no action."],
    { cwd: scratch, stdout: "pipe", stderr: "ignore", stdin: "ignore" });
  const events = (await new Response(init.stdout).text()).trim().split("\n").map((line) => JSON.parse(line));
  if (await init.exited !== 0) throw new Error("Unable to start the disposable conversation");
  thread = events.find(({ type }) => type === "thread.started")?.thread_id;
  if (!thread) throw new Error("Native thread identity unavailable");
  const certificate = Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert,
    "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdout: "ignore", stderr: "ignore" });
  if (certificate.exitCode !== 0) throw new Error("Unable to create the disposable HTTPS certificate");
  dispatchJournal(journal, true, marker).close();
  inbox = coordinatorInbox({ ledger, ownerLogin, credential, thread, device: "Mac", label: "Disposable native orchestrator" }, journal, marker);
  const report = validateHubReport({ schemaVersion: 1, workspaceId: "local", workstreamId: "mac", source: "Disposable workstream", observedAt: new Date().toISOString(),
    historyCoverage: "unknown", referenceRepository: "https://github.com/example/work", sessions: [], questions: [], deliveries: [], decisions: [],
    queue: [{ number: 168, title: "Search measurement", next: "Reviewed draft 89e772f6 awaits acceptance.", sessionId: null }] });
  let handler: ReturnType<typeof factoryHandler>;
  server = Bun.serve({ hostname: "127.0.0.1", port: 0, tls: { cert: Bun.file(cert), key: Bun.file(key) }, fetch: (request) => handler(request) });
  const origin = `https://127.0.0.1:${server.port}`;
  handler = factoryHandler({ assetRoot: process.cwd(), origin: new URL(origin), ledgerUrl: ledger, source: async () => report, coordinator: inbox });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ ignoreHTTPSErrors: true, extraHTTPHeaders: { "Tailscale-User-Login": ownerLogin } });
    await page.goto(origin + "/#canvas/ticket%3A168");
    await page.getByRole("button", { name: "Review decision", exact: true }).click();
    const choices = page.getByRole("group", { name: "Choose a reply" });
    await choices.getByRole("radio", { name: "Accept this revision" }).check();
    await choices.getByRole("button", { name: "Review and send" }).click();
    const dialog = page.getByRole("dialog", { name: "Confirm decision reply" });
    await expect(dialog.getByText(reply, { exact: true })).toBeVisible();
    await expect(dialog.getByText("Session " + thread, { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Send reply" }).click();
    await expect(dialog).toBeHidden();
    const config = join(scratch, "bridge.json");
    writeFileSync(config, JSON.stringify({ origin, thread, cwd: scratch, profile, credential, codex, state: join(scratch, "bridge") }), { mode: 0o600 });
    const bridge = Bun.spawn([process.execPath, packagedBridge ?? resolve("scripts/coordinator-bridge.ts"), config, "--once"],
      { stdout: "pipe", stderr: "pipe", env: { ...process.env, NODE_EXTRA_CA_CERTS: cert } });
    const [output, error] = await Promise.all([new Response(bridge.stdout).text(), new Response(bridge.stderr).text()]);
    if (await bridge.exited !== 0) throw new Error("Native queue failed: " + error.trim());
    const receipt = inbox.view(report, true).receipts[0];
    if (receipt.state !== "accepted" || !output.includes(receipt.id)) throw new Error("Missing native queue acknowledgement");
    await page.reload();
    await page.getByRole("button", { name: "Review decision", exact: true }).click();
    await expect(page.getByText("Queued in the Codex orchestrator chat", { exact: true })).toBeVisible();
    const transcript = [...new Bun.Glob(`*/*/*/*-${thread}.jsonl`).scanSync({ cwd: join(profile, "sessions"), absolute: true, onlyFiles: true })][0];
    let received = false;
    for (let count = 0; count < 60 && transcript; count++) {
      const entries = (await Bun.file(transcript).text()).split("\n");
      received = entries.some((line) => nativeReceiptObserved(line, `Factory owner decision receipt ${receipt.id}`, reply));
      if (received) break;
      await Bun.sleep(1000);
    }
    if (!received) throw new Error("The queued native user message was not observed on its exact conversation");
    console.log(JSON.stringify({ revision, thread, packagedBridge: Boolean(packagedBridge), exactReply: true, persistedReceipt: true, nativeUserMessageObserved: true }));
  } finally { await browser.close(); }
} finally { server?.stop(true); inbox?.close(); rmSync(scratch, { recursive: true, force: true }); }
