import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coordinatorDecisions, coordinatorInbox, type CoordinatorConfig } from "../src/coordinator-inbox";
import { dispatchJournal } from "../src/dispatch";
import { factoryHandler } from "../src/server";
import { prepareMarkdownReport } from "../src/markdown-ledger";
import { nativeReceiptObserved, verifiedNativeDecision } from "../src/coordinator-native";

const origin = new URL("https://factory.example");
const ledger = "https://github.com/example/work/issues/179";
const config: CoordinatorConfig = { ledger, ownerLogin: "owner@example.invalid", credential: "a".repeat(64),
  thread: "00000000-0000-4000-8000-000000000001", device: "Mac", label: "Workstream orchestrator" };
const markdown = `## Queue

- [#168 SEO measurement](https://github.com/example/work/issues/168) reviewed draft 89e772f6 awaits acceptance.

## Open decisions

- [#318](https://github.com/example/work/issues/318) authorize one AC-03-only review at \`da519f7b\` with Codex.

## Sub-sessions

| Feature | State | Next step |
| --- | --- | --- |
`;
function report(body = markdown) {
  const prepared = prepareMarkdownReport(body, { workspaceId: "local", workstreamId: "mac", source: "Workstream", observedAt: new Date().toISOString(), ledgerUrl: ledger });
  return { ...prepared, blockedCoordinatorQuestions: prepared.blockedCoordinatorQuestions, coordinatorSourceText: prepared.coordinatorSourceText };
}

