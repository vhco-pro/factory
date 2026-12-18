import { randomBytes } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { validateHubReport } from "../src/ledger";
import { digestValue, dispatchJournal } from "../src/dispatch";
import { privateWorkspace, streamConfig } from "../src/private-api";
import { reportStore } from "../src/store";
import { factoryHandler } from "../src/server";
import type { PrivateView } from "../src/view";

const adapter = Bun.argv[2] && resolve(Bun.argv[2]);
const closesBeforeTake = Bun.argv.includes("--close-before-take");
const fromCanvas = Bun.argv.includes("--canvas");
const codex = Bun.which("codex");
if (!adapter || !codex) throw new Error("Provide the extracted Factory adapter file and a signed-in Codex CLI");
const git = Bun.spawnSync(["git", "rev-parse", "HEAD"]);
const revision = git.stdout.toString().trim();
if (git.exitCode || (await Bun.file(join(dirname(adapter), "REVISION")).text()).trim() !== revision ||
    (await Bun.file(join(dirname(adapter), "BUN_VERSION")).text()).trim() !== Bun.version) {
  throw new Error("Use the adapter archive from the current checkout and its pinned Bun version");
}

const directory = mkdtempSync(join(tmpdir(), "factory-codex-rehearsal-"));
const store = reportStore(":memory:");
const journal = dispatchJournal(":memory:", true);
const children: { stop(): void }[] = [];
let server: ReturnType<typeof Bun.serve> | undefined;
const fixture = ["primary", "sibling"] as const;
const key = () => randomBytes(32).toString("hex");
const expectedReply = (role: (typeof fixture)[number]) => "factory fixture: " + role;

async function until<T>(check: () => T | undefined | Promise<T | undefined>, description: string) {
  const end = Date.now() + 85_000;
  while (Date.now() < end) {
    const result = await check();
    if (result !== undefined) return result;
    await Bun.sleep(200);
  }
  throw new Error("Timed out " + description);
}

function nativeWait(role: (typeof fixture)[number]) {
  const file = join(directory, role + ".json");
  const run = join(directory, "factory-decision.mjs");
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const command = [process.execPath, run].map(quote).join(" ");
  const awaitFile = `for i in {1..100}; do if test -f ${quote(file)}; then break; fi; sleep 1; done`;
  const prompt = `This is a disposable Factory connectivity test with synthetic data. Run this command immediately and allow 120 seconds:
${awaitFile}; ${command} wait --config ${quote(file)}
The config contains a disposable fixture token. Let the signed adapter read it and do not read or print it yourself.
If the wait succeeds and its JSON reply is exactly "${expectedReply(role)}", run:
${command} ack --config ${quote(file)} --attempt ID --nonce NONCE
Use the actual attemptId and nonce from the command output. If that ack succeeds, reply exactly FACTORY_REHEARSAL_ACCEPTED.
If the wait is refused, do not acknowledge anything and reply exactly FACTORY_REHEARSAL_REFUSED.`;
  const processRun = Bun.spawn([codex!, "-a", "never", "exec", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
    "--sandbox", "workspace-write", "-c", "sandbox_workspace_write.network_access=true", "--json", prompt], {
    cwd: directory, stdin: "ignore", stdout: "pipe", stderr: "ignore",
    env: { ...process.env, NODE_EXTRA_CA_CERTS: join(directory, "cert.pem") },
  });
  const events: Record<string, unknown>[] = [];
  children.push({ stop: () => processRun.kill() });
  const done = (async () => {
    const reader = processRun.stdout.pipeThrough(new TextDecoderStream()).getReader();
    let remaining = "";
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      const lines = (remaining + chunk.value).split("\n");
      remaining = lines.pop() ?? "";
      for (const line of lines) if (line) events.push(JSON.parse(line));
    }
    if (remaining) events.push(JSON.parse(remaining));
    return processRun.exited;
  })();
  return { file, events, done };
}

