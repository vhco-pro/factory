import { expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digestValue, dispatchJournal } from "../src/dispatch";
import { privateWorkspace, streamConfig } from "../src/private-api";
import { reportStore } from "../src/store";
import { validateHubReport } from "../src/ledger";
import { waitForDecision, waitingRequest, type WaitConfig } from "../src/decision-wait";
import type { PrivateView } from "../src/view";

test("dispatch journal only returns an answer once, including across restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "factory-journal-"));
  const file = join(dir, "dispatch.sqlite");
  const marker = join(dir, "independent-marker.sqlite");
  const older = join(dir, "old-journal.sqlite");
  try {
    expect(() => dispatchJournal(file)).toThrow();
    const first = dispatchJournal(file, true, marker);
    const request = { scope: "local/mac", question: "decision", gate: "native-wait-a", choice: "go", provider: "claude" as const,
      confirmation: "intent-a", now: 10, expires: 30 };
    const attempt = first.reserve(request)!;
    expect(first.reserve(request)).toEqual(attempt);
    expect(first.reserve({ ...request, choice: "wait", confirmation: "intent-b" })).toBeNull();
    first.close();
    copyFileSync(file, older);
    const active = dispatchJournal(file, false, marker);
    expect(active.claim(request.scope, request.question, "native-wait-b", 11, () => true)).toBeNull();
    expect(active.claim(request.scope, request.question, request.gate, 11, () => false)).toBeNull();
    expect(active.claim(request.scope, request.question, request.gate, 11, () => true)).toEqual({ id: attempt.id, choiceId: "go" });
    expect(active.acknowledge(request.scope, request.question, request.gate, attempt.id, 12)).toBeNull();
    expect(active.take(request.scope, request.question, request.gate, attempt.id, 12, () => "decision: go"))
      .toEqual({ id: attempt.id, choiceId: "go", reply: "decision: go" });
    active.close();
    expect(() => dispatchJournal(older, false, marker)).toThrow("does not cover");
    expect(() => dispatchJournal(file, false, join(dir, "missing-marker.sqlite"))).toThrow();

    const restarted = dispatchJournal(file, false, marker);
    expect(restarted.claim(request.scope, request.question, request.gate, 12, () => true)).toBeNull();
    expect(restarted.take(request.scope, request.question, request.gate, attempt.id, 12, () => "duplicate")).toBeNull();
    expect(restarted.status(request.scope, request.question, 31)?.state).toBe("unconfirmed");
    expect(restarted.acknowledge(request.scope, request.question, "native-wait-b", attempt.id, 32)).toBeNull();
    expect(restarted.acknowledge(request.scope, request.question, request.gate, attempt.id, 33)?.state).toBe("accepted");
    restarted.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the owner confirms one exact waiting CLI gate and the sibling receives no reply", async () => {
  const origin = "https://factory.example";
  const scope = "/api/v1/local/mac";
  const store = reportStore(":memory:");
  const journal = dispatchJournal(":memory:", true);
  const owner = "fixture-owner-only-secret-491";
  const publisher = "fixture-publisher-only-secret-491";
  const codexThread = "0f000000-0000-4000-8000-000000000001";
  const options = [{ id: "claude", label: "Use Claude", detail: "Use the first waiting chat", reply: "choose claude", replyChannel: "Claude A" },
    { id: "codex", label: "Use Codex", detail: "Use the second waiting chat", reply: "choose codex", replyChannel: "Codex B" }];
  const report = { schemaVersion: 1, workspaceId: "local", workstreamId: "mac", source: "Fixture",
    observedAt: new Date().toISOString(), historyCoverage: "unknown", sessions: [], deliveries: [], decisions: [], questions: [
      { id: "pick", sessionId: null, title: "Which path?", reason: "The owner chooses", target: null, channel: null, options },
    ] };
  const hash = digestValue(JSON.stringify(validateHubReport(report).questions[0]));
  const make = (provider: "claude" | "codex"): WaitConfig => ({ origin, workspace: "local", workstream: "mac", bindingId: provider,
    provider, credential: `fixture-device-only-${provider}-491`, session: provider === "codex" ? codexThread : "session-claude",
    nativeQuestion: `gate-${provider}` });
  const claude = make("claude");
  const codex = make("codex");
  const pairings = [
    { id: "pair-claude", questionId: "pick", choiceId: "claude", provider: "claude", url: "https://claude.ai/code/session_Fixture", digest: hash, label: "Claude A" },
    { id: "pair-codex", questionId: "pick", choiceId: "codex", provider: "codex", url: "codex://threads/" + codexThread, digest: hash },
  ];
  const delivery = [claude, codex].map((config) => ({ id: config.bindingId, device: `test-${config.bindingId}`, account: "fixture-account",
    credential: config.credential, session: config.session, nativeQuestion: config.nativeQuestion, pairing: `pair-${config.bindingId}` }));
  expect(() => streamConfig([{ workspace: "local", workstream: "mac", epoch: "current", owner, publisher, pairings,
    delivery: [{ ...delivery[1], session: "unrelated-session" }] }])).toThrow("approved Codex thread");
  const streams = streamConfig([{ workspace: "local", workstream: "mac", epoch: "current", owner, publisher, pairings, delivery }]);
  const serve = privateWorkspace(store, { streams, origin, journal });
  const transport = (url: URL, init: RequestInit) => serve(new Request(url, init));
  const request = (route: string, method: string, secret: string, data?: unknown, proof?: string) => serve(new Request(origin + scope + route, {
    method, headers: { authorization: secret, "Content-Type": "application/json", "Origin": origin, ...(proof ? { "X-Factory-Confirmation": proof } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}),
  }));
  const ownerAuth = `Basic ${btoa(`owner:${owner}`)}`;
  expect((await request("/reports", "POST", `Bearer ${publisher}`, { protocol: 1, epoch: "current", sequence: 1, report })).status).toBe(201);
  const view = async () => await (await request("/view", "GET", ownerAuth)).json() as PrivateView;
  expect((await view()).delivery?.offers).toEqual([]);
  const candidate = waitForDecision(claude, { timeoutMs: 2000, pollMs: 10, fetchAdapter: transport });
  const sibling = waitForDecision(codex, { timeoutMs: 200, pollMs: 10, fetchAdapter: transport }).catch(() => undefined);
  try {
    let offers = (await view()).delivery!.offers;
    for (let attempt = 0; offers.length < 2 && attempt < 20; attempt++) {
      await Bun.sleep(5);
      offers = (await view()).delivery!.offers;
    }
    expect(offers.map(({ provider }) => provider).sort()).toEqual(["claude", "codex"]);
    expect(offers.find(({ provider }) => provider === "codex")).toMatchObject({ label: codexThread, session: codexThread });
    const { proof, bindingId, questionId, choiceId, revision } = offers.find(({ provider }) => provider === "claude")!;
    const intent = { bindingId, questionId, choiceId, revision };
    expect((await request("/confirm", "POST", `Bearer ${publisher}`, intent, proof)).status).toBe(401);
    expect((await request("/confirm", "POST", ownerAuth, { ...intent, reply: "unreviewed" }, proof)).status).toBe(422);
    expect((await request("/confirm", "POST", ownerAuth, intent)).status).toBe(403);
    expect((await request("/confirm", "POST", ownerAuth, intent, proof)).status).toBe(200);
    const received = await candidate;
    expect(received.reply).toBe("choose claude");
    await expect(waitingRequest(codex, { action: "ack", attemptId: received.attemptId, nonce: received.nonce }, transport)).rejects.toThrow("409");
    expect(await waitingRequest(claude, { action: "ack", attemptId: received.attemptId, nonce: received.nonce }, transport)).toMatchObject({ state: "accepted" });
    expect(await sibling).toBeUndefined();
    expect((await view()).delivery?.statuses).toEqual([{ id: received.attemptId, choiceId: "claude", provider: "claude", state: "accepted", questionId: "pick" }]);
    expect((await view()).delivery?.offers).toEqual([]);

    const refreshedQuestion = { ...report.questions[0], id: "pick-again" };
    const refreshedReport = { ...report, questions: [refreshedQuestion] };
    const refreshedDigest = digestValue(JSON.stringify(validateHubReport(refreshedReport).questions[0]));
    const refreshedStreams = streamConfig([{ workspace: "local", workstream: "mac", epoch: "current", owner, publisher,
      pairings: pairings.map((pairing) => ({ ...pairing, questionId: refreshedQuestion.id, digest: refreshedDigest })), delivery }]);
    const endpoint = privateWorkspace(store, { streams: refreshedStreams, origin, journal });
    const makeRequest = (route: string, method: string, auth: string, body?: unknown, proof?: string) =>
      endpoint(new Request(origin + scope + route, { method, headers: { authorization: auth, origin, "Content-Type": "application/json",
        ...(proof ? { "X-Factory-Confirmation": proof } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    const publish = (sequence: number, current = refreshedReport) => makeRequest("/reports", "POST", `Bearer ${publisher}`,
      { protocol: 1, epoch: "current", sequence, report: current });
    expect((await publish(2)).status).toBe(201);
    const adapter = (action: string, attemptId?: string) =>
      waitingRequest(claude, { action, attemptId, nonce: "b".repeat(64) }, (url, init) => endpoint(new Request(url, init)));
    const poll = () => adapter("poll");
    expect(await poll()).toEqual({ waiting: true });
    const currentView = await (await makeRequest("/view", "GET", ownerAuth)).json() as PrivateView;
    const next = currentView.delivery!.offers[0];
    expect((await makeRequest("/confirm", "POST", ownerAuth, {
      bindingId: next.bindingId, questionId: next.questionId, choiceId: next.choiceId, revision: next.revision,
    }, next.proof)).status).toBe(200);
    const claimed = await poll() as { attempt: { id: string; choiceId: string } };
    expect(claimed.attempt).toEqual({ id: expect.any(String), choiceId: "claude" });
    await expect(adapter("ack", claimed.attempt.id)).rejects.toThrow("409");
    expect((await publish(3, { ...refreshedReport, questions: [] })).status).toBe(201);
    await expect(adapter("take", claimed.attempt.id)).rejects.toThrow("409");
    await expect(adapter("ack", claimed.attempt.id)).rejects.toThrow("409");
  } finally {
    await Promise.allSettled([candidate, sibling]);
    store.close();
    journal.close();
  }
});

test("restoring an older report cannot replay accepted and unconfirmed replies after reconnect", async () => {
  const directory = mkdtempSync(join(tmpdir(), "factory-dispatch-restore-"));
  const reports = join(directory, "reports.sqlite");
  const dispatch = join(directory, "dispatch.sqlite");
  const marker = join(directory, "independent-marker.sqlite");
  const olderReports = join(directory, "backup-reports.sqlite");
  const olderDispatch = join(directory, "backup-dispatch.sqlite");
  const origin = "https://factory.example";
  const scope = "/api/v1/test/restore";
  let now = Date.now();
  const owner = "fixture-restore-owner-secret";
  const publisher = "fixture-restore-publish-secret";
  const cases: ("accepted" | "unconfirmed")[] = ["accepted", "unconfirmed"];
  const report = validateHubReport({ schemaVersion: 1, workspaceId: "test", workstreamId: "restore", source: "Restore fixture",
    observedAt: new Date(now).toISOString(), historyCoverage: "unknown", sessions: [], decisions: [], deliveries: [],
    questions: cases.map((id) => ({ id, title: "Test " + id, reason: "Synthetic restore test", sessionId: null,
      options: [{ id: "go", label: "Go", detail: "Fixture choice", reply: "fixture: " + id }] })) });
  const clients = cases.map((id, index): WaitConfig => ({ origin, workspace: "test", workstream: "restore", bindingId: id,
    provider: "codex", credential: "fixture-restore-device-" + id, nativeQuestion: "test-" + id,
    session: "0f000000-0000-4000-8000-00000000000" + (index + 1) }));
  const grants = clients.map(({ bindingId, credential, session, nativeQuestion }) => ({ id: bindingId, credential, session, nativeQuestion,
    device: "Test device", account: "test-account", pairing: bindingId }));
  const pairings = clients.map(({ bindingId, session }, index) => ({ id: bindingId, questionId: bindingId, provider: "codex",
    url: "codex://threads/" + session, digest: digestValue(JSON.stringify(report.questions[index])) }));
  const streams = streamConfig([{ workspace: "test", workstream: "restore", epoch: "one", owner, publisher, pairings, delivery: grants }]);
  const replacementOwner = "fixture-current-owner-secret";
  const currentStreams = streamConfig([{ workspace: "test", workstream: "restore", epoch: "one", owner: replacementOwner,
    publisher, pairings, delivery: grants }]);
  let store: ReturnType<typeof reportStore> | undefined;
  let journal: ReturnType<typeof dispatchJournal> | undefined;
  function endpoint(access = streams) {
    return privateWorkspace(store!, { origin, streams: access, journal, clock: () => now });
  }
  function close() {
    store?.close();
    journal?.close();
    store = journal = undefined;
  }
  function call(service: ReturnType<typeof privateWorkspace>, route: string, auth: string, data?: unknown, proof?: string) {
    return service(new Request(origin + scope + route, { method: data ? "POST" : "GET",
      headers: { authorization: auth, origin, "content-type": "application/json", ...(proof ? { "x-factory-confirmation": proof } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}) }));
  }
  const ownerAuth = "Basic " + btoa("owner:" + owner);
  const currentOwnerAuth = "Basic " + btoa("owner:" + replacementOwner);
  const view = async (service: ReturnType<typeof privateWorkspace>, auth = ownerAuth) => await (await call(service, "/view", auth)).json() as PrivateView;
  const adapter = (service: ReturnType<typeof privateWorkspace>, client: WaitConfig, action: string, nonce: string, attemptId?: string) =>
    waitingRequest(client, { action, nonce, attemptId }, (url, init) => service(new Request(url, init)));
  try {
    store = reportStore(reports);
    journal = dispatchJournal(dispatch, true, marker);
    expect((await call(endpoint(), "/reports", "Bearer " + publisher, { protocol: 1, epoch: "one", sequence: 1, report })).status).toBe(201);
    close();
    copyFileSync(reports, olderReports);
    copyFileSync(dispatch, olderDispatch);
    store = reportStore(reports);
    journal = dispatchJournal(dispatch, false, marker);
    const active = endpoint();
    const attempts: string[] = [];
    for (const [index, client] of clients.entries()) {
      const nonce = String(index + 1).repeat(64);
      expect(await adapter(active, client, "poll", nonce)).toEqual({ waiting: true });
      const offer = (await view(active)).delivery!.offers.find(({ bindingId }) => bindingId === client.bindingId)!;
      const { bindingId, questionId, choiceId, revision, proof } = offer;
      expect((await call(active, "/confirm", ownerAuth, { bindingId, questionId, choiceId, revision }, proof)).status).toBe(200);
      const { attempt } = await adapter(active, client, "poll", nonce) as { attempt: { id: string } };
      attempts.push(attempt.id);
      expect(await adapter(active, client, "take", nonce, attempt.id)).toMatchObject({ attempt: { reply: "fixture: " + client.bindingId } });
      if (index === 0) expect(await adapter(active, client, "ack", nonce, attempt.id)).toMatchObject({ state: "accepted" });
    }
    now += 61_000;
    expect((await view(active)).delivery?.statuses.map(({ state }) => state)).toEqual(cases);
    expect((await call(active, "/reports", "Bearer " + publisher,
      { protocol: 1, epoch: "one", sequence: 2, report: { ...report, questions: [] } })).status).toBe(201);
    close();

    expect(() => dispatchJournal(olderDispatch, false, marker)).toThrow("does not cover");
    store = reportStore(olderReports);
    // The independently retained access state replaces the revoked owner on restore.
    const readOnly = endpoint(currentStreams);
    for (const route of ["/view", "/history?workstream=restore", "/attention"]) {
      expect((await call(readOnly, route, ownerAuth)).status).toBe(401);
      expect((await call(readOnly, route, currentOwnerAuth)).status).toBe(200);
    }
    expect((await view(readOnly, currentOwnerAuth)).report?.questions).toHaveLength(2);
    expect((await view(readOnly, currentOwnerAuth)).delivery).toBeUndefined();
    await expect(adapter(readOnly, clients[0], "poll", "f".repeat(64))).rejects.toThrow("404");
    expect((await call(readOnly, "/confirm", currentOwnerAuth, {})).status).toBe(404);

    journal = dispatchJournal(dispatch, false, marker);
    const recovered = endpoint(currentStreams);
    expect((await call(recovered, "/view", ownerAuth)).status).toBe(401);
    expect((await view(recovered, currentOwnerAuth)).delivery?.statuses.map(({ state }) => state)).toEqual(cases);
    expect((await view(recovered, currentOwnerAuth)).delivery?.offers).toEqual([]);
    for (const [index, client] of clients.entries()) {
      await expect(adapter(recovered, client, "poll", "f".repeat(64))).rejects.toThrow("409");
      await expect(adapter(recovered, client, "take", String(index + 1).repeat(64), attempts[index])).rejects.toThrow("409");
    }
    expect((await view(recovered, currentOwnerAuth)).delivery?.offers).toEqual([]);
  } finally {
    close();
    rmSync(directory, { recursive: true, force: true });
  }
});
