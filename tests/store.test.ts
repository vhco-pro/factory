import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reportStore } from "../src/store";
import { privateWorkspace, streamConfig } from "../src/private-api";
import { publishWorkstream } from "../src/publish";
import { validateHubReport } from "../src/ledger";
import { factoryHandler } from "../src/server";

const origin = "https://factory.example";
const key = (word: string) => word.repeat(5);
const viewer = key("reader");
const publisher = key("publisher");
const report = { schemaVersion: 1, workspaceId: "local", workstreamId: "mac", source: "Fixture workstream",
  observedAt: "2026-12-16T00:00:00Z", historyCoverage: "unknown", sessions: [], questions: [], deliveries: [], decisions: [] };

test("the live API scopes publishers and viewers, rejects delayed reports and keeps aged state read-only", async () => {
  const store = reportStore(":memory:");
  let now = Date.parse(report.observedAt) + 1_000;
  const route = privateWorkspace(store, { origin, clock: () => now, streams: [{ workspace: "local", workstream: "mac",
    epoch: "current", publisher, owner: key("owner"), viewer, maxAgeMs: 120_000 }] });
  const base = "/api/v1/local/mac";
  const auth = { authorization: `Basic ${btoa(`viewer:${viewer}`)}` };
  const publish = (sequence: number, body: unknown = report, token = publisher) => route(new Request(origin + base + "/reports", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ protocol: 1, epoch: "current", sequence, report: body }),
  }));
  expect((await publish(2)).status).toBe(201);
  expect((await publish(2)).status).toBe(200);
  expect((await publish(2, { ...report, source: "Changed" })).status).toBe(409);
  expect((await publish(1)).status).toBe(409);
  expect((await publish(3, { ...report, workstreamId: "other" })).status).toBe(422);
  expect((await publish(3, report, viewer)).status).toBe(401);
  expect(await (await route(new Request(origin + base + "/view", { headers: auth }))).json()).toMatchObject({ state: "fresh", revision: 1 });
  expect((await route(new Request(origin + "/api/v1/local/other/view", { headers: auth }))).status).toBe(404);
  expect((await route(new Request(origin + base + "/view", { headers: { authorization: `Bearer ${publisher}` } }))).status).toBe(401);
  now += 121_000;
  expect(await (await route(new Request(origin + base + "/view", { headers: auth }))).json()).toMatchObject({ state: "stale", revision: 1, pairings: [] });
  expect((await publish(3)).status).toBe(422);
  store.close();
});

test("the standalone CLI publishes the incumbent vh-adlc preparation envelope to its exact workstream", async () => {
  const store = reportStore(":memory:");
  const route = privateWorkspace(store, { origin, clock: () => Date.parse(report.observedAt) + 1_000,
    streams: [{ workspace: "local", workstream: "mac", epoch: "current", publisher, owner: key("owner"), viewer }] });
  const prepared = JSON.stringify({ schemaVersion: 1, command: "prepare", status: "prepared", report }) + "\n";
  const receipt = await publishWorkstream({ origin, epoch: "current", sequence: 1, credential: publisher, bytes: prepared },
    (url, init) => route(new Request(url, init)));
  expect(receipt).toMatchObject({ status: 201, receipt: { status: "accepted", revision: 1 } });
  const read = store.read("local", "mac", "current");
  expect(read?.report).toMatchObject({ ...report, observedAt: "2026-12-16T00:00:00.000Z" });
  store.close();
});

