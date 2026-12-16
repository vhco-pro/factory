import { factoryHandler } from "../src/server";
import { privateWorkspace } from "../src/private-api";
import { reportStore } from "../src/store";
import { url, owner, viewer } from "./browser-fixture";
const publisher = "browser-publisher-fixture-key-local";

if (import.meta.main) {
  const origin = new URL(url);
  const store = reportStore(":memory:");
  const api = privateWorkspace(store, { origin: url,
    streams: [{ workspace: "test", workstream: "mac", epoch: "fixture", publisher, owner, viewer }] });
  const observedAt = new Date().toISOString();
  const session = { activity: "Reported status", blockers: [], next: "Inspect the dashboard", owner: "None", host: "Fedora", harness: "Codex", checkedAt: observedAt };
  const report = {
    schemaVersion: 1, workspaceId: "test", workstreamId: "mac", source: "Fixture workstream", observedAt, historyCoverage: "unknown",
    referenceRepository: "https://github.com/example/work",
    sessions: [
      { ...session, id: "current", name: "Current migration", state: "active" },
      { ...session, id: "finished", name: "Finished deployment", state: "done" },
      { ...session, id: "archive", name: "Archived worker", state: "done", archived: true },
    ],
    questions: [{ id: "ship", sessionId: "finished", title: "Which build should ship?", reason: "The owner can choose either path.", target: null,
      channel: "Orchestrator", recommendation: "Wait", options: [{ id: "wait", label: "Wait", detail: "Check the build", reply: "decision: wait", recommended: true },
        { id: "go", label: "Go ahead", detail: "Ship the candidate", reply: "decision: go" }] }],
    queue: [{ number: 42, title: "Manual sign-off", next: "Reviewed draft awaits acceptance", sessionId: null }], deliveries: [
      { id: "delivery", title: "PR #44 merged", recordedAt: observedAt, source: "https://github.com/example/work/pull/44", detail: "Published the exact build" },
    ], decisions: [], recordedRuns: [{ id: "run", title: "CI run #44", state: "done", time: observedAt, device: "Fedora" }],
  };
  const seed = await api(new Request(url + "/api/v1/test/mac/reports", { method: "POST",
    headers: { authorization: `Bearer ${publisher}`, "content-type": "application/json" },
    body: JSON.stringify({ protocol: 1, epoch: "fixture", sequence: 1, report }) }));
  if (!seed.ok) throw new Error("Could not seed browser fixture: " + await seed.text());
  Bun.serve({ hostname: origin.hostname, port: Number(origin.port), fetch: factoryHandler({ assetRoot: process.cwd(), origin,
    repository: report.referenceRepository, privateApi: api, privateScope: "/api/v1/test/mac" }) });
}
