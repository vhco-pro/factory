import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { reportStore } from "../src/store";
import { privateWorkspace, streamConfig } from "../src/private-api";
import { publishWorkstream } from "../src/publish";
import { validateHubReport } from "../src/ledger";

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
    options: [{ id: "accept", label: "Accept", detail: "Use the reviewed plan" }] };
  const second = { ...question, id: "codex" };
  const normalized = validateHubReport({ ...report, questions: [question, second] });
  const sha = (index: number) => createHash("sha256").update(JSON.stringify(normalized.questions[index])).digest("hex");
  const destinations = ["https://claude.ai/code/session_Fixture", "codex://threads/0f000000-0000-4000-8000-000000000001"];
  const streams = streamConfig([{ workspace: "local", workstream: "mac", epoch: "current", publisher, owner: key("owner"), viewer,
    pairings: [{ id: "pair-c", questionId: "open", provider: "claude", digest: sha(0), url: destinations[0] },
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
  expect((await click("codex", "pair-x")).headers.get("location")).toBe(destinations[1]);
  expect((await click("open", "pair-c", "viewer")).status).toBe(401);
  expect((await click("open", "pair-x")).status).toBe(409);
  expect((await publish(2, [{ ...question, title: "Replace the plan?" }, second])).status).toBe(201);
  expect((await click("open", "pair-c")).status).toBe(409);
  store.close();
});