test("only the owner can open the currently approved Claude or Codex conversation", async () => {
  const store = reportStore(":memory:");
  const question = { id: "open", sessionId: null, title: "Accept the reviewed plan?", reason: "The owner can choose", target: null, channel: null,
    options: [{ id: "accept", label: "Accept", detail: "Use the reviewed plan", reply: "accept plan", replyChannel: "Claude planner" },
      { id: "hold", label: "Hold", detail: "Wait for a review", reply: "hold plan", replyChannel: "Codex review" }] };
  const second = { ...question, id: "codex" };
  const normalized = validateHubReport({ ...report, questions: [question, second] });
  const sha = (index: number) => createHash("sha256").update(JSON.stringify(normalized.questions[index])).digest("hex");
  const destinations = ["https://claude.ai/code/session_Fixture", "codex://threads/0f000000-0000-4000-8000-000000000001"];
  const streams = streamConfig([{ workspace: "local", workstream: "mac", epoch: "current", publisher, owner: key("owner"), viewer,
    pairings: [{ id: "pair-c", questionId: "open", choiceId: "accept", label: "Claude planner", provider: "claude", digest: sha(0), url: destinations[0] },
      { id: "pair-hold", questionId: "open", choiceId: "hold", label: "Codex review", provider: "codex", digest: sha(0), url: destinations[1] },
      { id: "pair-x", questionId: "codex", provider: "codex", digest: sha(1), url: destinations[1] }] }]);
  const route = privateWorkspace(store, { origin, streams, clock: () => Date.parse(report.observedAt) + 1000 });
  const base = "/api/v1/local/mac";
  const publish = (sequence: number, questions: unknown[]) => route(new Request(origin + base + "/reports", { method: "POST",
    headers: { authorization: `Bearer ${publisher}`, "content-type": "application/json" },
    body: JSON.stringify({ protocol: 1, epoch: "current", sequence, report: { ...report, questions } }) }));
  expect((await publish(1, [question, second])).status).toBe(201);
  const click = (questionId: string, pairingId: string, username = "owner") => {
    const query = new URLSearchParams({ storeId: "local/mac/current", grantId: "current", revision: "1", questionId, pairingId });
    return route(new Request(origin + base + "/open?" + query, { headers: { authorization: `Basic ${btoa(`${username}:${username === "owner" ? key("owner") : viewer}`)}` } }));
  };
  expect((await click("open", "pair-c")).headers.get("location")).toBe(destinations[0]);
  expect((await click("open", "pair-hold")).headers.get("location")).toBe(destinations[1]);
  expect((await click("codex", "pair-x")).status).toBe(409);
  expect((await click("open", "pair-c", "viewer")).status).toBe(401);
  expect((await click("open", "pair-x")).status).toBe(409);
  expect((await publish(2, [{ ...question, title: "Replace the plan?" }, second])).status).toBe(201);
  expect((await click("open", "pair-c")).status).toBe(409);
  store.close();
});

test("mixed history notes and sibling names never enter a scoped view", async () => {
  const store = reportStore(":memory:");
  const route = privateWorkspace(store, { origin, clock: () => Date.parse(report.observedAt) + 1_000,
    streams: [{ workspace: "local", workstream: "mac", epoch: "current", publisher, owner: key("owner"), viewer }] });
  const mixed = { ...report, deliveries: [{ id: "associated", title: "One scoped delivery", recordedAt: report.observedAt,
    source: "https://github.com/example/work/pull/42", detail: "Sensitive duplicate content" }],
    observations: { associated: { id: "mixed", workstreams: ["mac", "hidden-sibling"], note: "Sensitive duplicate content" } } };
  const submitted = await route(new Request(origin + "/api/v1/local/mac/reports", { method: "POST",
    headers: { authorization: `Bearer ${publisher}`, "content-type": "application/json" },
    body: JSON.stringify({ protocol: 1, epoch: "current", sequence: 1, report: mixed }) }));
  expect(submitted.status).toBe(201);
  const view = await route(new Request(origin + "/api/v1/local/mac/view", { headers: { authorization: `Basic ${btoa(`viewer:${viewer}`)}` } }));
  const body = await view.text();
  expect(body).toContain("https://github.com/example/work/pull/42");
  expect(body).not.toContain("Sensitive duplicate content");
  expect(body).not.toContain("hidden-sibling");
  const history = (selection: string) => route(new Request(origin + "/api/v1/local/mac/history?" + selection,
    { headers: { authorization: `Basic ${btoa(`viewer:${viewer}`)}` } }));
  const ownHistory = await history("workstream=mac");
  expect(ownHistory.status).toBe(200);
  expect(await ownHistory.text()).not.toContain("Sensitive duplicate content");
  const unauthorized = await history("workstream=mac&workstream=hidden-sibling");
  const missing = await history("workstream=mac&workstream=absent");
  expect(unauthorized.status).toBe(404);
  expect(await unauthorized.text()).toBe(await missing.text());
  store.close();
});

