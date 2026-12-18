import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import { dispatchJournal } from "../src/dispatch";
import { coordinatorInbox } from "../src/coordinator-inbox";
import { factoryHandler } from "../src/server";
import { validateHubReport } from "../src/ledger";

const packagedBridge = Bun.argv[2] && resolve(Bun.argv[2]);
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
if (packagedBridge && ((await Bun.file(join(dirname(packagedBridge), "REVISION")).text()).trim() !== revision ||
    (await Bun.file(join(dirname(packagedBridge), "BUN_VERSION")).text()).trim() !== Bun.version)) throw new Error("Use the matching candidate bridge archive");
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "factory-coordinator-native-")));
const profile = join(scratch, "profile");
const cert = join(scratch, "cert.pem"), key = join(scratch, "key.pem");
const credential = randomBytes(32).toString("hex");
const ownerLogin = "fixture-owner@example.invalid";
const ledger = "https://github.com/example/work/issues/179";
const reply = "I accept revision 89e772f6 for issue #168.";
const journal = join(scratch, "journal.sqlite"), marker = join(scratch, "marker.sqlite");
let server: ReturnType<typeof Bun.serve> | undefined;
let inbox: ReturnType<typeof coordinatorInbox> | undefined;
const thread = "00000000-0000-4000-8000-000000000001";
const directory = join(profile, "sessions", "2000", "01", "01");
const nativePath = join(directory, `fixture-${thread}.jsonl`);
const nativeMeta = JSON.stringify({ type: "session_meta", payload: { id: thread, cwd: scratch } }) + "\n";
try {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeFileSync(nativePath, nativeMeta, { mode: 0o600 });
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
    await choices.getByRole("button", { name: "Review reply" }).click();
    const dialog = page.getByRole("dialog", { name: "Confirm decision reply" });
    await expect(dialog.getByText(reply, { exact: true })).toBeVisible();
    await expect(dialog.getByText("Session " + thread, { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Queue for local review" }).click();
    await expect(dialog).toBeHidden();
    const config = join(scratch, "bridge.json");
    const state = join(scratch, "bridge");
    writeFileSync(config, JSON.stringify({ origin, ledger, thread, cwd: scratch, profile, credential,
      codex: "/usr/bin/false", state }), { mode: 0o600 });
    const bridge = Bun.spawn([process.execPath, packagedBridge ?? resolve("scripts/coordinator-bridge.ts"), config, "--once"],
      { stdout: "pipe", stderr: "pipe", env: { ...process.env, NODE_EXTRA_CA_CERTS: cert } });
    const [output, error] = await Promise.all([new Response(bridge.stdout).text(), new Response(bridge.stderr).text()]);
    if (await bridge.exited !== 0) throw new Error("Coordinator hold failed: " + error.trim());
    const receipt = inbox.view(report, true).receipts[0];
    if (receipt.state !== "claimed" || !output.includes(receipt.id)) throw new Error("Missing local review hold");
    const held = await Bun.file(join(state, `${receipt.id}.review.json`)).json();
    if (held.attempt?.reply !== reply || held.queued !== false) throw new Error("Exact decision was not held for local review");
    const review = Bun.spawn([process.execPath, packagedBridge ?? resolve("scripts/coordinator-bridge.ts"), config, "--review", receipt.id],
      { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const rejection = await new Response(review.stderr).text();
    if (await review.exited === 0 || !rejection.includes("Local interactive review requires")) throw new Error("Unattended native review was permitted");
    await page.reload();
    await page.getByRole("button", { name: "Review decision", exact: true }).click();
    await expect(page.getByText("Awaiting local owner review", { exact: true })).toBeVisible();
    if (await Bun.file(nativePath).text() !== nativeMeta) throw new Error("The disposable transcript was modified");
    console.log(JSON.stringify({ revision, thread, packagedBridge: Boolean(packagedBridge), exactReplyHeld: true,
      unattendedReviewRefused: true, nativeTranscriptUnchanged: true }));
  } finally { await browser.close(); }
} finally { server?.stop(true); inbox?.close(); rmSync(scratch, { recursive: true, force: true }); }
