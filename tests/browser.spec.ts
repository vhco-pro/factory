import { expect, test } from "@playwright/test";
import { owner, viewer, publisher } from "./browser-fixture";
import type { FactoryReport } from "../src/view";

test.use({ httpCredentials: { username: "owner", password: owner } });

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
  await expect(page.locator("#sessions").getByText("Archived worker", { exact: true })).toBeVisible();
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
  await expect(page.locator("#cockpit-canvas").getByText("Current migration", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Runs", exact: true }).click();
  await expect(page.locator("#cockpit-runs").getByText("CI run #44", { exact: true })).toBeVisible();
  const run = page.locator("#cockpit-runs article").filter({ hasText: "CI run #44" });
  await expect(run.getByRole("link", { name: "Source" })).toHaveAttribute("href", "https://github.com/example/work/actions/runs/44");
  await expect(page.locator("#cockpit-runs").getByRole("link", { name: /PR #44$/ })).toBeVisible();
  await expect(page.locator("#cockpit-runs").getByText("Published the exact build")).toBeHidden();
  await page.locator("#cockpit-runs").getByText("Shared source note", { exact: true }).click();
  await expect(page.locator("#cockpit-runs").getByText("Published the exact build")).toBeVisible();
  expect(errors).toEqual([]);
});

test("owner and viewer see every allowed choice and a separate queue hold", async ({ browser, page }) => {
  await page.goto("/#overview-view");
  await expect(page.getByRole("heading", { name: "Needs you" })).toBeVisible();
  const finished = page.getByRole("checkbox", { name: "Hide finished" });
  await finished.uncheck();
  await page.getByRole("searchbox", { name: "Search" }).fill("not the pending decision");
  const inboxMetric = page.getByRole("link", { name: "Needs you", exact: true });
  await expect(inboxMetric.locator("../..").locator("dd")).toHaveText("1");
  await inboxMetric.click();
  await expect(page.getByRole("searchbox", { name: "Search" })).toHaveValue("");
  await expect(finished).not.toBeChecked();
  await expect(page.getByRole("heading", { name: "Which build should ship?" })).toBeVisible();
  await expect(page.getByText("decision: wait", { exact: true })).toBeVisible();
  await expect(page.getByText("decision: go", { exact: true })).toBeVisible();
  await expect(page.getByText("Planner on Mac", { exact: true })).toBeVisible();
  await expect(page.getByText("Worker on Fedora", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Claude connection" })).toHaveAttribute("href", /pairingId=wait-pair/);
  await expect(page.getByRole("link", { name: "Open chat", exact: true })).toHaveAttribute("href", /pairingId=go-pair/);
  await expect(page.getByRole("region", { name: /Queue holds/ }).getByText("Manual sign-off")).toBeVisible();
  await expect(page.getByRole("button", { name: /send/i })).toHaveCount(0);
  const reader = await browser.newContext({ httpCredentials: { username: "viewer", password: viewer } });
  try {
    const viewerPage = await reader.newPage();
    await viewerPage.goto("http://127.0.0.1:4330/#decisions");
    await expect(viewerPage.getByRole("heading", { name: "Which build should ship?" })).toBeVisible();
    await expect(viewerPage.getByText("Planner on Mac", { exact: true })).toHaveCount(0);
    const denied = await reader.request.post("http://127.0.0.1:4330/api/v1/test/mac/reports", { data: {} });
    expect(denied.status()).toBe(401);
    const foreign = await reader.request.get("http://127.0.0.1:4330/api/v1/test/other/view");
    expect(foreign.status()).toBe(404);
  } finally {
    await reader.close();
  }
});
