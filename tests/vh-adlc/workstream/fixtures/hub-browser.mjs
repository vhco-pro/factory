import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { attachHubBrowser, binding, browserProfile, hubProxy, makeFixture, owner, publish, repository, scope, wrongCertificates } from "./private-hub.mjs";
import { bunChild } from "./runtime.ts";

function prepareMarkdown() {
  const markdown = `## Sub-sessions
| Feature | Worktree (Mac) | Branch | Local session | State | Next step |
| --- | --- | --- | --- | --- | --- |
| #163 Cookie wait | feature | prototype/cookie | cookie | done, archived | Draft PR #163 |

## Open decisions
- **Cookie wait (#163).**
  Target: PR #163 at 9d51f135.
  Choose a path for the wait.
  A: Keep the test. ${"Retain the current owner review and outcome history. ".repeat(7)}Preserve the exact decision.
    Authorization: Update docs.
    **Reply in "Worker":** "cookie:  keep".
  B: Park the work.
    **Reply in "Orchestrator":** "cookie:  park".
  **Recommendation:** A.
- **Foreign target.** Target: [PR #163](https://github.com/example/other/pull/163) at deadbeef.
- **Evidence only.** Review [the evidence](https://github.com/example/dashboard-fixture/pull/313).
- **Qualified foreign target.** Target: example/other#163 at abc1234.

## Reports
- 2026-11-25: [PR #201](https://github.com/example/dashboard-fixture/pull/201#event-42) was merged into main after the checks passed. PR #207 remains open.
- 2026-11-26: PR #204 was merged. Delivered PR #202 to the workstream.
- 2026-11-27: The owner merged PR #203; correction: it was merged only in the dry run and remains open.
`;
  const scripts = process.env.WORKSTREAM_INSTALLED_SCRIPTS ?? join(import.meta.dir, "../../../../plugins/vh-adlc/scripts/workstream");
  const references = [{ kind: "pull-request", number: 163, state: "open" }, { kind: "pull-request", number: 313, state: "open" }];
  const result = Bun.spawnSync(bunChild(join(scripts, "cli.ts"), "hub", "prepare", "--markdown-observations",
    "--workspace", binding.workspaceId, "--workstream", binding.workstreamId, "--source", binding.source,
    "--ledger-url", repository + "/issues/179", "--observed-at", new Date().toISOString()),
  { stdin: new Blob([JSON.stringify({ repository, markdown, references })]), stdout: "pipe", stderr: "pipe" });
  assert.equal(result.exitCode, 0, result.stderr.toString());
  return JSON.parse(result.stdout.toString()).report;
}

async function rejectUntrustedOrigin(launcher, options) {
  const { engine, fixture, hub } = options;
  const profile = join(fixture.directory, `${engine}-untrusted`);
  await mkdir(profile, { mode: 0o700 });
  const context = await attachHubBrowser(launcher, { ...options, profile, signIn: false });
  try {
    const page = await context.newPage();
    const responses = [];
    page.on("response", (response) => {
      if (response.url().startsWith(hub.url.origin + "/")) responses.push(response.status());
    });
    const issuerError = engine === "chromium" ? /ERR_CERT_AUTHORITY_INVALID/ : /SEC_ERROR_UNKNOWN_ISSUER/;
    await assert.rejects(page.goto(hub.url.href, { timeout: 7_000 }), issuerError);
    assert.deepEqual(responses, []);
  } finally { await context.close(); }
}