test("the private dashboard opens the caller's authorized workstream and conceals sibling existence", async () => {
  const store = reportStore(":memory:");
  const api = privateWorkspace(store, { origin, streams: [
    { workspace: "local", workstream: "mac", epoch: "current", publisher, owner: key("owner"), viewer },
    { workspace: "local", workstream: "second", epoch: "current", publisher: key("others"), owner: key("second") },
  ] });
  const handle = factoryHandler({ assetRoot: process.cwd(), origin: new URL(origin), privateApi: api, privateScope: "/api/v1/local/mac" });
  const request = (path: string, password: string) => handle(new Request(origin + path, { headers: { authorization: `Basic ${btoa(`owner:${password}`)}` } }));
  const second = await request("/dashboard-config.js", key("second"));
  expect(second.status).toBe(200);
  expect(await second.text()).toContain("/api/v1/local/second");
  expect((await request("/?workspace=local&workstream=second", key("second"))).status).toBe(200);
  const sibling = await request("/api/v1/local/second/view", key("owner"));
  const absent = await request("/api/v1/local/absent/view", key("owner"));
  expect(sibling.status).toBe(404);
  expect(absent.status).toBe(sibling.status);
  expect(await sibling.text()).toBe(await absent.text());
  const adapter = (scope: string) => handle(new Request(origin + `/api/v1/local/${scope}/adapter`, {
    method: "POST", headers: { authorization: `Basic ${btoa(`owner:${key("owner")}`)}`, "content-type": "application/json" },
    body: "{}",
  }));
  const siblingAdapter = await adapter("second");
  const absentAdapter = await adapter("absent");
  expect(siblingAdapter.status).toBe(absentAdapter.status);
  expect(await siblingAdapter.text()).toBe(await absentAdapter.text());
  const membershipResponse = await request("/api/v1/workstreams", key("owner"));
  expect(await membershipResponse.json()).toEqual({ workstreams: [{ workspace: "local", workstream: "mac" }] });
  store.close();
});

test("legacy reports keep scoped evidence but omit free prose without note provenance", async () => {
  const store = reportStore(":memory:");
  const route = privateWorkspace(store, { origin, clock: () => Date.parse(report.observedAt) + 1_000,
    streams: [{ workspace: "local", workstream: "mac", epoch: "current", publisher, owner: key("owner"), viewer }] });
  const outline = { ...report, deliveries: [{ id: "legacy", title: "Legacy delivery", recordedAt: report.observedAt,
    source: "https://github.com/example/work/pull/42", detail: "Legacy note without scope" }] };
  store.publish({ workspace: "local", workstream: "mac", epoch: "current", sequence: 1, report: validateHubReport(outline),
    wire: new TextEncoder().encode(JSON.stringify(outline)), receivedAt: Date.parse(report.observedAt) });
  const view = () => route(new Request(origin + "/api/v1/local/mac/view", {
    headers: { authorization: `Basic ${btoa(`viewer:${viewer}`)}` } }));
  const retained = await (await view()).text();
  expect(retained).toContain("https://github.com/example/work/pull/42");
  expect(retained).not.toContain("Legacy note without scope");
  const publication = await route(new Request(origin + "/api/v1/local/mac/reports", { method: "POST",
    headers: { authorization: `Bearer ${publisher}`, "content-type": "application/json" },
    body: JSON.stringify({ protocol: 1, epoch: "current", sequence: 2, report: outline }) }));
  expect(publication.status).toBe(201);
  const body = await (await view()).text();
  expect(body).toContain("https://github.com/example/work/pull/42");
  expect(body).not.toContain("Legacy note without scope");
  store.close();
});