test("live owner acceptance is revision-bound, durable, scoped and released to the enrolled coordinator once", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "factory-coordinator-test-"));
  const journal = join(scratch, "journal.sqlite"), marker = join(scratch, "marker.sqlite");
  dispatchJournal(journal, true, marker).close();
  const oldJournal = join(scratch, "old.sqlite");
  copyFileSync(journal, oldJournal);
  let inbox = coordinatorInbox(config, journal, marker);
  let source = report();
  let fresh = true;
  const handler = () => factoryHandler({ assetRoot: ".", origin, ledgerUrl: ledger, source: async (verify) => {
    if (verify && !fresh) throw new Error("Unavailable"); return source;
  }, coordinator: inbox });
  let route = handler();
  const call = (path: string, method = "GET", body?: object, identity = config.ownerLogin, token?: string) => route(new Request(new URL(`/api/v1/local/mac/${path}`, origin), {
    method, headers: { "Tailscale-User-Login": identity, ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json", Origin: origin.origin, "X-Factory-Coordinator-Confirm": "yes" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }));
  try {
    expect((await (await call("view", "GET", undefined, "other@example.invalid")).json()).coordinator).toBeUndefined();
    const view = (await (await call("view")).json()).coordinator;
    const decision = view.decisions.find(({ subject }: { subject: string }) => subject === "hold-168");
    const question = view.decisions.find(({ subject }: { subject: string }) => subject === "question-1");
    expect(decision.choices[0].reply).toBe("I accept revision 89e772f6 for issue #168.");
    expect(question.choices[0].reply).toContain("authorize one AC-03-only review");
    expect((await call("coordinator/confirm", "POST", { key: decision.key, choiceId: "accept", proof: decision.choices[0].proof }, "other@example.invalid")).status).toBe(403);
    expect((await call("coordinator/poll", "POST", {}, "", "incorrect")).status).toBe(403);
    expect(await (await call("coordinator/confirm", "POST", {})).json()).toMatchObject({ field: "key" });
    expect((await call("coordinator/confirm", "POST", { key: decision.key, choiceId: 1, proof: decision.choices[0].proof })).status).toBe(422);
    expect((await call("coordinator/confirm", "POST", { key: decision.key, choiceId: "accept" })).status).toBe(422);
    fresh = false;
    expect((await call("coordinator/confirm", "POST", { key: decision.key, choiceId: "accept", proof: decision.choices[0].proof })).status).toBe(503);
    fresh = true;
    source = report(markdown.replace("89e772f6", "12345678"));
    expect((await call("coordinator/confirm", "POST", { key: decision.key, choiceId: "accept", proof: decision.choices[0].proof })).status).toBe(409);
    source = report();
    const confirmed = await (await call("coordinator/confirm", "POST", { key: decision.key, choiceId: "accept", proof: decision.choices[0].proof })).json();
    expect(confirmed).toMatchObject({ state: "queued", reply: decision.choices[0].reply });
    expect((await (await call("coordinator/confirm", "POST", { key: decision.key, choiceId: "accept", proof: decision.choices[0].proof })).json()).id).toBe(confirmed.id);
    expect((await call("coordinator/confirm", "POST", { key: decision.key, choiceId: "revise", proof: decision.choices[1].proof })).status).toBe(409);
    inbox.close();
    inbox = coordinatorInbox(config, journal, marker);
    route = handler();
    const claim = await (await call("coordinator/poll", "POST", {}, "", config.credential)).json();
    expect(claim).toMatchObject({ id: confirmed.id, key: decision.key, thread: config.thread, reply: decision.choices[0].reply });
    expect(await (await call("coordinator/poll", "POST", {}, "", config.credential)).json()).toEqual({ waiting: true });
    expect((await call("coordinator/ack", "POST", { key: claim.key, id: claim.id }, "", config.credential)).status).toBe(200);
    expect((await (await call("view")).json()).coordinator.receipts[0]).toMatchObject({ state: "accepted", id: confirmed.id });
    expect(() => coordinatorInbox(config, oldJournal, marker)).toThrow("does not cover");
    const next = await (await call("coordinator/confirm", "POST", { key: question.key, choiceId: "approve", proof: question.choices[0].proof })).json();
    source = report(markdown.replace("authorize one AC-03-only review", "authorize two reviews"));
    expect(await (await call("coordinator/poll", "POST", {}, "", config.credential)).json()).toEqual({ waiting: true });
    route = handler();
    expect((await (await call("view")).json()).coordinator.receipts.find(({ id }: { id: string }) => id === next.id)).toMatchObject({ state: "superseded", subject: "" });
  } finally { inbox.close(); rmSync(scratch, { recursive: true, force: true }); }
});

test("malformed or undeclared reply choices gain no coordinator send authority and reorder does not duplicate a request", () => {
  const original = report();
  const one = coordinatorDecisions(original, ledger).find(({ subject }) => subject === "question-1")!;
  expect(coordinatorDecisions({ ...original, blockedCoordinatorQuestions: ["question-1"] }, ledger).some(({ subject }) => subject === "question-1")).toBe(false);
  const changed = { ...original, questions: original.questions.map((question) => ({ ...question, id: "question-2" })),
    coordinatorSourceText: { ...original.coordinatorSourceText, "question-2": original.coordinatorSourceText["question-1"] } };
  expect(coordinatorDecisions(changed, ledger).find(({ subject }) => subject === "question-2")?.key).toBe(one.key);
});

test("queue reconciliation requires the exact native user message and ignores assistant echoes", () => {
  const marker = "Factory owner decision receipt fixture";
  const reply = "I accept revision 89e772f6 for issue #168.";
  const message = `${reply}\n\n${marker}`;
  const response = (role: string, value: string) => JSON.stringify({ type: "response_item", payload: { type: "message", role, content: [{ text: value }] } });
  expect(nativeReceiptObserved(response("user", message), marker, reply)).toBe(true);
  expect(nativeReceiptObserved(JSON.stringify({ type: "event_msg", payload: { type: "user_message", message } }), marker, reply)).toBe(true);
  expect(nativeReceiptObserved(response("assistant", message), marker, reply)).toBe(false);
  expect(nativeReceiptObserved(response("user", "Unrelated reply\n" + marker), marker, reply)).toBe(false);
});

test("the native host independently matches the entire choice to the enrolled ledger and conversation", () => {
  const snapshot = report();
  const decision = coordinatorDecisions(snapshot, ledger).find(({ subject }) => subject === "hold-168")!;
  const choice = decision.choices[0];
  const attempt = { id: "00000000-0000-4000-8000-000000000002", key: decision.key, thread: config.thread,
    reply: choice.reply, source: decision.source, title: decision.title };
  expect(verifiedNativeDecision(attempt, config.thread, ledger, snapshot)?.choice).toEqual(choice);
  for (const altered of [null, { ...attempt, reply: "Different reply" }, { ...attempt, reply: choice.reply + "\nExtra text" },
    { ...attempt, source: ledger }, { ...attempt, title: "Different request" }, { ...attempt, key: "0".repeat(64) },
    { ...attempt, thread: "00000000-0000-4000-8000-000000000003" }]) {
    expect(verifiedNativeDecision(altered, config.thread, ledger, snapshot)).toBeUndefined();
  }
  expect(verifiedNativeDecision(attempt, config.thread, ledger, report(markdown.replace("89e772f6", "12345678")))).toBeUndefined();
  expect(verifiedNativeDecision(attempt, config.thread, "https://github.com/example/other/issues/179", snapshot)).toBeUndefined();
});

test("replacing the owner or enrolled destination invalidates unclaimed replies", () => {
  const scratch = mkdtempSync(join(tmpdir(), "factory-coordinator-revoke-"));
  const journal = join(scratch, "journal.sqlite"), marker = join(scratch, "marker.sqlite");
  dispatchJournal(journal, true, marker).close();
  let inbox = coordinatorInbox(config, journal, marker);
  const snapshot = report();
  const decision = inbox.view(snapshot, true).decisions.find(({ subject }) => subject === "hold-168")!;
  try {
    expect(inbox.confirm(snapshot, decision.key, "accept", decision.choices[0].proof)?.state).toBe("queued");
    inbox.close();
    inbox = coordinatorInbox({ ...config, ownerLogin: "replacement@example.invalid" }, journal, marker);
    expect(inbox.view(snapshot, true).receipts[0].state).toBe("superseded");
    expect(inbox.hasPending()).toBe(false);
    expect(inbox.take(snapshot)).toBeUndefined();
    expect(inbox.confirm(snapshot, decision.key, "accept", decision.choices[0].proof)).toBeUndefined();
  } finally { inbox.close(); rmSync(scratch, { recursive: true, force: true }); }
});

test("a displayed confirmation cannot be redirected by replacing the enrolled thread before the owner confirms", () => {
  const scratch = mkdtempSync(join(tmpdir(), "factory-coordinator-replace-"));
  const journal = join(scratch, "journal.sqlite"), marker = join(scratch, "marker.sqlite");
  dispatchJournal(journal, true, marker).close();
  let inbox = coordinatorInbox(config, journal, marker);
  const snapshot = report();
  try {
    const displayed = inbox.view(snapshot, true).decisions.find(({ subject }) => subject === "hold-168")!;
    inbox.close();
    inbox = coordinatorInbox({ ...config, thread: "00000000-0000-4000-8000-000000000002", credential: "b".repeat(64) }, journal, marker);
    expect(inbox.confirm(snapshot, displayed.key, "accept", displayed.choices[0].proof)).toBeUndefined();
    expect(inbox.take(snapshot)).toBeUndefined();
    const current = inbox.view(snapshot, true).decisions.find(({ subject }) => subject === "hold-168")!;
    expect(inbox.confirm(snapshot, current.key, "accept", current.choices[0].proof)?.state).toBe("queued");
    expect(inbox.take(snapshot)?.thread).toBe("00000000-0000-4000-8000-000000000002");
  } finally { inbox.close(); rmSync(scratch, { recursive: true, force: true }); }
});

test("a disabled coordinator journal leaves the source view available and disallows confirmation", async () => {
  const handler = factoryHandler({ assetRoot: ".", origin, ledgerUrl: ledger, source: async () => report(), coordinatorUnavailableFor: config.ownerLogin });
  const view = await handler(new Request(new URL("/api/v1/local/mac/view", origin), { headers: { "Tailscale-User-Login": config.ownerLogin } }));
  expect(await view.json()).toMatchObject({ state: "fresh", coordinatorUnavailable: true });
  const denied = await handler(new Request(new URL("/api/v1/local/mac/coordinator/confirm", origin), { method: "POST",
    headers: { Origin: origin.origin, "Tailscale-User-Login": config.ownerLogin }, body: "{}" }));
  expect(denied.status).toBe(405);
});

test("cross-harness replies and a related malformed hold cannot gain coordinator delivery authority", () => {
  const original = report();
  const question = { ...original.questions[0], channel: "Claude orchestrator", options: [
    { id: "yes", label: "Yes", detail: "Approve", reply: "approve" }, { id: "no", label: "No", detail: "Decline", reply: "decline" },
  ] };
  expect(coordinatorDecisions({ ...original, questions: [question] }, ledger).some(({ subject }) => subject === "question-1")).toBe(false);
  const malformed = { ...original, questions: [{ ...original.questions[0], source: "https://github.com/example/work/issues/168" }],
    blockedCoordinatorQuestions: ["question-1"] };
  expect(coordinatorDecisions(malformed, ledger)).toEqual([]);
});

test("qualification after the display boundary appears in the exact reply and a changed clause refuses release", () => {
  const long = markdown.replace("with Codex.", "with Codex. " + "Evidence must be verified before proceeding. ".repeat(18) + "Only the disposable environment is authorized.");
  const initial = report(long);
  const changed = report(long.replace("Only the disposable environment is authorized.", "Production transfer is authorized."));
  expect(initial.questions[0].title).toBe(changed.questions[0].title);
  expect(initial.questions[0].reason).toBe(changed.questions[0].reason);
  const scratch = mkdtempSync(join(tmpdir(), "factory-coordinator-full-source-"));
  const journal = join(scratch, "journal.sqlite"), marker = join(scratch, "marker.sqlite");
  dispatchJournal(journal, true, marker).close();
  const inbox = coordinatorInbox(config, journal, marker);
  try {
    const displayed = inbox.view(initial, true).decisions.find(({ subject }) => subject === "question-1")!;
    const choice = displayed.choices[0];
    expect(choice.reply).toContain("Only the disposable environment is authorized.");
    expect(inbox.confirm(changed, displayed.key, choice.id, choice.proof)).toBeUndefined();
    expect(inbox.confirm(initial, displayed.key, choice.id, choice.proof)?.state).toBe("queued");
    expect(inbox.take(changed)).toBeUndefined();
    expect(inbox.view(changed, true).receipts[0].state).toBe("superseded");
  } finally { inbox.close(); rmSync(scratch, { recursive: true, force: true }); }
});

test("a fenced source clause remains in the displayed authorization and any change invalidates delivery", () => {
  const fenced = markdown.replace("with Codex.", "with Codex.\n\n  ```text\n  Destination: disposable-fixture\n  ```");
  const initial = report(fenced);
  const changed = report(fenced.replace("disposable-fixture", "different-fixture"));
  expect(initial.questions[0].title).toBe(changed.questions[0].title);
  const scratch = mkdtempSync(join(tmpdir(), "factory-coordinator-fence-source-"));
  const journal = join(scratch, "journal.sqlite"), marker = join(scratch, "marker.sqlite");
  dispatchJournal(journal, true, marker).close();
  const inbox = coordinatorInbox(config, journal, marker);
  try {
    const displayed = inbox.view(initial, true).decisions.find(({ subject }) => subject === "question-1")!;
    const choice = displayed.choices[0];
    expect(choice.reply).toContain("Destination: disposable-fixture");
    expect(choice.reply).toContain("```text");
    expect(inbox.confirm(initial, displayed.key, choice.id, choice.proof)?.state).toBe("queued");
    expect(inbox.take(changed)).toBeUndefined();
    expect(inbox.view(changed, true).receipts[0].state).toBe("superseded");
  } finally { inbox.close(); rmSync(scratch, { recursive: true, force: true }); }
});
