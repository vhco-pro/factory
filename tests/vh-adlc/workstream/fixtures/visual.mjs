import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setSystemTime } from "bun:test";
import { attachHubBrowser, browserProfile, hubProxy, makeFixture, owner, repository, scope } from "./private-hub.mjs";

const browserSettings = { locale: "en-US", timezoneId: "UTC", colorScheme: "dark" };
const sampleChat = "https://claude.ai/code/session_dashboardfixture";

class IncompatibleVisual extends Error {}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function fixtureText(path, label) {
  if (typeof path !== "string" || !isAbsolute(path)) throw new Error("Visual fixture needs an absolute " + label);
  const entry = await lstat(path).catch((error) => {
    if (error.code === "ENOENT") throw new Error("Missing visual fixture file for " + label);
    throw error;
  });
  if (!entry.isFile()) throw new Error("Visual fixture requires a regular file for " + label);
  return Bun.file(path).text();
}

export async function readVisualInput(mode, path) {
  if (typeof path !== "string" || !isAbsolute(path)) throw new Error("Pass an absolute visual fixture input path");
  const raw = await fixtureText(path, "input path");
  const values = JSON.parse(raw);
  const { wallAt, elapsedMs } = values ?? {};
  const wallMs = Date.parse(wallAt);
  if (!Number.isFinite(wallMs) || new Date(wallMs).toISOString() !== wallAt || !Number.isSafeInteger(elapsedMs) || elapsedMs < 0) {
    throw new Error("Visual fixture requires a fixed UTC wall clock and nonnegative elapsed milliseconds");
  }
  if (mode === "--hub-visual") {
    const prepared = await fixtureText(values.reportPath, "reportPath");
    const record = JSON.parse(prepared);
    const report = record?.report;
    if (record?.schemaVersion !== 1 || record.command !== "prepare" || record.status !== "prepared" ||
        !report?.questions?.length || !Number.isFinite(Date.parse(report.observedAt)) || Date.parse(report.observedAt) > wallMs) {
      throw new Error("Visual fixture requires a prepared report with current questions at its fixed wall clock");
    }
    return { wallAt, wallMs, elapsedMs, inputSha256: digest(raw), fixtureSha256: digest(prepared), prepared, report };
  }
  const ledger = await fixtureText(values.legacyLedgerPath, "legacyLedgerPath");
  if (!ledger.trim()) throw new Error("Visual fixture requires a nonempty legacy ledger");
  return { wallAt, wallMs, elapsedMs, inputSha256: digest(raw), fixtureSha256: digest(ledger), ledger };
}

async function visualModule(scripts, entry) {
  const path = join(scripts, entry);
  if (!(await Bun.file(path).exists())) throw new IncompatibleVisual("Selected payload has no " + entry);
  return import(pathToFileURL(path).href);
}

async function capture(page, captures, state, evidence) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const name = `${evidence.engine}-${state}.png`;
  await page.screenshot({ path: join(captures, name), fullPage: true });
  evidence.captures.push(name);
}

async function localReadsOnly(page, origin, wallAt) {
  const blocked = [];
  await page.route("**/*", (route) => {
    if (route.request().url().startsWith(origin + "/") && route.request().method() === "GET") return route.continue();
    blocked.push(route.request().method());
    return route.abort();
  });
  await page.clock.setFixedTime(wallAt);
  return blocked;
}