try {
  copyFileSync(adapter, join(directory, "factory-decision.mjs"));
  const certificate = Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
    "-keyout", "key.pem", "-out", "cert.pem"], { cwd: directory, stderr: "pipe" });
  if (certificate.exitCode) throw new Error("Could not provision the disposable loopback certificate");
  let handler: ReturnType<typeof privateWorkspace> | undefined;
  let dashboard: ReturnType<typeof factoryHandler> | undefined;
  let closeQuestion: (() => Promise<Response>) | undefined;
  let questionClosed = false;
  server = Bun.serve({ hostname: "127.0.0.1", port: 0,
    tls: { key: Bun.file(join(directory, "key.pem")), cert: Bun.file(join(directory, "cert.pem")) },
    fetch: async (request) => {
      if (closeQuestion && !questionClosed && request.method === "POST" && new URL(request.url).pathname.endsWith("/adapter")) {
        const message = await request.clone().json() as { action?: string; bindingId?: string };
        if (message.action === "take" && message.bindingId === "primary") questionClosed = (await closeQuestion()).status === 201;
      }
      return dashboard?.(request) ?? handler?.(request) ?? new Response("Initializing", { status: 503 });
    } });
  const origin = "https://127.0.0.1:" + server.port;
  const clients = fixture.map(nativeWait);
  const threadIds = await Promise.all(clients.map(({ events }) => until(() => {
    const event = events.find(({ type }) => type === "thread.started");
    return typeof event?.thread_id === "string" ? event.thread_id : undefined;
  }, "waiting for the disposable Codex thread ID")));
  if (new Set(threadIds).size !== fixture.length) throw new Error("The native threads are not distinct");

  const owner = key();
  const publisher = key();
  const report = validateHubReport({ schemaVersion: 1, workspaceId: "test", workstreamId: "native", source: "Disposable fixture",
    observedAt: new Date().toISOString(), historyCoverage: "unknown", sessions: [], decisions: [], deliveries: [],
    questions: [{ id: "pick", sessionId: null, title: "Which test session should receive the reply?", reason: "Synthetic evidence",
      options: fixture.map((role) => ({ id: role, label: role, reply: expectedReply(role), detail: "Disposable test conversation" })) }] });
  const digest = digestValue(JSON.stringify(report.questions[0]));
  const pairings = fixture.map((role, index) => ({ id: role, questionId: "pick", choiceId: role, provider: "codex",
    url: "codex://threads/" + threadIds[index], label: role, digest }));
  const delivery = fixture.map((role, index) => ({ id: role, pairing: role, credential: key(), device: "Test device", account: "test-account",
    nativeQuestion: "test-question", session: threadIds[index] }));
  handler = privateWorkspace(store, { origin, journal, streams: streamConfig([
    { workspace: "test", workstream: "native", epoch: "one", owner, publisher, pairings, delivery },
  ]) });
  if (fromCanvas) dashboard = factoryHandler({ assetRoot: process.cwd(), origin: new URL(origin),
    privateApi: handler, privateScope: "/api/v1/test/native" });
  const ca = await Bun.file(join(directory, "cert.pem")).text();
  const ownerAuth = "Basic " + btoa("owner:" + owner);
  function call(path: string, authorization: string, data?: unknown, proof?: string) {
    return fetch(origin + "/api/v1/test/native/" + path, { tls: { ca }, signal: AbortSignal.timeout(6000),
      method: data ? "POST" : "GET", headers: { authorization, origin, "content-type": "application/json",
        ...(proof ? { "x-factory-confirmation": proof } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}) });
  }
  if ((await call("reports", "Bearer " + publisher, { protocol: 1, sequence: 1, epoch: "one", report })).status !== 201) {
    throw new Error("Could not publish the synthetic question");
  }
  if (closesBeforeTake) closeQuestion = () => call("reports", "Bearer " + publisher,
    { protocol: 1, sequence: 2, epoch: "one", report: { ...report, questions: [] } });
  clients.forEach(({ file }, index) => {
    const { id, credential, session, nativeQuestion } = delivery[index];
    writeFileSync(file, JSON.stringify({ origin, workspace: "test", workstream: "native", bindingId: id,
      provider: "codex", credential, session, nativeQuestion }), { mode: 0o600 });
  });
  const view = async () => await (await call("view", ownerAuth)).json() as PrivateView;
  const offer = await until(async () => {
    const offers = (await view()).delivery!.offers;
    return offers.length === 2 ? offers.find(({ bindingId }) => bindingId === "primary") : undefined;
  }, "waiting for both native sessions to open their exact gates");
  const { bindingId, questionId, choiceId, revision: reportRevision, proof } = offer;
  if (fromCanvas) {
    const browser = await chromium.launch();
    try {
      // The ephemeral loopback HTTPS fixture has its own self-signed certificate.
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true,
        httpCredentials: { username: "owner", password: owner } });
      await page.goto(origin + "/?workspace=test&workstream=native#canvas/question%3Apick");
      await page.getByRole("button", { name: "Review decision", exact: true }).click();
      const reply = page.getByRole("button", { name: "Reply to primary · Test device" });
      await reply.click();
      const confirmation = page.getByRole("dialog", { name: "Confirm decision reply" });
      await expect(confirmation.getByText("Codex · primary · Test device", { exact: true })).toBeVisible();
      await expect(confirmation.getByText("Session " + threadIds[0], { exact: true })).toBeVisible();
      await expect(confirmation.getByText(expectedReply("primary"), { exact: true })).toBeVisible();
      await confirmation.getByRole("button", { name: "Cancel" }).click();
      if ((await view()).delivery?.statuses.length) throw new Error("Cancelling Canvas confirmation created a dispatch");
      await reply.click();
      await confirmation.getByRole("button", { name: "Send reply" }).click();
      await expect(confirmation).toBeHidden();
      await expect(page).toHaveURL(/#canvas\/question%3Apick$/);
    } finally { await browser.close(); }
  } else if (!(await call("confirm", ownerAuth, { bindingId, questionId, choiceId, revision: reportRevision }, proof)).ok) {
    throw new Error("Factory refused the approved synthetic reply");
  }
  const timeout = new Promise<null>((done) => { setTimeout(() => done(null), 85_000).unref(); });
  const exitCodes = await Promise.race([Promise.all(clients.map(({ done }) => done)), timeout]);
  if (!exitCodes || exitCodes.some((code) => code)) throw new Error("A disposable Codex process failed or timed out");
  const statuses = (await view()).delivery!.statuses;
  const evidence = clients.map(({ events }) => events.flatMap(({ type, item }) => type === "item.completed" && item && typeof item === "object" ? [item] : []));
  const saw = (client: number, marker: string) => evidence[client].some((item) => "text" in item && item.text === marker);
  const siblingRefused = saw(1, "FACTORY_REHEARSAL_REFUSED");
  if (closesBeforeTake) {
    const replyPrinted = evidence.some((items) => items.some((item) =>
      "aggregated_output" in item && typeof item.aggregated_output === "string" && item.aggregated_output.includes('"reply":')));
    const primaryRefused = saw(0, "FACTORY_REHEARSAL_REFUSED");
    const retainedClaim = statuses.length === 1 && statuses[0].choiceId === "primary" &&
      ["claimed", "unconfirmed"].includes(statuses[0].state);
    if (!questionClosed || !retainedClaim || !primaryRefused || !siblingRefused || replyPrinted) {
      throw new Error("The expected closed-question native refusals did not match: " + JSON.stringify({
        questionClosed, statuses: statuses.map(({ state }) => state), primaryRefused, siblingRefused, replyPrinted,
      }));
    }
    console.log(JSON.stringify({ revision, provider: "codex", fromCanvas, questionClosed, primaryRefused, siblingRefused, replyPrinted,
      retainedClaim: statuses[0].state }));
  } else {
    if (statuses.length !== 1 || statuses[0].state !== "accepted" || statuses[0].choiceId !== "primary" ||
      !saw(0, "FACTORY_REHEARSAL_ACCEPTED") || !siblingRefused) throw new Error("The expected native outcomes did not match");
    console.log(JSON.stringify({ revision, provider: "codex", fromCanvas, exactReplyAcknowledged: true, siblingRefused }));
  }
} finally {
  children.forEach(({ stop }) => stop());
  server?.stop(true);
  journal.close();
  store.close();
  rmSync(directory, { recursive: true, force: true });
}