export async function assertQueueSummaryAndSource(page, call) {
  const session = (id, name, state, activity, next, blockers = []) => ({
    id, name, state, activity, next, blockers, owner: "None", host: "Mac",
    harness: "Codex", checkedAt: null,
  });
  const blockedOne = session("blocked-one", "First blocked", "blocked", "Waiting for review", "Read the review", [
    { id: "review", label: "Independent check" }, { id: "owner", label: "Owner decision" },
  ]);
  const blockedTwo = session("blocked-two", "Second blocked", "blocked", "Waiting for evidence", "Collect evidence", [
    { id: "fixture", label: "Missing sample" },
  ]);
  const archived = [
    { ...blockedOne, id: "archived-blocked", name: "Archived blocked", archived: true },
    { ...session("archived-active", "Archived active", "active", "Old activity", "Old next step"), archived: true },
  ];
  const active = [
    session("active-one", "First active", "active", "Editing the report", "Check the report"),
    session("active-two", "Second active", "active", "Checking the setup", "Record the setup"),
  ];
  const sourceUrl = repository + "/pull/42#event-123";
  const delivery = { id: "mismatched-source", title: "PR #41 merged",
    recordedAt: "2026-11-26T00:00:00.000Z", source: sourceUrl };
  await page.getByRole("button", { name: "All", exact: true }).click();
  const summaryValues = page.locator("#progress-copy, #progress-active, #progress-blockers, #progress-next");
  const queueNames = page.locator(".session-name strong");
  const source = page.locator("#built-outcomes .outcome-meta a");
  const sourceStatus = () => source.locator(".reference-icon").getAttribute("aria-label");
  const titleStatus = () => page.locator('#built-outcomes strong a[href$="/pull/41"] .reference-icon').getAttribute("aria-label");
  const unknown = "Pull request status not recorded";
  const readReport = async (sessions, summaryExpected, queueExpected, references = []) => {
    await publish(call, 120_000, {
      sessions, references, deliveries: [delivery],
      questions: [{ id: "cookie", sessionId: null, title: "Queue proof question", reason: "Check the queue", options: [] }],
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction((activity) => document.getElementById("progress-copy")?.textContent === activity, summaryExpected[0]);
    assert.deepEqual(await summaryValues.allTextContents(), summaryExpected);
    assert.deepEqual(await queueNames.allTextContents(), queueExpected);
    assert.equal(await source.getAttribute("href"), sourceUrl);
    return [await titleStatus(), await sourceStatus()];
  };
  const unknownStatuses = await readReport([...archived, active[0], blockedOne, active[1], blockedTwo],
    ["Waiting for review", "First active · Second active", "review Independent check · owner Owner decision", "Read the review"],
    ["First active", "First blocked", "Second active", "Second blocked"]);
  const recordedStatuses = await readReport([...archived, ...active, blockedTwo],
    ["Waiting for evidence", "First active · Second active", "fixture Missing sample", "Collect evidence"],
    ["First active", "Second active", "Second blocked"], [{ kind: "pull-request", number: 42, state: "open" }]);
  await readReport([...archived, ...active],
    ["Editing the report", "First active · Second active", "No reported blockers.", "Check the report"],
    ["First active", "Second active"]);
  await readReport(archived,
    ["No active work is reported.", "No active sessions.", "No reported blockers.", "No next step is recorded."], []);
  await page.getByRole("button", { name: "Archived", exact: true }).click();
  assert.deepEqual(await queueNames.allTextContents(), ["Archived blocked", "Archived active"]);
  await page.getByRole("button", { name: "All", exact: true }).click();
  assert.deepEqual(recordedStatuses, [unknown, "Open pull request"]);
  assert.deepEqual(unknownStatuses, [unknown, unknown]);
  await publish(call, 120_000, {
    sessions: active,
    queue: [
      { number: 44, title: "Assigned fixture", sessionId: active[0].id },
      { number: 45, title: "Unassigned fixture", next: "After review", sessionId: null },
    ],
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const queued = page.getByRole("button", { name: "Queued", exact: true });
  await queued.waitFor();
  await queued.focus();
  await page.keyboard.press("Enter");
  const ticket = page.locator(".queued-ticket");
  assert.equal(await ticket.count(), 1);
  assert.equal(await ticket.getByRole("link").getAttribute("href"), repository + "/issues/45");
  assert.match(await ticket.innerText(), /No worker assigned · After review/);
  assert.equal(await queueNames.count(), 0);
  await page.getByRole("button", { name: "All", exact: true }).click();

}

export async function assertApostropheLinks(page, call) {
  const path = repository + "/blob/main/owner's-notes.md";
  const fragment = repository + "/pull/163#owner's-proof:ready";
  const examples = [
    [`Read the owner's notes at ${path}.`, path],
    [`Read ${fragment}.`, fragment],
    [`Read '${fragment}'.`, fragment],
    [`Read "${fragment}".`, fragment],
    [`Read ‘${fragment}’.`, fragment],
    [`Read “${fragment}”.`, fragment],
  ];
  await publish(call, 120_000, {
    questions: [{ id: "cookie", sessionId: null, title: "Check quoted evidence links",
      reason: "Link destinations must preserve apostrophes.",
      options: examples.map(([detail], index) => ({ id: "example-" + index, label: "Evidence", detail })) }],
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByRole("heading", { name: "Check quoted evidence links", exact: true }).waitFor();
  const choices = page.locator('[data-hub-question="cookie"] .choice-summary p');
  const destinations = await choices.evaluateAll((items) => items.map((item) => [
    item.textContent,
    [...item.querySelectorAll("a")].map((link) => [link.getAttribute("href"), link.textContent]),
  ]));
  assert.deepEqual(destinations, examples.map(([detail, href]) => [detail, [[href, href]]]));
}

export async function assertClaudeHandoffGuidance(page, claudeLink, codexLink) {
  const instruction = "Check the active conversation in the Claude terminal before replying.";
  const guidance = page.getByText(instruction, { exact: true }).filter({ visible: true });
  assert.equal(await guidance.count(), 1);
  assert.equal(await claudeLink.evaluate(link => document.getElementById(link.getAttribute("aria-describedby"))?.textContent),
    instruction);
  assert.equal(await codexLink.getAttribute("aria-describedby"), null);

  await claudeLink.focus();
  const placement = await claudeLink.evaluate(link => {
    link.scrollIntoView({ block: "center" });
    const action = link.getBoundingClientRect();
    const guidance = document.getElementById(link.getAttribute("aria-describedby")).getBoundingClientRect();
    const inViewport = box => box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
    return {
      together: inViewport(action) && inViewport(guidance),
      gap: guidance.top - action.bottom,
      line: parseFloat(getComputedStyle(document.documentElement).fontSize),
    };
  });
  assert.ok(placement.together && placement.gap >= 0 && placement.gap <= placement.line,
    `Claude action and instruction must be visible together (${placement.gap.toFixed(1)}px apart)`);
  return placement;
}

export async function hubBrowserJourney({ chromium, firefox }, captures) {
  await mkdir(captures, { recursive: true });
  const trust = {};
  for (const [engine, launcher, viewport] of [
    ["chromium", chromium, { width: 1440, height: 900 }],
    ["firefox", firefox, { width: 390, height: 844 }],
  ]) {
    if (engine === "firefox" && process.env.WORKSTREAM_SKIP_FIREFOX === "1") continue;
    const fixture = await makeFixture();
    let hub;
    const proxy = await hubProxy(() => hub);
    let context;
    try {
      hub = await fixture.start();
      const executablePath = (engine === "chromium" ? process.env.WORKSTREAM_CHROMIUM : process.env.WORKSTREAM_FIREFOX)
        ?? launcher.executablePath();
      const options = { engine, fixture, hub, proxy, executablePath, viewport };
      if (!fixture.externalTrust) await rejectUntrustedOrigin(launcher, options);
      const profile = await browserProfile(engine, fixture, executablePath);
      const attach = () => attachHubBrowser(launcher, { engine, fixture, hub, proxy, profile, executablePath, viewport });
      context = await attach();
      const page = await context.newPage();
      page.setDefaultTimeout(7_000);
      const errors = [];
      const outgoing = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const native = [];
      const destination = "https://claude.ai/code/session_dashboardfixture";
      page.on("request", (request) => {
        if (request.url() === destination) native.push(request);
        else if (!request.url().startsWith(hub.url.origin + "/")) outgoing.push(request.url());
      });
      const snapshot = (label) => page.screenshot({ path: join(captures, `${engine}-${label}.png`), fullPage: true });
      const status = (state) => page.locator("#read-status").getByText(state, { exact: true });
      const lastRead = () => page.locator("#read-status time").getAttribute("datetime");
      const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.route("**" + scope + "/view", (route) => route.fulfill({ status: 503 }));
      const document = await page.goto(hub.url.href);
      assert.equal(document?.status(), 200);
      await status("Unavailable").waitFor();
      await snapshot("unavailable");
      await page.unroute("**" + scope + "/view");
      await refresh();
      await status("Empty").waitFor();
      await snapshot("empty");
      const call = owner(hub);
      const { queueFacts, queueFactsVersion } = await call("meta");
      assert.equal(queueFacts, true);
      assert.equal(queueFactsVersion, 2);
      if (!fixture.externalTrust) {
        const issuer = new X509Certificate(await Bun.file(fixture.cert).text());
        const tls = await document.securityDetails();
        assert.ok(tls?.issuer);
        assert.equal(issuer.subject, `CN=${tls.issuer}`);
        trust[engine] = { rejectedBeforeTrust: true, authenticatedAfterTrust: true, tlsIssuer: tls.issuer,
          issuerSha256: createHash("sha256").update(issuer.raw).digest("hex"),
          trustMethod: engine === "chromium" ? "Chromium disposable profile ServerCertificate" : "Firefox disposable profile NSS" };
      }
      let pairing = await publish(call, 120_000);
      await refresh();
      await status("Fresh").waitFor();
      assert.equal(await page.locator("img").count(), 0);
      assert.match(await page.locator("#built-outcomes").innerText(), /First delivered patch/);
      assert.equal(await page.locator("#built-outcomes time").getAttribute("datetime"), "2026-11-26");
      assert.match(await page.locator("#unlinked-decisions").innerText(), /Schedule decision/);
      assert.match(await page.locator("#read-status").innerText(), /Last read/);
      assert.match(await page.locator("#history-coverage").innerText(), /2026-11-25T01:00:00.000Z.*2026-11-27T23:10:00.000Z/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await page.locator('[data-session="archived"], [data-session="legacy-archive"]').count(), 0);
      assert.deepEqual(await page.locator("#overview .metric dd").allTextContents(), ["3", "0", "1", "2"]);
      assert.equal(await page.locator('[data-session="finished"]').count(), 1);
      const next = page.locator('[data-session="worker"] .fact').filter({ hasText: "Next step" });
      assert.deepEqual(await next.locator("a").evaluateAll((anchors) => anchors.map(({ href, textContent }) => [href, textContent])),
        [[repository + "/commit/cafebabe", "cafebabe"]]);
      assert.match(await next.textContent(), /deadline and deadbeef as text/);
      const delivery = page.locator("#built-outcomes");
      assert.equal(await delivery.getByRole("link", { name: /Draft pull request.*PR #163/ }).getAttribute("href"), repository + "/pull/163");
      assert.equal(await delivery.getByRole("link", { name: /Closed issue.*#40/ }).getAttribute("href"), repository + "/issues/40");
      assert.equal(await delivery.getByRole("link", { name: /9d51f135/ }).getAttribute("href"), repository + "/commit/9d51f135");
      assert.equal(await delivery.locator('a[href*="example.invalid"]').count(), 0);
      assert.equal(await delivery.locator('a[href$="/issues/999999"]').count(), 0);
      assert.equal(await delivery.getByRole("link", { name: /Draft pull request.*issue #163/i }).getAttribute("href"),
        repository + "/pull/163");
      assert.match(await delivery.innerText(), /#999999/);
      const explicitIssue = delivery.getByRole("link", { name: /Explicit issue/ });
      assert.equal(await explicitIssue.getAttribute("href"), repository + "/issues/163");
      assert.match(await explicitIssue.locator(".reference-icon").getAttribute("aria-label"), /not recorded/i);
      assert.equal(await page.locator("#unlinked-decisions").getByRole("link", { name: /PR #164/ }).getAttribute("href"),
        repository + "/pull/164");
      assert.equal(await page.locator("#unlinked-decisions").getByRole("link", { name: "deadbeef" }).getAttribute("href"),
        repository + "/commit/deadbeef");
      assert.equal(await page.locator("#unlinked-decisions").getByRole("link", { name: /Merge 165/ }).getAttribute("href"),
        repository + "/pull/165");
      assert.equal(await page.locator("#unlinked-decisions").getByRole("link", { name: "abcdefa" }).getAttribute("href"),
        repository + "/commit/abcdefa");
      const nav = page.getByRole("navigation", { name: "Workstream views" });
      await nav.getByRole("link", { name: "Board", exact: true }).click();
      const board = page.getByRole("region", { name: "Work board" });
      const worker = board.getByRole("button", { name: /Mac dashboard worker/ });
      await worker.focus();
      await page.keyboard.press("Enter");
      const detail = page.getByRole("dialog", { name: /Mac dashboard worker/ });
      await detail.waitFor();
      assert.equal(await detail.getByRole("link", { name: "cafebabe" }).getAttribute("href"), repository + "/commit/cafebabe");
      await page.keyboard.press("Escape");
      await detail.waitFor({ state: "hidden" });
      assert.ok(await worker.evaluate((node) => node === document.activeElement));
      await snapshot("board");
      await nav.getByRole("link", { name: "Canvas", exact: true }).click();
      await page.getByRole("heading", { name: "Work map" }).waitFor();
      await page.getByRole("button", { name: "Zoom out" }).click();
      assert.equal(await page.locator("#canvas-zoom").textContent(), "85%");
      await page.getByText("Recorded connections", { exact: true }).click();
      assert.match(await page.locator(".canvas-evidence").innerText(), /Cookie wait is attached to Mac dashboard worker/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await snapshot("canvas");
      await nav.getByRole("link", { name: "List", exact: true }).click();
      const search = page.getByRole("searchbox", { name: "Find work" });
      await search.fill("finished");
      assert.deepEqual(await page.locator(".session-name strong").allTextContents(), ["Finished worker"]);
      await search.fill("");
      await nav.getByRole("link", { name: "Overview", exact: true }).click();
      await snapshot("populated");
      await page.getByRole("button", { name: "Finished", exact: true }).click();
      assert.deepEqual(await page.locator(".session-name strong").allTextContents(), ["Finished worker"]);
      await page.getByRole("button", { name: "Archived", exact: true }).click();
      assert.deepEqual(await page.locator(".session-name strong").allTextContents(), ["Archived worker #40", "Older archived worker"]);
      await snapshot("archived");
      const filter = page.getByRole("button", { name: "Needs you" });
      await filter.focus();
      await page.keyboard.press("Enter");
      assert.deepEqual(await page.locator("[data-hub-question] h3").allTextContents(), ["Cookie wait", "Unassigned question"]);
      assert.equal(await page.locator(".session:visible").count(), 0);
      await page.getByText("Recommended", { exact: true }).waitFor();
      const checklist = page.locator('[data-hub-question="cookie"]').getByRole("link", { name: /Draft pull request.*the checklist/ });
      assert.equal(await checklist.getAttribute("href"), repository + "/pull/163#proof(a)#check:guide");
      const bareChecklist = page.locator('[data-hub-question="cookie"] a[href$="#direct(b)"]');
      assert.equal(await bareChecklist.getAttribute("href"), repository + "/pull/163#direct(b)");
      const badge = page.locator('[data-hub-question="cookie"]').getByRole("link", { name: /Draft pull request.*CI passed/ });
      assert.equal(await badge.getAttribute("href"), repository + "/pull/163#ci-proof");
      assert.match(await page.locator('[data-hub-question="cookie"]').innerText(),
        /Narrow keeps the longer wait documented while leaving the test in place/);
      assert.equal(await page.locator('[data-hub-question="cookie"] .choice-row').nth(1).locator("code").innerText(), "cookie:  park");
      await snapshot("needs-you");
      assert.equal(native.length, 0);

      const { storeId, grantId, revision } = pairing;
      const codex = await call("pair", { storeId, grantId, revision, requestId: crypto.randomUUID(), questionId: "unknown",
        expectedPairingId: null, pairingProtocol: 2, provider: "codex", url: "codex://threads/5ede960b-9e83-4919-9b47-04bc3d919af8" });
      const links = page.getByRole("link", { name: /^Open (?:chat|Claude connection)$/ });
      const destinations = () => links.evaluateAll(items => items.map(link => link.getAttribute("href")));
      await refresh();
      await links.nth(1).waitFor();
      const claudeLink = page.getByRole("link", { name: "Open Claude connection", exact: true });
      const codexLink = page.getByRole("link", { name: "Open chat", exact: true });
      await assertClaudeHandoffGuidance(page, claudeLink, codexLink);
      await snapshot("claude-handoff");
      const originalDestinations = await destinations();
      await page.evaluate(() => {
        window.resumeSignals = 0;
        for (const type of ["focus", "pageshow"]) window.addEventListener(type, () => window.resumeSignals++);
        document.addEventListener("visibilitychange", () => window.resumeSignals++);
      });
      const viewRoute = "**" + scope + "/view";
      await page.route(viewRoute, route => route.abort("internetdisconnected"));
      await status("Stale").waitFor({ timeout: 22_000 });
      assert.equal(await links.count(), 0);
      assert.equal(await page.getByText("Find the original question in native chat.", { exact: true }).filter({ visible: true }).count(), 2);
      assert.equal(await page.getByText("Check the active conversation in the Claude terminal before replying.", { exact: true })
        .filter({ visible: true }).count(), 0);
      await page.unroute(viewRoute);
      await status("Fresh").waitFor({ timeout: 22_000 });
      assert.deepEqual(await destinations(), originalDestinations);
      assert.equal(await page.evaluate(() => window.resumeSignals), 0);
      assert.equal((await call("meta")).revision, revision);
      await call("unpair", { storeId, grantId, revision, requestId: crypto.randomUUID(), questionId: "unknown",
        expectedPairingId: codex.pairingId, pairingProtocol: 2 });

      await page.evaluate(view => {
        const fetchView = window.fetch;
        const wallClock = Date.now;
        window.heldView = { reads: [], wallClock, restore: () => { window.fetch = fetchView; Date.now = wallClock; } };
        window.fetch = async (target, options) => {
          const response = await fetchView(target, options);
          if (target !== view || !response.ok) return response;
          const body = await response.clone().json();
          await new Promise((release, fail) => window.heldView.reads.push({ body, release, fail }));
          return response;
        };
      }, scope + "/view");
      await refresh();
      await page.waitForFunction(() => window.heldView.reads.length === 1);
      const heldFresh = await page.evaluate(() => window.heldView.reads[0].body);
      assert.equal(heldFresh.state, "fresh");
      assert.ok(heldFresh.remainingMs > 0);
      await page.evaluate(remaining => {
        Date.now = () => window.heldView.wallClock() + remaining + 1000;
        window.heldView.reads[0].release();
      }, heldFresh.remainingMs);
      await status("Stale").waitFor();
      assert.equal(await links.count(), 0);
      await page.evaluate(() => { Date.now = window.heldView.wallClock; });
      await refresh();
      await page.waitForFunction(() => window.heldView.reads.length >= 2);
      await refresh();
      await page.waitForFunction(() => window.heldView.reads.length >= 3);
      const retainedRead = await lastRead();
      await page.waitForFunction(previous => Date.now() > Date.parse(previous), retainedRead);
      await page.evaluate(async () => {
        window.heldView.reads[1].release();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      await status("Stale").waitFor();
      assert.equal(await links.count(), 0);
      assert.equal(await lastRead(), retainedRead);
      await page.evaluate(() => window.heldView.reads[2].release());
      await status("Fresh").waitFor();
      assert.deepEqual(await destinations(), [originalDestinations[0]]);

      await refresh();
      await page.waitForFunction(() => window.heldView.reads.length >= 4);
      const replacement = await call("pair", { storeId, grantId, revision, requestId: crypto.randomUUID(), questionId: pairing.questionId,
        expectedPairingId: pairing.pairingId, pairingProtocol: 2, url: destination });
      pairing = { ...pairing, pairingId: replacement.pairingId };
      await refresh();
      await page.waitForFunction(() => window.heldView.reads.length >= 5);
      await page.evaluate(() => window.heldView.reads[4].release());
      await links.waitFor();
      const replacedDestinations = await destinations();
      const replacementRead = await lastRead();
      assert.equal(new URL(replacedDestinations[0], hub.url).searchParams.get("pairingId"), pairing.pairingId);
      await page.waitForFunction(previous => Date.now() > Date.parse(previous), replacementRead);
      await page.evaluate(async () => {
        window.heldView.reads[3].release();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      assert.deepEqual(await destinations(), replacedDestinations);
      assert.equal(await status("Fresh").count(), 1);
      assert.equal(await lastRead(), replacementRead);

      await refresh();
      await page.waitForFunction(() => window.heldView.reads.length >= 6);
      await refresh();
      await page.waitForFunction(() => window.heldView.reads.length >= 7);
      await page.evaluate(() => window.heldView.reads[6].release());
      await links.waitFor();
      const lastSuccessfulRead = await lastRead();
      await page.waitForFunction(previous => Date.now() > Date.parse(previous), lastSuccessfulRead);
      await page.evaluate(async () => {
        window.heldView.reads[5].fail(new Error("Late diagnostic failure"));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      assert.deepEqual(await destinations(), replacedDestinations);
      assert.equal(await status("Fresh").count(), 1);
      assert.equal(await lastRead(), lastSuccessfulRead);
      await page.evaluate(() => {
        const { remainingMs } = window.heldView.reads[6].body;
        Date.now = () => window.heldView.wallClock() + remainingMs + 1000;
      });
      await page.waitForFunction(() => window.heldView.reads.length >= 8, undefined, { timeout: 22_000 });
      await status("Stale").waitFor();
      await page.getByRole("heading", { name: "Cookie wait" }).waitFor();
      assert.equal(await links.count(), 0);
      await page.evaluate(() => {
        window.heldView.restore();
        window.heldView.reads[7].release();
      });
      await status("Fresh").waitFor();

      await page.route("**" + scope + "/view", (route) => route.fulfill({ status: 503 }));
      await refresh();
      await status("Stale").waitFor();
      await page.getByRole("heading", { name: "Cookie wait" }).waitFor();
      assert.equal(await page.getByRole("link", { name: /^Open (?:chat|Claude connection)$/ }).count(), 0);
      await snapshot("stale");
      await page.unroute("**" + scope + "/view");
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      await page.route("**" + scope + "/view", async (route) => { await gate; await route.continue(); });
      await refresh();
      assert.equal(await page.getByRole("link", { name: /^Open (?:chat|Claude connection)$/ }).count(), 0);
      release();
      await status("Fresh").waitFor();
      await page.unroute("**" + scope + "/view");
      const link = page.getByRole("link", { name: /^Open (?:chat|Claude connection)$/ });
      const old = await link.getAttribute("href");
      await snapshot("recovered");
      const navigation = page.waitForRequest(destination);
      const settled = page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame());
      await link.click({ noWaitAfter: true });
      const attempted = await navigation;
      await settled;
      const headers = await attempted.allHeaders();
      assert.equal(headers.referer, undefined);
      assert.equal(headers.authorization, undefined);
      assert.equal(native.length, 1);
      await page.goto(hub.url.href);
      await status("Fresh").waitFor();

      await link.focus();
      await call("unpair", { ...pairing, expectedPairingId: pairing.pairingId, pairingProtocol: 2, requestId: crypto.randomUUID() });
      await refresh();
      await page.waitForFunction(() => document.activeElement?.id === "sessions-title");
      const refused = await page.goto(new URL(old, hub.url).href);
      assert.equal(refused.status(), 409);
      assert.equal(native.length, 1);
      await page.goto(hub.url.href);
      await status("Fresh").waitFor();
      assert.equal(await page.getByRole("link", { name: /^Open (?:chat|Claude connection)$/ }).count(), 0);

      const deliveryEvidence = page.locator('#built-outcomes a[href$="/pull/1"]');
      await deliveryEvidence.focus();
      const markdown = prepareMarkdown();
      await publish(call, 120_000, { deliveries: markdown.deliveries, references: markdown.references,
        referenceRepository: markdown.referenceRepository, sessions: markdown.sessions,
        questions: [{ ...markdown.questions[0], id: "cookie" }, markdown.questions[1],
          { ...markdown.questions[2], reason: "Read the recorded evidence." }, markdown.questions[3]] });
      await refresh();
      await deliveryEvidence.waitFor({ state: "detached" });
      assert.equal(await page.evaluate(() => document.activeElement?.id), "sessions-title");
      assert.deepEqual(await page.locator("#built-outcomes .outcome-meta a").evaluateAll((links) => links.map((link) => link.href)),
        [repository + "/pull/202", repository + "/pull/204", repository + "/pull/201#event-42"]);
      assert.deepEqual(await page.locator("#built-outcomes .outcome-meta .reference-icon").evaluateAll((icons) =>
        icons.map((icon) => icon.getAttribute("aria-label"))),
      ["Pull request status not recorded", "Merged pull request", "Merged pull request"]);
      assert.deepEqual(await page.locator("#built-outcomes li strong").allTextContents(),
        ["PR #202 delivered", "PR #204 merged", "PR #201 merged"]);
      const foreignTarget = page.locator('[data-hub-question="question-2"] .question-facts dd').first();
      assert.equal(await foreignTarget.innerText(), "PR #163 (example/other)");
      assert.equal(await foreignTarget.locator("a").count(), 0);
      const foreignRevision = page.locator('[data-hub-question="question-2"] .question-facts dd').nth(1);
      assert.equal(await foreignRevision.innerText(), "deadbeef");
      assert.equal(await foreignRevision.locator("a").count(), 0);
      const qualified = page.locator('[data-hub-question="question-4"] .question-facts');
      assert.deepEqual((await qualified.locator("dd").allTextContents()).slice(0, 2), ["example/other#163", "abc1234"]);
      assert.equal(await qualified.locator("a").count(), 0);
      const sourceOnly = page.locator('[data-hub-question="question-3"]').getByRole("link", { name: /Source/ });
      assert.equal(await sourceOnly.getAttribute("href"), repository + "/pull/313");
      assert.equal(await sourceOnly.locator(".reference-icon").getAttribute("aria-label"), "Open pull request");
      const recordedQuestion = page.locator('[data-hub-question="cookie"]');
      assert.deepEqual(await recordedQuestion.locator(".question-facts dd").allTextContents(), ["PR #163", "9d51f135", "Per choice"]);
      assert.equal(await recordedQuestion.getByRole("link", { name: /Open pull request.*PR #163/ }).getAttribute("href"),
        repository + "/pull/163");
      assert.deepEqual(await recordedQuestion.locator(".choice-heading strong").allTextContents(), ["A", "B"]);
      assert.deepEqual(await recordedQuestion.locator("code").evaluateAll((replies) => replies.map((reply) => reply.innerText)),
        ["cookie:  keep", "cookie:  park"]);
      assert.deepEqual(await recordedQuestion.locator(".choice-channel").allTextContents(), ["Reply in Worker", "Reply in Orchestrator"]);
      assert.match(await recordedQuestion.locator(".recommended-option").innerText(), /^A\s+Recommended\b/);
      assert.equal(await recordedQuestion.locator(".option-authority").innerText(), "Allows Update docs");
      assert.equal(await page.locator(".session").count(), 0);
      await page.getByRole("button", { name: "Needs you" }).click();
      await recordedQuestion.waitFor({ state: "visible" });
      const action = recordedQuestion.getByRole("link", { name: /^Open (?:chat|Claude connection)$/ });
      const choice = recordedQuestion.locator(".recommended-option");
      const summary = choice.locator(".choice-summary");
      const reply = choice.locator("code");
      const readLongChoice = async (paired) => {
        for (const size of [{ width: 320, height: 568 }, { width: 844, height: 390 }]) {
          await page.setViewportSize(size);
          if (paired) {
            await action.waitFor({ state: "visible" });
            await filter.focus();
            for (let count = 0; count < 12 && !(await action.evaluate(node => document.activeElement === node)); count++) {
              await page.keyboard.press("Tab");
            }
            assert.ok(await action.evaluate(node => document.activeElement === node));
          } else {
            assert.equal(await action.count(), 0);
          }
          await summary.scrollIntoViewIfNeeded();
          assert.ok(await summary.evaluate(node => {
            const content = document.createRange();
            content.selectNodeContents(node);
            return Array.from(content.getClientRects()).every(box => box.left >= -1 && box.right <= innerWidth + 1);
          }));
          await reply.scrollIntoViewIfNeeded();
          assert.ok(await reply.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
          }));
          assert.equal(await reply.innerText(), "cookie:  keep");
          assert.match(await summary.innerText(), /Preserve the exact decision\./);
          assert.equal(await choice.locator(".option-authority").innerText(), "Allows Update docs");
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
      };
      await readLongChoice(true);
      await page.route("**" + scope + "/view", (route) => route.fulfill({ status: 503 }));
      await refresh();
      await status("Stale").waitFor();
      await readLongChoice(false);
      await page.unroute("**" + scope + "/view");
      await refresh();
      await status("Fresh").waitFor();
      await page.setViewportSize(viewport);

      await page.getByRole("button", { name: "Archived", exact: true }).click();
      const sessionSummary = page.locator(".session summary").first();
      await sessionSummary.focus();
      const previousSession = markdown.sessions[0];
      await publish(call, 120_000, {
        referenceRepository: undefined, references: markdown.references,
        sessions: [{ ...previousSession, name: "Different session #163", state: "done", archived: true }],
        questions: [{ ...markdown.questions[0], id: "cookie", channel: "Fallback",
          options: markdown.questions[0].options.map((option, index) => ({...option, replyChannel: index === 1 ? undefined : "Worker"})) },
          markdown.questions[1]],
      });
      await refresh();
      await page.locator(".session-name strong").filter({ hasText: "Different session #163" }).waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.id), "sessions-title");
      assert.equal(await sessionSummary.locator("a").count(), 0);
      assert.equal(await page.locator('#built-outcomes a[href$="/pull/1"]').count(), 1);
      assert.equal(await page.locator('#built-outcomes a[href$="/pull/163"], #built-outcomes a[href*="/commit/"]').count(), 0);
      await page.getByRole("button", { name: "Needs you" }).click();
      assert.deepEqual(await recordedQuestion.locator(".choice-channel").allTextContents(), ["Reply in Worker", "Reply in Fallback"]);
      assert.equal(await foreignTarget.innerText(), "PR #163 (example/other)");
      assert.equal(await foreignTarget.locator("a").count(), 0);

      await assertQueueSummaryAndSource(page, call);
      await assertApostropheLinks(page, call);

      const expiring = await publish(call, 4_000);
      await refresh();
      await status("Fresh").waitFor();
      await page.getByRole("link", { name: /^Open (?:chat|Claude connection)$/ }).waitFor();
      await link.focus();
      const expiredPath = scope + "/open?" + new URLSearchParams(expiring).toString();
      await status("Stale").waitFor({ timeout: 8_000 });
      assert.equal(await page.evaluate(() => document.activeElement?.id), "sessions-title");
      assert.equal(await page.getByRole("link", { name: /^Open (?:chat|Claude connection)$/ }).count(), 0);
      assert.equal((await page.goto(new URL(expiredPath, hub.url).href)).status(), 409);
      await page.goto(hub.url.href);
      assert.deepEqual(errors, []);
      assert.deepEqual(outgoing, []);

      const retired = hub.url;
      const [unrelatedCertificate, trustedIpCertificate] = await wrongCertificates(fixture, retired);
      hub.close();
      for (const tls of [undefined, unrelatedCertificate, trustedIpCertificate]) {
        const requests = [];
        const controlBody = '<!doctype html><link rel="icon" href="data:,"><p>Trusted IP control</p>';
        const replacement = Bun.serve({ hostname: "127.0.0.1", port: Number(retired.port), ...(tls ? { tls } : {}),
          fetch: (request) => {
            requests.push({ authority: request.headers.get("host"), path: new URL(request.url).pathname,
              authorization: request.headers.has("authorization"), referrer: request.headers.has("referer") });
            return new Response(controlBody, { headers: { "content-type": "text/html" } });
          } });
        const probe = await context.newPage();
        try {
          const expected = [];
          if (tls === trustedIpCertificate) {
            const ip = new URL("/retired-ip-control", retired);
            ip.hostname = "127.0.0.1";
            expected.push({ authority: ip.host, path: ip.pathname, authorization: false, referrer: false });
            const control = await context.newPage();
            try {
              const accepted = await control.goto(ip.href, { timeout: 4_000 });
              assert.equal(accepted?.status(), 200);
              assert.equal(await accepted.text(), controlBody);
            } finally { await control.close(); }
          }
          const error = tls !== trustedIpCertificate ? /ERR_|SSL|SEC_ERROR|PR_END_OF_FILE/i
            : engine === "chromium" ? /ERR_CERT_COMMON_NAME_INVALID/ : /SSL_ERROR_BAD_CERT_DOMAIN/;
          await assert.rejects(probe.goto(retired.href, { timeout: 4_000 }), error);
          assert.deepEqual(requests, expected);
        } finally {
          await probe.close();
          await replacement.stop(true);
        }
      }
      await context.close();
      context = undefined;
      hub = await fixture.start();
      context = await attach();
      const restarted = await context.newPage();
      await restarted.goto(hub.url.href);
      await restarted.locator("#read-status").getByText("Stale", { exact: true }).waitFor();
      await restarted.getByRole("heading", { name: "Cookie wait" }).waitFor();
      assert.equal(await restarted.locator("#built-outcomes time").getAttribute("datetime"), "2026-11-26");
      assert.match(await restarted.locator("#history-coverage").innerText(), /2026-11-25T01:00:00.000Z.*2026-11-27T23:10:00.000Z/);
      assert.equal(await restarted.getByRole("link", { name: /^Open (?:chat|Claude connection)$/ }).count(), 0);
      await restarted.screenshot({ path: join(captures, `${engine}-restarted.png`), fullPage: true });
      console.log(`${engine} ${viewport.width}×${viewport.height}: private hub journey passed`);
    } finally {
      await context?.close();
      hub?.close();
      proxy.close();
      await fixture.close();
    }
  }
  if (trust.chromium && trust.firefox) {
    await writeFile(join(captures, "tls-trust.json"), JSON.stringify(trust, null, 2) + "\n", { flag: "wx" });
  }
}