async function hubVisual(input, captures, { launcher, viewport, executablePath, engine, evidence }) {
  const fixture = await makeFixture({ wallMs: input.wallMs, continuousMs: input.elapsedMs });
  let context;
  let hub;
  let proxy;
  try {
    hub = await fixture.start();
    proxy = await hubProxy(() => hub);
    const profile = await browserProfile(engine, fixture, executablePath);
    context = await attachHubBrowser(launcher, { engine, fixture, hub, proxy, profile, executablePath,
      viewport, ...browserSettings });
    const page = await context.newPage();
    page.setDefaultTimeout(7_000);
    const blocked = await localReadsOnly(page, hub.url.origin, input.wallAt);
    const response = await page.goto(hub.url.href);
    assert.equal(response?.status(), 200);
    const status = (name) => page.locator("#read-status").getByText(name, { exact: true });
    await status("Empty").waitFor();
    await capture(page, captures, "empty", evidence);

    const admin = owner(hub);
    const metadata = await admin("meta");
    const { storeId, grantId } = await admin("activate", { storeId: metadata.storeId,
      grantGeneration: metadata.grantGeneration, maxAgeMs: 120_000 + input.wallMs - Date.parse(input.report.observedAt) });
    const { revision: baseRevision } = await admin("meta");
    const selectors = { storeId, grantId, baseRevision, observedAt: input.report.observedAt };
    const { attemptId } = await admin("attempt", selectors);
    const { revision } = await admin("publish", { ...selectors, attemptId, prepared: input.prepared, eventId: crypto.randomUUID() });
    await admin("pair", { storeId, grantId, revision, requestId: crypto.randomUUID(), questionId: input.report.questions[0].id,
      expectedPairingId: null, pairingProtocol: metadata.pairingProtocol, url: sampleChat });

    const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await refresh();
    await status("Fresh").waitFor();
    const question = page.getByRole("heading", { name: input.report.questions[0].title, exact: true });
    await question.waitFor();
    await page.getByRole("link", { name: /^(Open chat|Open Claude connection)$/ }).first().waitFor();
    assert.equal(await page.locator("#snapshot-date time").getAttribute("datetime"), input.report.observedAt);
    assert.equal(await page.locator("#read-status time").getAttribute("datetime"), input.wallAt);
    const currentChannel = input.report.questions[0].options?.find(({ replyChannel }) => replyChannel)?.replyChannel;
    if (currentChannel) await page.getByText(`Reply in ${currentChannel}`, { exact: true }).waitFor();
    if (input.report.references?.some(({ state, kind }) => state === "merged" && kind === "pull-request")) {
      await page.getByRole("img", { name: "Merged pull request", exact: true }).first().waitFor();
    }
    await capture(page, captures, "populated", evidence);
    await page.getByRole("button", { name: "Needs you", exact: true }).click();
    await question.waitFor();
    await capture(page, captures, "needs-you", evidence);
    const archived = page.getByRole("button", { name: "Archived", exact: true });
    if (input.report.sessions?.some(({ archived }) => archived) || await archived.count()) {
      await archived.click();
      await capture(page, captures, "archived", evidence);
      await page.getByRole("button", { name: "Needs you", exact: true }).click();
    } else evidence.unavailableStates.push("archived");

    const view = "**" + scope + "/view";
    const offline = (route) => route.abort("internetdisconnected");
    await page.route(view, offline);
    await refresh();
    await status("Stale").waitFor();
    await question.waitFor();
    assert.equal(await page.getByRole("link", { name: /Open chat|Open Claude connection/ }).count(), 0);
    await capture(page, captures, "stale", evidence);
    await page.unroute(view, offline);
    await refresh();
    await status("Fresh").waitFor();
    await capture(page, captures, "recovered", evidence);
    assert.deepEqual(blocked, []);
  } finally {
    try { await context?.close(); }
    finally {
      hub?.close();
      proxy?.close();
      await fixture.close();
    }
  }
}