test("a new publication epoch retains earlier history without exposing its old questions", async () => {
  const store = reportStore(":memory:");
  const now = Date.parse(report.observedAt) + 1_000;
  const route = (epoch: string) => privateWorkspace(store, { origin, clock: () => now,
    streams: [{ workspace: "local", workstream: "mac", epoch, publisher, owner: key("owner") }] });
  const call = (epoch: string, path: string, snapshot?: unknown) => route(epoch)(new Request(origin + "/api/v1/local/mac/" + path, {
    method: snapshot ? "POST" : "GET",
    headers: { authorization: snapshot ? `Bearer ${publisher}` : `Basic ${btoa(`owner:${key("owner")}`)}`,
      "content-type": "application/json" },
    ...(snapshot ? { body: JSON.stringify({ protocol: 1, epoch, sequence: 1, report: snapshot }) } : {}),
  }));
  const old = { ...report, questions: [{ id: "older", sessionId: null, title: "Old question", reason: "Historical", options: [] }],
    deliveries: [{ id: "old", title: "Old delivery", recordedAt: report.observedAt, source: "https://github.com/example/work/pull/42" }] };
  expect((await call("first", "reports", old)).status).toBe(201);
  expect((await call("second", "reports", report)).status).toBe(201);
  const current = await (await call("second", "view")).json();
  expect(current.report.questions).toEqual([]);
  expect(current.report.deliveries).toEqual([]);
  const response = await (await call("second", "history?workstream=mac")).json();
  expect(response.reports.flatMap(({ deliveries }: { deliveries: unknown[] }) => deliveries)).toMatchObject([
    { id: "old", source: "https://github.com/example/work/pull/42" },
  ]);
  expect(JSON.stringify(response)).not.toContain("Old question");
  store.close();
});

test("successive partial reports retain history from an existing store with original IDs and links", async () => {
  const directory = mkdtempSync(join(tmpdir(), "factory-history-upgrade-"));
  const path = join(directory, "reports.sqlite");
  let store = reportStore(path);
  const now = Date.parse(report.observedAt) + 1_000;
  const owner = key("owner");
  const api = () => privateWorkspace(store, { origin, clock: () => now,
    streams: [{ workspace: "local", workstream: "mac", epoch: "current", publisher, owner }] });
  const publish = (sequence: number, snapshot: unknown) => api()(new Request(origin + "/api/v1/local/mac/reports", {
    method: "POST", headers: { authorization: `Bearer ${publisher}`, "content-type": "application/json" },
    body: JSON.stringify({ protocol: 1, epoch: "current", sequence, report: snapshot }),
  }));
  const history = () => api()(new Request(origin + "/api/v1/local/mac/history?workstream=mac",
    { headers: { authorization: `Basic ${btoa("owner:" + owner)}` } }));
  const delivery = { id: "retained", title: "Complete delivery", recordedAt: report.observedAt, source: "https://github.com/example/work/pull/42" };
  const complete = { ...report, historyCoverage: "complete", deliveries: [delivery] };
  const partial = { ...report, historyCoverage: "partial", deliveries: [] };
  try {
    expect((await publish(1, complete)).status).toBe(201);
    store.close();
    // Reproduce the incumbent schema using only our disposable fixture.
    const old = new Database(path);
    old.exec("DROP TABLE IF EXISTS report_history");
    old.close();
    store = reportStore(path);
    expect((await publish(2, partial)).status).toBe(201);
    expect((await publish(2, partial)).status).toBe(200);
    expect(store.read("local", "mac", "current")?.report.deliveries).toEqual([]);
    const read = await (await history()).json();
    expect(read.reports.flatMap(({ deliveries }: { deliveries: unknown[] }) => deliveries))
      .toMatchObject(validateHubReport(complete).deliveries);
    // A later correction supersedes the earlier description of the same stable ID.
    expect((await publish(3, { ...complete, deliveries: [{ ...delivery, title: "Corrected delivery" }] })).status).toBe(201);
    store.close();
    store = reportStore(path);
    const corrected = await (await history()).json();
    expect(corrected.reports.flatMap(({ deliveries }: { deliveries: unknown[] }) => deliveries))
      .toMatchObject([{ ...validateHubReport(complete).deliveries[0], title: "Corrected delivery" }]);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
