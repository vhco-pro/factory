import { factoryHandler } from "../src/server";
import { privateWorkspace, streamConfig } from "../src/private-api";
import { reportStore } from "../src/store";
import { url, owner, viewer, publisher, deliveryCredential, deliveryScopes, fixtureThread, coordinatorUrl, coordinatorOwner, coordinatorCredential } from "./browser-fixture";
import { dispatchJournal } from "../src/dispatch";
import { createHash } from "node:crypto";
import { validateHubReport } from "../src/ledger";
import { coordinatorInbox } from "../src/coordinator-inbox";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (import.meta.main) {
  const origin = new URL(url);
  const store = reportStore(":memory:");
  const observedAt = new Date().toISOString();
  const shared = { id: "shared-two", workstreams: ["mac", "fedora"], note: "Cross-workstream deployment verification" };
  const session = { activity: "Reported status", blockers: [], next: "Inspect the dashboard", owner: "None", host: "Fedora", harness: "Codex", checkedAt: observedAt };
  const report = {
    schemaVersion: 1, workspaceId: "test", workstreamId: "mac", source: "Fixture workstream", observedAt, historyCoverage: "unknown",
    referenceRepository: "https://github.com/example/work",
    sessions: [
      { ...session, id: "current", name: "Current migration", state: "active" },
      { ...session, id: "finished", name: "Finished deployment", state: "done" },
      { ...session, id: "archive", name: "Archived worker", state: "done", archived: true,
        reference: { kind: "issue", number: 41, state: "closed" } },
    ],
    questions: [{ id: "ship", sessionId: "finished", title: "Which build should ship?", reason: "The owner can choose either path.", target: null,
      channel: "Orchestrator", recommendation: "Wait", options: [{ id: "wait", label: "Wait", detail: "Check the build", reply: "decision: wait", replyChannel: "Claude planner", recommended: true },
        { id: "go", label: "Go ahead", detail: "Ship the candidate", reply: "decision: go", replyChannel: "Codex worker" }] }],
    queue: [{ number: 42, title: "Manual sign-off", next: "Reviewed draft awaits acceptance", sessionId: null }], deliveries: [
      { id: "delivery", title: "PR #44 merged", recordedAt: observedAt, source: "https://github.com/example/work/pull/44", detail: "Published the exact build" },
      { id: "shared-mac", title: "Mac deployment", recordedAt: observedAt, source: "https://github.com/example/work/pull/45" },
    ], decisions: [], observations: { delivery: { id: "fixture-delivery", workstreams: ["mac"], note: "Published the exact build" }, "shared-mac": shared },
    recordedRuns: [{ id: "run", title: "CI run #44", state: "done", time: observedAt,
      device: "Fedora", evidence: "https://github.com/example/work/actions/runs/44", workItem: "https://github.com/example/work/issues/43" },
      { id: "linked-run", title: "Issue-linked run", state: "active", time: observedAt, workItem: "https://github.com/example/work/issues/42" }],
  };
  const { recordedRuns, observations, ...legacyReport } = report;
  const triageContext = (workstream: string) => {
    const subject = "https://github.com/example/work/issues/318";
    const source = { kind: "issue", url: subject + "#issuecomment-99", scope: [workstream], digest: "b".repeat(64),
      checkedAt: observedAt, expiresAt: new Date(Date.parse(observedAt) + 3600_000).toISOString(), excerpt: "Use PR 340 as the integration base." };
    return { dependencies: [{ from: subject, to: "https://github.com/example/work/pull/340", title: "Cleanup integration base",
      state: "base-available", source }, { from: subject, to: "https://github.com/example/work/issues/319", title: "Cycle partner", state: "blocked", source },
      { from: "https://github.com/example/work/issues/319", to: subject, title: "Scratch placement", state: "blocked", source },
      ...Array.from({ length: 92 }, (_, index) => ({ from: subject,
      to: `https://github.com/example/work/pull/${5100 + index}`, title: `Fixture dependency ${index + 1}`, state: "unverified", source }))],
      rulings: [{ id: "earlier", title: "Use direct command recovery", subject,
      key: "recovery", revision: "standing", source, relatedTo: { subject, key: "revision-acceptance", revision: "90e3aa78" } }] };
  };
  const digest = createHash("sha256").update(JSON.stringify(validateHubReport(legacyReport).questions[0])).digest("hex");
  const pairings = [
      { id: "wait-pair", questionId: "ship", choiceId: "wait", label: "Planner on Mac", digest,
        provider: "claude", url: "https://claude.ai/code/session_Fixture" },
      { id: "go-pair", questionId: "ship", choiceId: "go", label: "Worker on Fedora", digest,
        provider: "codex", url: "codex://threads/" + fixtureThread },
  ] as const;
  const streams = [{ workspace: "test", workstream: "mac", epoch: "fixture", publisher, owner, viewer, pairings: [...pairings] },
    { workspace: "test", workstream: "fedora", epoch: "fixture", publisher, owner },
    { workspace: "test", workstream: "empty", epoch: "fixture", publisher, owner },
    ...["acceptance-desktop", "acceptance-phone", "session-navigation", "board-focus-desktop", "board-focus-phone",
      "refresh-focus-desktop", "refresh-focus-phone", "decision-focus-desktop", "decision-focus-phone"].map((workstream) => ({ workspace: "triage", workstream, epoch: "fixture", publisher, owner })),
    ...Object.values(deliveryScopes).map((workstream) => ({
      workspace: "rehearsal", workstream, epoch: "fixture", publisher, owner, viewer, pairings: [...pairings],
      delivery: [{ id: "fixture-device", device: "Test device", account: "fixture", session: fixtureThread, nativeQuestion: "pending-ship",
        pairing: "go-pair", credential: deliveryCredential(workstream) }],
    }))];
  const configured = streams.map((stream) => stream.workspace === "triage" ? {
    ...stream, context: triageContext(stream.workstream),
  } : stream);
  const api = privateWorkspace(store, { origin: url, streams: streamConfig(configured), journal: dispatchJournal(":memory:", true) });
  for (const { workspace, workstream } of streams) {
    if (workstream === "empty") continue;
    const assigned = workstream === "session-navigation" || /^(board|refresh|decision)-focus-/.test(workstream);
    const source = workspace === "triage" ? { ...legacyReport, sessions: assigned ? [{ ...session, id: "scratch-worker", name: "Scratch worker",
      state: "active", reference: { kind: "issue", number: 318, state: "open" } }] : [], queue: [{ number: 318, title: "Scratch placement",
      next: "Reviewed scope awaits acceptance at local `90e3aa78`.", sessionId: null }, { number: 319, title: "Cycle partner", next: "Review reciprocal links", sessionId: null },
      ...(assigned ? [
        { number: 168, title: "Search measurement", next: "Reviewed draft 89e772f6 awaits acceptance.", sessionId: null },
        { number: 320, title: "Check assigned placement", sessionId: "scratch-worker" },
      ] : [])],
      questions: [{ id: "question-1", sessionId: null, title: "Scratch placement awaits acceptance at local `90e3aa78`.",
        reason: "Reviewed scope awaits acceptance at local `90e3aa78`.", source: "https://github.com/example/work/issues/318", options: [] }],
    } : workstream === "fedora" ? { ...legacyReport, referenceRepository: "https://github.com/example/fedora",
      sessions: [{ ...session, id: "archive-fedora", name: "Fedora archive", state: "done", archived: true,
        reference: { kind: "issue", number: 212, state: "closed" } }],
      questions: [{ id: "fedora-check", sessionId: null, title: "Verify the Fedora result?", reason: "Review the Fedora output",
        options: [{ id: "wait", label: "Wait", detail: "Wait for the result" }] }], queue: [],
      deliveries: [{ id: "shared-fedora", title: "Fedora deployment", recordedAt: observedAt, source: "https://github.com/example/work/pull/46" }],
      observations: { "shared-fedora": shared } } : report;
    const seed = await api(new Request(`${url}/api/v1/${workspace}/${workstream}/reports`, { method: "POST",
      headers: { authorization: `Bearer ${publisher}`, "content-type": "application/json" },
      body: JSON.stringify({ protocol: 1, epoch: "fixture", sequence: 1, report: { ...source, workspaceId: workspace, workstreamId: workstream } }) }));
    if (!seed.ok) throw new Error("Could not seed browser fixture: " + await seed.text());
  }
  Bun.serve({ hostname: origin.hostname, port: Number(origin.port), fetch: factoryHandler({ assetRoot: process.cwd(), origin,
    repository: report.referenceRepository, privateApi: api, privateScope: "/api/v1/test/mac", rehearsalOrigin: url }) });
  for (const browser of ["chromium", "firefox"]) {
    const coordinatorOrigin = new URL(coordinatorUrl(browser));
    const scratch = mkdtempSync(join(tmpdir(), "factory-coordinator-browser-"));
    const journal = join(scratch, "journal.sqlite"), marker = join(scratch, "marker.sqlite");
    dispatchJournal(journal, true, marker).close();
    const ledger = "https://github.com/example/work/issues/179";
    const coordinator = coordinatorInbox({ ledger, ownerLogin: coordinatorOwner, credential: coordinatorCredential,
      label: "Fixture orchestrator", device: "Mac", thread: fixtureThread }, journal, marker);
    const snapshot = validateHubReport({ ...legacyReport, workspaceId: "local", workstreamId: "mac", questions: [],
      queue: [{ number: 168, title: "Search measurement", next: "Reviewed draft 89e772f6 awaits acceptance.", sessionId: null }] });
    Bun.serve({ hostname: coordinatorOrigin.hostname, port: Number(coordinatorOrigin.port), fetch: factoryHandler({ assetRoot: process.cwd(),
      origin: coordinatorOrigin, ledgerUrl: ledger, source: async () => snapshot, coordinator }) });
    process.on("exit", () => { coordinator.close(); rmSync(scratch, { recursive: true, force: true }); });
  }
}