async function legacyVisual(input, captures, { launcher, viewport, executablePath, evidence }, startReader) {
  const calls = [];
  const readLedger = async () => ({ body: input.ledger, title: "Mac workstream", updatedAt: input.wallAt });
  const queue = async (id, reply) => { calls.push([id, reply]); return "queued"; };
  const reader = await startReader({ workspaceId: "local", workstreamId: "mac", ledgerUrl: repository + "/issues/179",
    readLedger, readLedgerForReply: readLedger, ownerConfirmedReplyDestination: true,
    replies: { label: "Worker", url: sampleChat, queue, check: async () => "eligible",
      withHold: async (validate) => {
        const approval = await validate();
        return "refused" in approval ? approval : queue(approval.askId, approval.reply);
      } } });
  let browser;
  try {
    setSystemTime(new Date(input.wallAt));
    browser = await launcher.launch({ executablePath, headless: true });
    const context = await browser.newContext({ viewport, ...browserSettings, ignoreHTTPSErrors: false,
      httpCredentials: { username: reader.username, password: reader.password, origin: reader.server.url.origin } });
    const page = await context.newPage();
    page.setDefaultTimeout(7_000);
    const blocked = await localReadsOnly(page, reader.server.url.origin, input.wallAt);
    const snapshot = page.waitForResponse((response) => response.url().startsWith(reader.server.url.origin + "/api/snapshot") && response.ok());
    const response = await page.goto(reader.server.url.href);
    assert.equal(response?.status(), 200);
    const view = await (await snapshot).json();
    const currentReader = Object.hasOwn(view, "replyApprovals");
    for (const [title, state] of [["Choose a valid reply.", "eligible"], ["Read the blocked reply.", "blocked"],
      ["Read the reply with a hidden character.", "hidden-character"]]) {
      const card = page.locator("article.ask").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
      await card.waitFor();
      await card.scrollIntoViewIfNeeded();
      const send = card.getByRole("button", { name: /Send reply for/ });
      await capture(page, captures, state, evidence);
      if (state === "eligible") {
        if (currentReader || await send.count()) {
          await send.first().click();
          await page.getByRole("dialog", { name: "Send reply" }).waitFor();
          assert.equal(await page.locator("#reply-text").textContent(), "wait  for checks");
          await capture(page, captures, "open-confirmation", evidence);
          await page.getByRole("button", { name: "Cancel", exact: true }).click();
        } else evidence.unavailableStates.push("open-confirmation");
      } else {
        const enabledSendControls = await card.locator("button.send-reply:enabled").count();
        const enabledCopyControls = await card.getByRole("button", { name: /Copy reply for/ }).count();
        const hiddenCharacterLabel = (await card.innerText()).includes("U+200B");
        evidence[state] = { enabledSendControls, enabledCopyControls, hiddenCharacterLabel };
        if (currentReader) {
          assert.equal(enabledSendControls, 0);
          if (state === "hidden-character") {
            assert.equal(enabledCopyControls, 0);
            assert.equal(hiddenCharacterLabel, true);
          }
        }
      }
    }
    assert.deepEqual(calls, []);
    assert.deepEqual(blocked, []);
  } finally {
    setSystemTime();
    try { await browser?.close(); }
    finally { await reader.server.stop(true); }
  }
}

export async function visualJourney(mode, input, { chromium, firefox }, captures) {
  const scripts = process.env.WORKSTREAM_INSTALLED_SCRIPTS;
  if (!scripts || !isAbsolute(scripts)) throw new Error("Visual verification needs an absolute installed scripts path");
  if (process.env.WORKSTREAM_FIXTURE_CA_DIR) throw new Error("Visual verification uses only its disposable fixture issuer");
  await mkdir(captures, { recursive: true });
  const results = [];
  try {
    let startLegacyReader;
    if (mode === "--hub-visual") {
      const clock = await visualModule(scripts, "hub-clock.ts");
      const hub = await visualModule(scripts, "hub-server.ts");
      if (typeof hub.startHub !== "function" || typeof clock.macContinuousClock !== "function") {
        throw new IncompatibleVisual("Selected private payload has no supported hub or clock fixture entry");
      }
    } else {
      const { startReader } = await visualModule(scripts, "reader.ts");
      if (typeof startReader !== "function") throw new IncompatibleVisual("Selected reader has no startReader fixture entry");
      startLegacyReader = startReader;
    }
    for (const [engine, launcher, viewport, override] of [
      ["chromium", chromium, { width: 1440, height: 900 }, process.env.WORKSTREAM_CHROMIUM],
      ["firefox", firefox, { width: 390, height: 844 }, process.env.WORKSTREAM_FIREFOX],
    ]) {
      const executablePath = override ?? launcher.executablePath();
      const evidence = { engine, executablePath, viewport, ...browserSettings, zoom: 1, captures: [], unavailableStates: [] };
      const settings = { engine, launcher, viewport, executablePath, evidence };
      if (mode === "--hub-visual") await hubVisual(input, captures, settings);
      else await legacyVisual(input, captures, settings, startLegacyReader);
      results.push(evidence);
    }
  } catch (error) {
    if (!(error instanceof IncompatibleVisual)) throw error;
    await writeFile(join(captures, "incompatible.json"), JSON.stringify({ mode, reason: error.message }, null, 2) + "\n", { flag: "wx" });
    process.exitCode = 4;
    return;
  }
  const { wallAt, elapsedMs, inputSha256, fixtureSha256 } = input;
  await writeFile(join(captures, "visual.json"), JSON.stringify({ mode, wallAt, elapsedMs, inputSha256, fixtureSha256, results }, null, 2) + "\n", { flag: "wx" });
}
