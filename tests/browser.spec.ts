import { expect, test } from "@playwright/test";
import { url, owner, viewer, publisher, deliveryCredential, deliveryScopes, fixtureThread, coordinatorUrl, coordinatorOwner, coordinatorCredential } from "./browser-fixture";
import type { FactoryReport } from "../src/view";

test.use({ httpCredentials: { username: "owner", password: owner } });

test("an owner sends a live acceptance from Canvas and sees the durable coordinator receipt", async ({ page, browserName }) => {
  const origin = coordinatorUrl(browserName);
  await page.setExtraHTTPHeaders({ "Tailscale-User-Login": coordinatorOwner });
  await page.goto(origin + "/#canvas/ticket%3A168");
  if (browserName === "firefox") await page.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByRole("button", { name: "Review decision", exact: true }).click();
  const fieldset = page.getByRole("group", { name: "Choose a reply", exact: true });
  await fieldset.getByRole("radio", { name: "Accept this revision" }).check();
  await fieldset.getByRole("button", { name: "Review reply" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm decision reply" });
  await expect(dialog.getByText("I accept revision 89e772f6 for issue #168.", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Fixture orchestrator · Codex on Mac", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  const adapter = (action: string, data = {}) => page.request.post(origin + `/api/v1/local/mac/coordinator/${action}`, {
    headers: { authorization: `Bearer ${coordinatorCredential}` }, data,
  });
  expect(await (await adapter("poll")).json()).toEqual({ waiting: true });
  await fieldset.getByRole("button", { name: "Review reply" }).click();
  await dialog.getByRole("button", { name: "Queue for local review" }).click();
  await expect(dialog).toBeHidden();
  const attempt = await (await adapter("poll")).json();
  expect(attempt).toMatchObject({ thread: fixtureThread, reply: "I accept revision 89e772f6 for issue #168." });
  expect((await adapter("ack", { id: attempt.id, key: attempt.key })).status()).toBe(200);
  await page.goto(origin + "/#decisions/hold-168");
  await page.reload();
  await expect(page.getByText("Queued in the Codex orchestrator chat", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy draft" })).toHaveCount(0);
});

test("work filters persist between Board, List, Canvas and Runs and recover from an empty result", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/#board");
  const board = page.locator("#cockpit-board");
  const finished = page.getByRole("checkbox", { name: "Hide finished" });
  await expect(board.getByText("Current migration", { exact: true })).toBeVisible();
  await expect(board.getByText("Finished deployment", { exact: true })).toHaveCount(0);
  await finished.uncheck();
  await expect(board.getByText("Finished deployment", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "List", exact: true }).click();
  await expect(finished).not.toBeChecked();
  await page.reload();
  await expect(finished).not.toBeChecked();
  await page.getByRole("searchbox", { name: "Search" }).fill("not found");
  await expect(page.getByText("No work matches these filters.")).toBeVisible();
  await page.getByRole("button", { name: "Reset filters" }).click();
  await page.getByLabel("Archive", { exact: true }).selectOption("archived");
  await finished.uncheck();
  await expect(page.locator('#sessions details[data-session="archive"] > summary')).toContainText("Archived worker");
  await page.getByRole("button", { name: "Reset filters" }).click();
  const sessionSummary = page.locator('#sessions details[data-session="current"] > summary');
  await sessionSummary.focus();
  const current = await page.request.get("/api/v1/test/mac/view");
  const { report } = await current.json() as { report: FactoryReport };
  const publication = await page.request.post("/api/v1/test/mac/reports", {
    headers: { authorization: `Bearer ${publisher}` },
    data: { protocol: 1, epoch: "fixture", sequence: 2, report: { ...report,
      sessions: report.sessions.map((session) => session.id === "current" ? { ...session, activity: "Freshly reported status" } : session) } },
  });
  expect(publication.ok()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(sessionSummary).toContainText("Freshly reported status");
  await expect(sessionSummary).toBeFocused();
  await page.getByLabel("Archive", { exact: true }).selectOption("archived");
  await finished.uncheck();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("link", { name: "Sessions", exact: true }).locator("../..").locator("dd")).toHaveText("1");
  await page.getByRole("button", { name: "Reset filters" }).click();
  await page.getByRole("link", { name: "Canvas", exact: true }).click();
  await expect(page.locator("#cockpit-canvas .explorer-body").getByRole("button", { name: /Current migration$/ })).toBeVisible();
  await page.getByRole("link", { name: "Runs", exact: true }).click();
  await expect(page.locator("#cockpit-runs").getByText("CI run #44", { exact: true })).toBeVisible();
  const run = page.locator("#cockpit-runs article").filter({ hasText: "CI run #44" });
  await expect(run.getByRole("link", { name: "Source" })).toHaveAttribute("href", "https://github.com/example/work/actions/runs/44");
  await expect(run.getByRole("link", { name: "Work item" })).toHaveAttribute("href", "https://github.com/example/work/issues/43");
  await expect(page.locator("#cockpit-runs").getByRole("link", { name: /PR #44$/ })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search" }).fill("#45");
  await expect(page.locator("#cockpit-runs").getByText("Mac deployment", { exact: true })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search" }).clear();
  await expect(page.locator("#cockpit-runs").getByText("Published the exact build")).toBeHidden();
  await page.locator("#cockpit-runs .history-group").filter({ hasText: "PR #44 merged" }).getByText("Shared source note", { exact: true }).click();
  await expect(page.locator("#cockpit-runs").getByText("Published the exact build")).toBeVisible();
  await page.getByLabel("Archive", { exact: true }).selectOption("all");
  await expect(page.locator("#cockpit-runs a[href='https://github.com/example/work/issues/41']").first()).toBeVisible();
  await finished.check();
  await page.getByRole("link", { name: "Browse archived sessions" }).click();
  await expect(page.getByLabel("Archive", { exact: true })).toHaveValue("archived");
  await expect(finished).toBeChecked();
  await finished.uncheck();
  await page.getByRole("searchbox", { name: "Search" }).fill("example/work#41");
  await expect(page.locator('#sessions details[data-session="archive"] > summary')).toContainText("Archived worker");
  await page.getByRole("link", { name: "Board", exact: true }).click();
  await expect(board.getByRole("button", { name: /Archived worker/ })).toBeVisible();
  await page.getByRole("link", { name: "Runs", exact: true }).click();
  await expect(page.locator("#cockpit-runs").getByText("Archived worker", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("the owner sees the exact reply before delivery and the enrolled CLI can acknowledge it once", async ({ page, browserName }) => {
  const scope = browserName === "firefox" ? deliveryScopes.firefox : deliveryScopes.chromium;
  const adapter = (action: string, attemptId?: string) => page.request.post(`/api/v1/rehearsal/${scope}/adapter`, {
    headers: { authorization: `Bearer ${deliveryCredential(scope)}` },
    data: { protocol: 2, action, attemptId, bindingId: "fixture-device", provider: "codex", session: fixtureThread, nativeQuestion: "pending-ship",
      nonce: "a".repeat(64) },
  });
  expect(await (await adapter("poll")).json()).toEqual({ waiting: true });
  await page.goto(`/?workspace=rehearsal&workstream=${scope}#canvas/question%3Aship`);
  if (browserName === "firefox") await page.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByRole("button", { name: "Review decision", exact: true }).click();
  await expect(page).toHaveURL(/#canvas\/question%3Aship$/u);
  const reply = page.getByRole("button", { name: "Reply to Worker on Fedora · Test device" });
  const dialog = page.getByRole("dialog", { name: "Confirm decision reply" });
  await reply.click();
  await expect(dialog.getByText("Codex · Worker on Fedora · Test device", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Session " + fixtureThread, { exact: true })).toBeVisible();
  await expect(dialog.getByText("decision: go", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await (await adapter("poll")).json()).toEqual({ waiting: true });
  await reply.click();
  await dialog.getByRole("button", { name: "Send reply" }).click();
  await expect(dialog).toBeHidden();
  const { attempt } = await (await adapter("poll")).json();
  expect(attempt.reply).toBeUndefined();
  expect((await adapter("ack", attempt.id)).status()).toBe(409);
  const { attempt: released } = await (await adapter("take", attempt.id)).json();
  expect(released.reply).toBe("decision: go");
  expect((await adapter("take", attempt.id)).status()).toBe(409);
  expect((await adapter("poll")).status()).toBe(409);
  const reportPath = `/api/v1/rehearsal/${scope}`;
  const { report } = await (await page.request.get(reportPath + "/view")).json();
  const updated = await page.request.post(reportPath + "/reports", { headers: { authorization: `Bearer ${publisher}` },
    data: { protocol: 1, epoch: "fixture", sequence: 2, report: { ...report, questions: [] } } });
  expect(updated.status()).toBe(201);
  expect(await (await adapter("ack", attempt.id)).json()).toMatchObject({ state: "accepted", provider: "codex" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  if (browserName === "firefox") {
    const drawer = page.getByRole("dialog", { name: "Canvas inspector" });
    if (await drawer.isVisible()) await drawer.getByRole("button", { name: "Close details" }).click();
  }
  await page.getByRole("navigation", { name: "Workstream views" }).getByRole("link", { name: /^Decisions/ }).click();
  await expect(page.getByRole("region", { name: "Reply receipts" }).getByText("Codex adapter acknowledged the reply")).toBeVisible();
});

test("the inbox lists authorized sibling decisions before the selected workstream has a report", async ({ page }) => {
  await page.goto("/?workspace=test&workstream=empty#decisions");
  await expect(page.getByRole("link", { name: "Which build should ship?", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Verify the Fedora result?", exact: true })).toBeVisible();
});

test("the Canvas follows a dependency and the inbox shows related evidence before reply choices", async ({ page, browserName }) => {
  const workstream = browserName === "firefox" ? "acceptance-phone" : "acceptance-desktop";
  await page.goto(`/?workspace=triage&workstream=${workstream}#canvas/ticket%3A318`);
  const pane = page.locator("#cockpit-canvas");
  if (browserName === "firefox") await pane.getByRole("button", { name: "Details", exact: true }).click();
  const inspector = pane.getByRole(browserName === "firefox" ? "dialog" : "complementary", { name: "Canvas inspector" });
  await expect(inspector.getByRole("heading", { name: "Scratch placement", exact: true })).toBeVisible();
  await expect(inspector.getByRole("heading", { name: /^Blocked by/ })).toBeVisible();
  await expect(inspector.getByRole("heading", { name: /^Dependencies/ })).toBeVisible();
  await expect(inspector.getByRole("link", { name: "Issue #318", exact: true })).toHaveAttribute("href", "https://github.com/example/work/issues/318");
  await expect(inspector.getByText("Reviewed scope awaits acceptance", { exact: false })).toBeHidden();
  await inspector.getByText("Reported update", { exact: true }).click();
  await expect(inspector.getByText("Reviewed scope awaits acceptance", { exact: false })).toBeVisible();
  const originalNode = pane.locator('.explorer-node[data-canvas-id="ticket:318"]').locator("..");
  const coordinates = await Promise.all([originalNode.getAttribute("x"), originalNode.getAttribute("y")]);
  await inspector.getByRole("button", { name: "Depends on Cleanup integration base" }).click();
  await expect(inspector.locator(".explorer-evidence").getByText("Base available", { exact: true })).toBeVisible();
  await expect(inspector.getByRole("link", { name: "Dependency source" })).toHaveAttribute("href", "https://github.com/example/work/issues/318#issuecomment-99");
  await expect(inspector.locator(".explorer-evidence time")).toHaveCount(1);
  await inspector.getByRole("button", { name: "Focus Cleanup integration base" }).click();
  await expect(inspector.getByRole("heading", { name: "Cleanup integration base", exact: true })).toBeVisible();
  expect(await Promise.all([originalNode.getAttribute("x"), originalNode.getAttribute("y")])).toEqual(coordinates);
  if (browserName === "firefox") await inspector.getByRole("button", { name: "Close details" }).click();
  await pane.getByRole("group", { name: "Canvas view" }).getByRole("button", { name: "List", exact: true }).click();
  await expect(pane.locator("[data-canvas-list]").getByRole("button", { name: "Cleanup integration base", exact: true })).toHaveAttribute("aria-pressed", "true");
  if (browserName === "firefox") {
    const opener = pane.locator("[data-canvas-list]").getByRole("button", { name: "Cleanup integration base", exact: true });
    await opener.press("Enter");
    await inspector.getByRole("button", { name: "Close details" }).press("Enter");
    await expect(opener).toBeFocused();
    await opener.press("Enter");
  }
  await inspector.getByRole("button", { name: "Back to Scratch placement" }).click();
  const review = inspector.getByRole("button", { name: "Review decision" });
  await review.click();
  await expect(page).toHaveURL(/#canvas\/ticket%3A318$/u);
  const question = page.locator("[data-hub-question='question-1']");
  await expect(question.getByText("Use direct command recovery")).toBeVisible();
  await expect(question.getByText("Related context · applicability unverified", { exact: true })).toBeVisible();
  await expect(question.getByRole("group", { name: "Acceptance choices for 90e3aa78" }).getByRole("radio")).toHaveCount(3);
  await inspector.getByRole("button", { name: "Back to item" }).click();
  await expect(review).toBeFocused();
});

test("the narrow Canvas returns keyboard focus to its visible relationship caption", async ({ page, browserName }) => {
  test.skip(browserName !== "firefox", "The caption focus return concerns the narrow inspector drawer.");
  await page.goto("/?workspace=triage&workstream=acceptance-phone#canvas/ticket%3A318");
  const canvas = page.locator("#cockpit-canvas");
  await canvas.getByRole("group", { name: "Canvas view" }).getByRole("button", { name: "Graph", exact: true }).click();
  await canvas.getByRole("button", { name: "Fit", exact: true }).click();
  const caption = canvas.locator("[data-canvas-trace]");
  await expect(caption).toBeVisible();
  await caption.press("Enter");
  const inspector = canvas.getByRole("dialog", { name: "Canvas inspector" });
  await expect(inspector.getByRole("link", { name: "Dependency source" })).toBeVisible();
  await inspector.getByRole("button", { name: "Close details" }).press("Enter");
  await expect(caption).toBeFocused();
});

test("the inbox selects a queue hold and Canvas shares its revision-bound local draft", async ({ page, browserName }) => {
  const path = "/?workspace=triage&workstream=session-navigation";
  await page.goto(path + "#decisions/hold-168");
  const hold = page.locator('[data-owner-hold="168"]');
  await expect(hold.getByRole("heading", { name: "Search measurement" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Scratch placement awaits acceptance/ })).toBeHidden();
  const drafts = hold.getByRole("group", { name: "Acceptance choices for 89e772f6" });
  await drafts.getByRole("radio", { name: "Accept this revision" }).check();
  await drafts.getByRole("button", { name: "Save decision draft" }).click();
  await expect(drafts.getByRole("status")).toHaveText("Draft saved: Accept this revision");
  await expect(drafts.getByText("I accept revision 89e772f6 for issue #168.")).toBeVisible();
  await page.goto(path + "#canvas/ticket%3A168");
  if (browserName === "firefox") await page.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByRole("button", { name: "Review decision", exact: true }).click();
  const inline = page.locator("[data-canvas-decision]:visible").getByRole("group", { name: "Acceptance choices for 89e772f6" });
  await expect(inline.getByRole("radio", { name: "Accept this revision" })).toBeChecked();
  await expect(inline.getByRole("button", { name: /send/i })).toHaveCount(0);
});

test("Canvas keeps shared filters in a compact disclosure and preserves selection", async ({ page }) => {
  await page.goto("/?workspace=triage&workstream=acceptance-desktop#canvas/ticket%3A318");
  const filters = page.getByRole("button", { name: "Filters", exact: true });
  const archive = page.getByLabel("Archive", { exact: true });
  await expect(archive).toBeHidden();
  await filters.press("Enter");
  await expect(archive).toBeVisible();
  await archive.selectOption("all");
  await expect(filters).toContainText("1");
  await archive.press("Escape");
  await expect(archive).toBeHidden();
  await expect(filters).toBeFocused();
  await expect(page.locator('.explorer-node[data-canvas-id="ticket:318"]')).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Runs", exact: true }).click();
  await expect(archive).toBeVisible();
  await expect(archive).toHaveValue("all");
});

test("Canvas searches without moving the map and opens the issue from its recorded session", async ({ page, browserName }) => {
  await page.goto("/?workspace=triage&workstream=session-navigation#canvas/session%3Ascratch-worker");
  const narrow = browserName === "firefox";
  const canvas = page.locator("#cockpit-canvas");
  const graph = canvas.getByRole("region", { name: "Workstream graph" });
  const inspector = canvas.getByRole(narrow ? "dialog" : "complementary", { name: "Canvas inspector" });
  const search = page.getByRole("searchbox", { name: "Search" });
  const initialBounds = await graph.boundingBox();
  await search.fill("Scratch");
  const results = canvas.locator("[data-canvas-results]");
  await expect(results.getByRole("button", { name: "Scratch worker", exact: true })).toBeVisible();
  expect(await graph.boundingBox()).toEqual(initialBounds);
  await search.press("Escape");
  await expect(results).toBeHidden();
  await expect(search).toHaveValue("Scratch");
  if (narrow) await canvas.getByRole("button", { name: "Details" }).click();
  await inspector.getByRole("button", { name: "View work item" }).click();
  await expect(inspector.getByRole("heading", { name: "Scratch placement", exact: true })).toBeVisible();
  await expect(inspector.getByRole("button", { name: "Depends on Cleanup integration base" })).toBeVisible();
  await expect(page).toHaveURL(/#canvas\/ticket%3A318$/u);
});

test("the Canvas camera supports direct zoom, drag, overview navigation and expansion", async ({ page, browserName }) => {
  test.skip(browserName === "firefox", "This checks pointer and wheel input in the desktop fixture");
  await page.goto("/?workspace=triage&workstream=acceptance-desktop#canvas/ticket%3A318");
  const pane = page.locator("#cockpit-canvas");
  const graph = pane.getByRole("region", { name: "Workstream graph" });
  const scene = graph.locator("[data-canvas-scene]");
  await expect(scene).toHaveAttribute("transform", /scale\(/u);
  const bounds = await graph.boundingBox();
  if (!bounds) throw new Error("Graph is not visible");
  const expand = pane.getByRole("button", { name: "Expand neighbors" });
  await expect(expand).toBeVisible();
  const start = await scene.getAttribute("transform");
  await page.mouse.move(bounds.x + 120, bounds.y + 240);
  await page.mouse.wheel(0, -180);
  await expect(scene).not.toHaveAttribute("transform", start!);
  const zoomed = await scene.getAttribute("transform");
  const blank = await graph.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    for (const fraction of [.45, .55, .4, .6, .35]) {
      const point = { x: rect.left + 18, y: rect.top + rect.height * fraction };
      const hit = document.elementFromPoint(point.x, point.y);
      if (hit && element.contains(hit) && !hit.closest("[data-canvas-action]")) return point;
    }
    return undefined;
  });
  if (!blank) throw new Error("No graph background is visible for dragging");
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down();
  await page.mouse.move(blank.x + 75, blank.y + 32, { steps: 4 });
  await page.mouse.up();
  await expect(scene).not.toHaveAttribute("transform", zoomed!);
  const panned = await scene.getAttribute("transform");
  await pane.getByRole("button", { name: /Overview map/ }).click({ position: { x: 13, y: 12 } });
  await expect(scene).not.toHaveAttribute("transform", panned!);
  await expand.click();
  await expect(pane.locator(".explorer-node")).toHaveCount(42);
  await expect(pane.getByRole("complementary", { name: "Canvas inspector" }).getByRole("heading", { name: "Scratch placement", exact: true })).toBeVisible();
});

test("the Canvas inspector reaches dependencies beyond the graph cap with the keyboard", async ({ page, browserName }) => {
  const narrow = browserName === "firefox";
  const workstream = narrow ? "acceptance-phone" : "acceptance-desktop";
  await page.goto(`/?workspace=triage&workstream=${workstream}#canvas/ticket%3A318`);
  const pane = page.locator("#cockpit-canvas");
  if (narrow) await pane.getByRole("button", { name: "Details", exact: true }).click();
  const details = pane.getByRole(narrow ? "dialog" : "complementary", { name: "Canvas inspector" });
  const edge = details.getByRole("button", { name: "Depends on Fixture dependency 92", exact: true });
  const originalNode = pane.locator('.explorer-node[data-canvas-id="ticket:318"]').locator("..");
  const originalCoordinates = await Promise.all([originalNode.getAttribute("x"), originalNode.getAttribute("y")]);
  await expect(edge).toHaveCount(0);
  for (let pageIndex = 0; pageIndex < 7; pageIndex++) {
    await details.getByRole("button", { name: "Show more relationships" }).press("Enter");
  }
  await edge.press("Enter");
  await expect(details.getByRole("link", { name: "Dependency source" })).toBeVisible();
  await details.getByRole("button", { name: "Focus Fixture dependency 92" }).press("Enter");
  await expect(details.getByRole("heading", { name: "Fixture dependency 92", exact: true })).toBeVisible();
  expect(await Promise.all([originalNode.getAttribute("x"), originalNode.getAttribute("y")])).toEqual(originalCoordinates);
  await details.getByRole("button", { name: "Back to Scratch placement" }).press("Enter");
  await expect(details.getByRole("heading", { name: "Scratch placement", exact: true })).toBeVisible();
  expect(await pane.locator(".explorer-node").count()).toBeLessThanOrEqual(30);
  if (!narrow) {
    await pane.getByRole("button", { name: "Fit", exact: true }).click();
    await expect(pane.getByText("Overview scale", { exact: true })).toHaveAttribute("title", "Zoom in or use List to read labels");
    await expect(pane.locator(".explorer-edge-labels text").first()).toHaveCSS("visibility", "hidden");
    await expect(details.getByRole("button", { name: /Depends on .*Cycle partner/ })).toBeVisible();
    await details.getByRole("button", { name: /Depends on .*Cycle partner/ }).press("Enter");
    await details.getByRole("button", { name: "Isolate path" }).press("Enter");
    await expect(pane.locator(".explorer-isolated .explorer-edges .explorer-highlight")).toHaveCount(1);
    await expect(pane.locator("[data-canvas-trace]")).toContainText("Cycle partner");
    await details.getByRole("button", { name: "Show all paths" }).press("Enter");
    await expect(pane.locator(".explorer-isolated")).toHaveCount(0);
    await expect(pane.locator("[data-canvas-trace]")).toContainText("Cycle partner");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => document.documentElement.clientWidth));
});

test("linked issues are searchable across views and neighboring cycle edges retain distinct evidence", async ({ page, browserName }) => {
  const scope = browserName === "firefox" ? "acceptance-phone" : "acceptance-desktop";
  await page.goto(`/?workspace=triage&workstream=${scope}#board`);
  await page.getByRole("searchbox", { name: "Search" }).fill("#318");
  await expect(page.locator("#cockpit-board .board-lane").getByRole("button", { name: /Scratch placement awaits acceptance/ })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search" }).clear();
  await page.goto(`/?workspace=triage&workstream=${scope}#canvas`);
  const canvas = page.locator("#cockpit-canvas");
  if (browserName === "firefox") {
    await canvas.getByRole("group", { name: "Canvas view" }).getByRole("button", { name: "Graph", exact: true }).click();
    await canvas.getByRole("button", { name: "Zoom in", exact: true }).click({ clickCount: 2 });
  }
  const pair = canvas.locator('.explorer-edge-labels text[data-canvas-id^="depends-on:ticket:"]');
  await expect(pair).toHaveCount(2);
  const labels = await pair.evaluateAll((texts) => texts.map((label) => `${label.getAttribute("x")},${label.getAttribute("y")}`));
  expect(new Set(labels).size).toBe(2);
  await pair.first().click();
  const inspector = canvas.getByRole(browserName === "firefox" ? "dialog" : "complementary", { name: "Canvas inspector" });
  await expect(inspector.getByRole("link", { name: "Dependency source" })).toBeVisible();
  if (browserName === "firefox") {
    await inspector.getByRole("button", { name: "Close details" }).click();
    await canvas.getByRole("group", { name: "Canvas view" }).getByRole("button", { name: "List", exact: true }).click();
    const opener = canvas.locator("[data-canvas-list]").getByRole("button", { name: "Scratch placement · Depends on Cycle partner", exact: true });
    await opener.press("Enter");
    await expect(inspector.getByRole("link", { name: "Dependency source" })).toBeVisible();
    await inspector.getByRole("button", { name: "Close details" }).press("Enter");
    await expect(opener).toBeFocused();
  }
});

test("an unavailable refresh keeps the prior evidence and clears its current badge", async ({ page, browserName }) => {
  const scope = browserName === "firefox" ? "acceptance-phone" : "acceptance-desktop";
  let outage = false;
  let useCurrent = false;
  await page.route(`**/api/v1/triage/${scope}/view`, async (route) => {
    if (outage) { await route.fulfill({ status: 503, body: "Fixture source outage" }); return; }
    const response = await route.fetch();
    const view = await response.json();
    if (useCurrent) view.context.questions["question-1"].rows[0].state = "current";
    await route.fulfill({ response, json: view });
  });
  await page.goto(`/?workspace=triage&workstream=${scope}#decisions`);
  const evidence = page.locator('[data-hub-question="question-1"] .decision-evidence');
  await expect(evidence.getByText("Related context · applicability unverified", { exact: true })).toBeVisible();
  outage = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(evidence.getByText("Related context · applicability unverified · Last checked evidence", { exact: true })).toBeVisible();
  outage = false;
  useCurrent = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(evidence.getByText("Current", { exact: true })).toBeVisible();
  outage = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator("#read-status").getByText("Stale", { exact: true })).toBeVisible();
  await expect(evidence.getByText("Applicability unverified · Last checked evidence", { exact: true })).toBeVisible();
  await expect(evidence.getByRole("link", { name: "Evidence source" })).toBeVisible();
  await page.evaluate(() => { location.hash = "#canvas/ticket%3A318"; });
  const selected = page.locator('.explorer-node[data-canvas-id="ticket:318"]');
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  outage = false;
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(page.locator("#read-status").getByText("Fresh", { exact: true })).toBeVisible();
  await expect(selected).toHaveAttribute("aria-pressed", "true");
});

test("an acceptance hold shows choices and keeps its draft bound to the reviewed revision", async ({ page, browserName }) => {
  const workstream = browserName === "firefox" ? "acceptance-phone" : "acceptance-desktop";
  const scope = "/api/v1/triage/" + workstream;
  const writes: string[] = [];
  page.on("request", (request) => { if (request.method() === "POST") writes.push(request.url()); });
  await page.goto("/?workspace=triage&workstream=" + workstream + "#decisions");
  const choices = page.getByRole("group", { name: "Acceptance choices for 90e3aa78" });
  await expect(choices.getByRole("radio")).toHaveCount(3);
  const save = choices.getByRole("button", { name: "Save decision draft" });
  await expect(save).toBeDisabled();
  await choices.getByRole("radio", { name: /Request changes/ }).check();
  await save.click();
  await expect(choices.getByRole("status")).toHaveText("Draft saved: Request changes");
  expect(writes).toEqual([]);
  await page.reload();
  await expect(choices.getByRole("radio", { name: /Request changes/ })).toBeChecked();
  await expect(choices.getByRole("link", { name: /Open issue/ })).toHaveAttribute("href", "https://github.com/example/work/issues/318");
  const { report } = await (await page.request.get(scope + "/view")).json();
  expect((await page.request.post(scope + "/reports", { headers: { authorization: `Bearer ${publisher}` },
    data: { protocol: 1, epoch: "fixture", sequence: 2, report: { ...report, questions: report.questions.map((question: FactoryReport["questions"][number]) =>
      ({ ...question, title: question.title.replace("90e3aa78", "b0e69713"), reason: question.reason.replace("90e3aa78", "b0e69713") })) } } })).status()).toBe(201);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const revised = page.getByRole("group", { name: "Acceptance choices for b0e69713" });
  await expect(revised.getByRole("button", { name: "Save decision draft" })).toBeDisabled();
  await expect(revised.getByRole("radio", { name: /Request changes/ })).not.toBeChecked();
});

test("Runs reveals a shared observation only while both authorized workstreams are selected", async ({ page }) => {
  await page.clock.install();
  await page.goto("/#runs");
  const runs = page.getByRole("region", { name: "Run history" });
  await expect(runs.getByText("Fedora deployment", { exact: true })).toBeVisible();
  const note = runs.getByText("Cross-workstream deployment verification", { exact: true });
  await expect(note).toHaveCount(1);
  const facet = page.getByText("Workstream", { exact: true }).and(page.locator("summary"));
  await facet.click();
  await page.getByRole("checkbox", { name: "fedora", exact: true }).uncheck();
  await expect(runs.getByText("Mac deployment", { exact: true })).toBeVisible();
  await expect(runs.getByText("Fedora deployment", { exact: true })).toHaveCount(0);
  await expect(note).toHaveCount(0);
  await expect(runs.locator('a[href="https://github.com/example/work/pull/45"]')).toBeVisible();
  await page.getByRole("checkbox", { name: "fedora", exact: true }).check();
  await page.getByLabel("Archive", { exact: true }).selectOption("all");
  await page.getByRole("searchbox", { name: "Search" }).fill("#212");
  const foreignIssue = runs.locator('a[href="https://github.com/example/fedora/issues/212"]');
  await expect(foreignIssue).toBeVisible();
  await foreignIssue.focus();
  const refresh = page.waitForResponse((response) => response.url().includes("/history?"));
  await page.clock.fastForward(16_000);
  expect((await refresh).ok()).toBe(true);
  await expect(foreignIssue).toBeFocused();
});

test("the overview opens a reported next step and links its queue hold to GitHub", async ({ page }) => {
  await page.goto("/#overview-view");
  const nextSteps = page.getByRole("region", { name: "Next steps" });
  await nextSteps.getByRole("button", { name: /Manual sign-off/ }).click();
  const detail = page.getByRole("dialog", { name: "Manual sign-off" });
  await expect(detail.getByText("Reviewed draft awaits acceptance")).toBeVisible();
  await expect(detail.getByRole("link", { name: /issue #42/i })).toHaveAttribute("href", "https://github.com/example/work/issues/42");
  await expect(detail.getByRole("button", { name: /send reply/i })).toHaveCount(0);
});

test("Overview filters ordinary next steps and keeps reported holds discoverable", async ({ page }) => {
  await page.goto("/?workspace=triage&workstream=acceptance-desktop#overview-view");
  const next = page.getByRole("region", { name: "Next steps" });
  const ordinary = next.getByRole("button", { name: /Cycle partner/ });
  await expect(ordinary).toBeVisible();
  await page.getByRole("searchbox", { name: "Search" }).fill("Scratch placement");
  await expect(ordinary).toHaveCount(0);
  await expect(next.getByRole("button", { name: /Scratch placement/ })).toBeVisible();
});

test("a successful scoped refresh removes evidence from the open hold detail", async ({ page }) => {
  let allowed = true;
  await page.route("**/api/v1/test/mac/view", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const checkedAt = new Date().toISOString();
    body.context.holds[42] = allowed ? { coverage: "complete", rows: [{
      title: "Mixed scope ruling", revision: "standing", subject: "https://github.com/example/work/issues/42", key: "release", state: "current",
      source: { kind: "issue", url: "https://github.com/example/work/issues/42#issuecomment-99", excerpt: "Mixed scope excerpt",
        digest: "a".repeat(64), checkedAt, expiresAt: new Date(Date.now() + 600000).toISOString() },
    }] } : { coverage: "complete", rows: [] };
    await route.fulfill({ response, json: body });
  });
  await page.goto("/#overview-view");
  await page.getByRole("region", { name: "Next steps" }).getByRole("button", { name: /Manual sign-off/ }).click();
  const details = page.getByRole("dialog", { name: "Manual sign-off" });
  await expect(details.getByText("Mixed scope excerpt")).toBeVisible();
  allowed = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(details.getByText("Mixed scope excerpt")).toHaveCount(0);
  await expect(details.getByRole("link", { name: "Evidence source" })).toHaveCount(0);
  await expect(details.getByRole("link", { name: /Open issue #42/ })).toBeVisible();
});

test("Runs clears revoked sibling history and keeps its authorized local source", async ({ page }) => {
  await page.clock.install();
  let revoked = false;
  await page.route("**/api/v1/test/mac/history?*", (route) => revoked && new URL(route.request().url()).searchParams.getAll("workstream").includes("fedora") ?
    route.fulfill({ status: 404 }) : route.continue());
  await page.route("**/api/v1/workstreams", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (revoked) body.workstreams = body.workstreams.filter(({ workstream }: { workstream: string }) => workstream !== "fedora");
    await route.fulfill({ response, json: body });
  });
  await page.goto("/#runs");
  const runs = page.getByRole("region", { name: "Run history" });
  await expect(runs.getByText("Fedora deployment", { exact: true })).toBeVisible();
  await runs.locator(".shared-note").filter({ hasText: "Cross-workstream deployment verification" }).getByText("Shared source note", { exact: true }).click();
  await expect(runs.getByText("Cross-workstream deployment verification", { exact: true })).toBeVisible();
  revoked = true;
  await page.clock.fastForward(16_000);
  await expect(runs.getByText("Fedora deployment", { exact: true })).toHaveCount(0);
  await expect(runs.getByText("Cross-workstream deployment verification", { exact: true })).toHaveCount(0);
  await expect(runs.locator('a[href="https://github.com/example/work/pull/45"]')).toBeVisible();
});

test("Canvas keeps Graph focus on refresh and returns from a search result to the selected List row", async ({ page, browserName }) => {
  let title = "Scratch worker";
  await page.route("**/api/v1/triage/session-navigation/view", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.context.canvas.nodes.find(({ id }: { id: string }) => id === "session:scratch-worker").title = title;
    await route.fulfill({ response, json: body });
  });
  await page.goto("/?workspace=triage&workstream=session-navigation#canvas/session%3Ascratch-worker");
  const canvas = page.locator("#cockpit-canvas");
  const node = canvas.locator('.explorer-node[data-canvas-id="session:scratch-worker"]');
  await node.focus();
  title = "Renamed scratch worker";
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(node).toHaveAccessibleName(/Renamed scratch worker/);
  await expect(node).toBeFocused();
  await canvas.getByRole("group", { name: "Canvas view" }).getByRole("button", { name: "List", exact: true }).click();
  const row = canvas.locator("[data-canvas-list]").getByRole("button", { name: "Renamed scratch worker", exact: true });
  await row.focus();
  title = "Latest scratch worker";
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(canvas.locator("[data-canvas-list]").getByRole("button", { name: title, exact: true })).toBeFocused();
  if (browserName === "firefox") {
    await canvas.getByRole("searchbox", { name: "Search" }).fill("Scratch placement");
    await canvas.locator("[data-canvas-results]").getByRole("button", { name: "Scratch placement", exact: true }).press("Enter");
    const drawer = canvas.getByRole("dialog", { name: "Canvas inspector" });
    await drawer.getByRole("button", { name: "Close details" }).press("Enter");
    await expect(canvas.locator("[data-canvas-list]").getByRole("button", { name: "Scratch placement", exact: true })).toBeFocused();
  }
});

test("assigned issues and linked runs remain useful across work views", async ({ page }) => {
  await page.goto("/?workspace=triage&workstream=session-navigation#board");
  await page.getByRole("searchbox", { name: "Search" }).fill("Check assigned placement");
  await expect(page.locator("#cockpit-board").getByRole("button", { name: /Check assigned placement/ })).toBeVisible();
  await page.getByRole("navigation", { name: "Workstream views" }).getByRole("link", { name: "List", exact: true }).click();
  await expect(page.locator("#sessions").getByRole("link", { name: /Check assigned placement/ })).toBeVisible();
  await page.goto("/#runs");
  const run = page.locator("#cockpit-runs article").filter({ hasText: "Issue-linked run" });
  await expect(run.getByRole("link", { name: "Work item" })).toHaveAttribute("href", "https://github.com/example/work/issues/42");
});

test("Board preserves the focused assigned issue across a published update", async ({ page, browserName }) => {
  const workstream = browserName === "firefox" ? "board-focus-phone" : "board-focus-desktop";
  await page.goto(`/?workspace=triage&workstream=${workstream}#board`);
  const assigned = page.locator('#cockpit-board [data-work-kind="ticket"][data-work-id="320"]');
  await expect(assigned).toBeVisible();
  await assigned.focus();
  const scope = "/api/v1/triage/" + workstream;
  const { report } = await (await page.request.get(scope + "/view")).json() as { report: FactoryReport };
  const response = await page.request.post(scope + "/reports", { headers: { authorization: `Bearer ${publisher}` },
    data: { protocol: 1, epoch: "fixture", sequence: 2, report: { ...report,
      queue: report.queue?.map((row) => row.number === 320 ? { ...row, title: "Updated assigned placement" } : row) } } });
  expect(response.status()).toBe(201);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(assigned).toContainText("Updated assigned placement");
  await expect(assigned).toBeFocused();
});

test("List and the Canvas inspector preserve focus on the same recorded item and evidence after renames", async ({ page, browserName }) => {
  const workstream = browserName === "firefox" ? "refresh-focus-phone" : "refresh-focus-desktop";
  const path = `/?workspace=triage&workstream=${workstream}`;
  const scope = `/api/v1/triage/${workstream}`;
  const { report } = await (await page.request.get(scope + "/view")).json() as { report: FactoryReport };
  const publish = async (sequence: number, snapshot: FactoryReport) => {
    const result = await page.request.post(scope + "/reports", { headers: { authorization: `Bearer ${publisher}` },
      data: { protocol: 1, epoch: "fixture", sequence, report: snapshot } });
    expect(result.status()).toBe(201);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  };
  await page.goto(path + "#list");
  const session = page.locator('#sessions details[data-session="scratch-worker"]');
  const summary = session.locator("summary");
  await summary.click();
  await summary.focus();
  const renamed = { ...report, sessions: report.sessions.map((row) => ({ ...row, name: "Renamed scratch worker" })) };
  await publish(2, renamed);
  await expect(summary).toContainText("Renamed scratch worker");
  await expect(session).toHaveAttribute("open", "");
  await expect(summary).toBeFocused();
  const issue = page.locator('#sessions .queued-ticket a[href="https://github.com/example/work/issues/320"]');
  await issue.focus();
  const renamedIssue = { ...renamed, queue: renamed.queue?.map((row) => row.number === 320 ? { ...row, title: "Renamed assigned placement" } : row) };
  await publish(3, renamedIssue);
  await expect(issue).toContainText("Renamed assigned placement");
  await expect(issue).toBeFocused();
  await page.goto(path + "#canvas/ticket%3A318");
  const canvas = page.locator("#cockpit-canvas");
  if (browserName === "firefox") await canvas.getByRole("button", { name: "Details", exact: true }).click();
  const inspector = canvas.getByRole(browserName === "firefox" ? "dialog" : "complementary", { name: "Canvas inspector" });
  await inspector.getByRole("button", { name: "Depends on Cleanup integration base" }).click();
  const evidence = inspector.getByRole("link", { name: "Dependency source" });
  await evidence.focus();
  await publish(4, { ...renamedIssue, queue: renamedIssue.queue?.map((row) => row.number === 318 ? { ...row, title: "Scratch placement revised" } : row) });
  await expect(inspector.getByRole("heading", { name: "Scratch placement revised", exact: true })).toBeVisible();
  await expect(evidence).toHaveAttribute("href", "https://github.com/example/work/issues/318#issuecomment-99");
  await expect(evidence).toBeFocused();
});

test("Decisions and the Canvas acceptance form preserve keyboard focus across a hold title refresh", async ({ page, browserName }) => {
  const workstream = browserName === "firefox" ? "decision-focus-phone" : "decision-focus-desktop";
  const path = `/?workspace=triage&workstream=${workstream}`;
  const scope = `/api/v1/triage/${workstream}`;
  const { report } = await (await page.request.get(scope + "/view")).json() as { report: FactoryReport };
  const publish = async (sequence: number, title: string) => {
    const result = await page.request.post(scope + "/reports", { headers: { authorization: `Bearer ${publisher}` }, data: { protocol: 1,
      epoch: "fixture", sequence, report: { ...report, queue: report.queue?.map((row) => row.number === 168 ? { ...row, title } : row) } } });
    expect(result.status()).toBe(201);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  };
  await page.goto(path + "#decisions/hold-168");
  const hold = page.locator('[data-owner-hold="168"]');
  const source = hold.getByRole("link", { name: "Open issue #168" });
  await source.focus();
  await publish(2, "Search measurement clarified");
  await expect(hold.getByRole("heading", { name: "Search measurement clarified" })).toBeVisible();
  await expect(source).toBeFocused();
  await page.goto(path + "#canvas/ticket%3A168");
  if (browserName === "firefox") await page.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByRole("button", { name: "Review decision", exact: true }).click();
  const canvasHold = page.locator('[data-canvas-decision] [data-owner-hold="168"]');
  const radio = canvasHold.getByRole("radio", { name: "Accept this revision" });
  await radio.focus();
  await publish(3, "Search measurement updated");
  await expect(canvasHold.getByRole("heading", { name: "Search measurement updated" })).toBeVisible();
  await expect(radio).toBeFocused();
});

test("the sample receiver acknowledges a chosen reply without changing the workstream", async ({ page }) => {
  await page.goto("/#decisions");
  const before = await (await page.request.get("/api/v1/test/mac/view")).json();
  await page.getByText("Test a reply", { exact: true }).click();
  const buttons = page.getByRole("region", { name: "Try a reply" });
  await buttons.getByRole("button", { name: "Choose wait for another update" }).click();
  const confirmation = page.getByRole("dialog", { name: "Confirm decision reply" });
  await expect(confirmation.getByText("Factory test receiver", { exact: true })).toBeVisible();
  await expect(confirmation.getByText("rehearsal: wait", { exact: true })).toBeVisible();
  await confirmation.getByRole("button", { name: "Confirm test reply" }).click();
  await expect(buttons.getByRole("status")).toContainText("Test receiver accepted rehearsal: wait.");
  const wrongOrigin = await page.request.post("/api/v1/rehearsal", { headers: {
    origin: "https://foreign.example", "x-factory-rehearsal-choice": "wait",
  } });
  expect(wrongOrigin.status()).toBe(403);
  const after = await (await page.request.get("/api/v1/test/mac/view")).json();
  expect(after.revision).toBe(before.revision);
  expect(after.report.questions).toEqual(before.report.questions);
  await page.getByRole("navigation", { name: "Workstream views" }).getByRole("link", { name: "Canvas", exact: true }).click();
  await page.getByRole("button", { name: "Test a reply", exact: true }).click();
  const sample = page.locator("[data-canvas-decision]:visible").getByRole("region", { name: "Try a reply" });
  await sample.getByRole("button", { name: "Choose inspect the result" }).click();
  await expect(confirmation.getByText("rehearsal: inspect", { exact: true })).toBeVisible();
  await confirmation.getByRole("button", { name: "Confirm test reply" }).click();
  await expect(sample.getByRole("status")).toContainText("Test receiver accepted rehearsal: inspect.");
  const canvasAfter = await (await page.request.get("/api/v1/test/mac/view")).json();
  expect(canvasAfter.revision).toBe(before.revision);
  expect(canvasAfter.report.questions).toEqual(before.report.questions);
});

test("owner and viewer see every allowed choice and a separate queue hold", async ({ browser, page }) => {
  await page.goto("/#overview-view");
  await expect(page.getByRole("heading", { name: "Needs you" })).toBeVisible();
  const finished = page.getByRole("checkbox", { name: "Hide finished" });
  await finished.uncheck();
  await page.getByRole("searchbox", { name: "Search" }).fill("not the pending decision");
  const inboxMetric = page.getByRole("link", { name: "Needs you", exact: true });
  await expect(inboxMetric.locator("../..").locator("dd")).toHaveText("2");
  await inboxMetric.click();
  await expect(page.getByRole("searchbox", { name: "Search" })).toHaveValue("");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await expect(finished).not.toBeChecked();
  await finished.press("Escape");
  await expect(page.getByRole("heading", { name: "Which build should ship?" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Verify the Fedora result?" })).toHaveAttribute("href", /workstream=fedora#decisions\/fedora-check/);
  await expect(page.getByText("decision: wait", { exact: true })).toBeVisible();
  await expect(page.getByText("decision: go", { exact: true })).toBeVisible();
  await expect(page.getByText("Planner on Mac", { exact: true })).toBeVisible();
  await expect(page.getByText("Worker on Fedora", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Claude connection" })).toHaveAttribute("href", /pairingId=wait-pair/);
  await expect(page.getByRole("link", { name: "Open chat", exact: true })).toHaveAttribute("href", /pairingId=go-pair/);
  await expect(page.getByRole("region", { name: /Queue holds/ }).getByText("Manual sign-off")).toBeVisible();
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByLabel("Archive", { exact: true }).selectOption("all");
  await page.getByRole("searchbox", { name: "Search" }).fill("arbitrary search");
  await page.getByRole("link", { name: "Board", exact: true }).click();
  await page.getByRole("navigation", { name: "Workstream views" }).getByRole("link", { name: /^Decisions/ }).click();
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await expect(page.getByLabel("Archive", { exact: true })).toHaveValue("all");
  await expect(page.getByRole("searchbox", { name: "Search" })).toHaveValue("arbitrary search");
  await expect(page.getByRole("button", { name: /send/i })).toHaveCount(0);
  const reader = await browser.newContext({ httpCredentials: { username: "viewer", password: viewer } });
  try {
    const viewerPage = await reader.newPage();
    await viewerPage.goto(`${url}/#decisions`);
    await expect(viewerPage.getByRole("heading", { name: "Which build should ship?" })).toBeVisible();
    await expect(viewerPage.getByRole("link", { name: "Verify the Fedora result?" })).toHaveCount(0);
    await expect(viewerPage.getByText("Planner on Mac", { exact: true })).toHaveCount(0);
    const denied = await reader.request.post(`${url}/api/v1/test/mac/reports`, { data: {} });
    expect(denied.status()).toBe(401);
    const foreign = await reader.request.get(`${url}/api/v1/test/other/view`);
    expect(foreign.status()).toBe(404);
  } finally {
    await reader.close();
  }
});
