import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { decisionEvidence, questionEvidenceDigest, holdEvidenceDigest, readContext } from "../src/context";
import { prepareMarkdownReport } from "../src/markdown-ledger";
import { canvasNeighborhood, type CanvasEdge } from "../src/canvas-model";
import { projectCanvas } from "../src/canvas-projection";
import { validateHubReport } from "../src/ledger";
import { reportStore } from "../src/store";
import { privateWorkspace, streamConfig } from "../src/private-api";

const checkedAt = "2026-12-16T19:24:08Z";
const expiresAt = "2026-12-17T19:24:08Z";
const repository = "https://github.com/example/work";
const subject = repository + "/issues/318";
const revision = "90e3aa78";
const target = { subject, key: "revision-acceptance", revision };
const source = { kind: "issue", url: subject + "#issuecomment-99", scope: ["mac"],
  digest: "b".repeat(64), checkedAt, expiresAt, excerpt: "Approved the specified revision" };
const ruling = { id: "approval", ...target, title: "Accept exact proposal", source };
const report = validateHubReport({
  schemaVersion: 1, workspaceId: "local", workstreamId: "mac", source: "Workstream", observedAt: checkedAt,
  historyCoverage: "unknown", referenceRepository: repository, sessions: [],
  questions: [{ id: "hold", title: "Scratch placement", reason: "Awaits acceptance at local `90e3aa78`.",
    source: subject, sessionId: null, options: [] }],
  queue: [{ number: 318, title: "Scratch placement", next: "Awaits acceptance at local `90e3aa78`.", sessionId: null }],
  decisions: [], deliveries: [],
});

test("recognizes only scoped and revision-exact authority and handles replacement and stale evidence", () => {
  const hidden = { ...ruling, id: "hidden", title: "Private rival", source: { ...source, scope: ["mac", "other"] } };
  const wrong = { ...ruling, id: "wrong", key: "recovery", title: "Different question", relatedTo: target };
  const old = { ...ruling, id: "old", title: "Older ruling", source: { ...source, digest: "d".repeat(64) } };
  const now = Date.parse(checkedAt);
  const inventory = (rulings: unknown[]) => readContext({ rulings }, "mac");
  const view = (rulings: unknown[], clock = now) => decisionEvidence(report, inventory(rulings), clock).questions.hold;
  const current = view([{ ...ruling, replaces: "old" }, old, wrong, hidden]);
  expect(current.rows.map(({ title, state }) => [title, state])).toEqual([
    ["Accept exact proposal", "current"], ["Older ruling", "superseded"], ["Different question", "related"],
  ]);
  expect(current.rows[0].source.url).toBe(source.url);
  expect(view([wrong]).rows.map(({ state }) => state)).toEqual(["related"]);
  expect(view([hidden])).toEqual(view([]));
  expect(view([ruling], Date.parse(expiresAt)).rows[0].state).toBe("unverified");
  expect(view([ruling, old]).rows.map(({ state }) => state)).toEqual(["conflict", "conflict"]);
  expect(view([{ ...ruling, replaces: "old" }, { ...old, replaces: "approval" }]).rows.map(({ state }) => state)).toEqual(["conflict", "conflict"]);
  expect(view([{ ...ruling, revision: "99e311aa" }]).rows).toEqual([]);
});

test("replayed observations share one ruling for a question and hold, including replacement aliases", () => {
  const duplicate = { ...ruling, id: "repeat" };
  const view = (rulings: unknown[]) => decisionEvidence(report, readContext({ rulings }, "mac"), Date.parse(checkedAt));
  const current = view([ruling, duplicate]);
  expect(current.questions.hold.rows.map(({ state }) => state)).toEqual(["current"]);
  expect(current.holds[318].rows.map(({ state }) => state)).toEqual(["current"]);
  const expanded = { ...duplicate, source: { ...source, excerpt: source.excerpt + " and its verification." } };
  const replay = view([ruling, expanded]);
  expect(replay.questions.hold.rows).toHaveLength(1);
  expect(replay.holds[318].rows[0]).toMatchObject({ state: "current", source: { excerpt: expanded.source.excerpt } });
  const correctedTitle = { ...duplicate, id: "corrected", title: "Accept the exact proposal" };
  const corrected = view([ruling, expanded, correctedTitle]);
  for (const evidence of [corrected.questions.hold, corrected.holds[318]]) {
    expect(evidence.rows).toHaveLength(1);
    expect(evidence.rows[0]).toMatchObject({ state: "current", title: correctedTitle.title, source: { excerpt: expanded.source.excerpt } });
  }
  const laterCheck = "2026-12-16T19:25:08Z";
  const shorter = { ...correctedTitle, source: { ...source, checkedAt: laterCheck, excerpt: "Owner accepted" } };
  for (const rows of [[expanded, shorter], [shorter, expanded]]) {
    const repeated = decisionEvidence(report, readContext({ rulings: rows }, "mac"), Date.parse(laterCheck));
    expect(repeated.questions.hold.rows[0]).toMatchObject({ state: "current", source: { checkedAt: laterCheck, excerpt: expanded.source.excerpt } });
    expect(repeated.holds[318].rows[0]).toMatchObject({ state: "current", source: { checkedAt: laterCheck, excerpt: expanded.source.excerpt } });
  }
  const replacement = { ...ruling, id: "replacement", replaces: duplicate.id, source: { ...source, digest: "c".repeat(64) } };
  expect(view([ruling, duplicate, replacement]).questions.hold.rows.map(({ state }) => state)).toEqual(["current", "superseded"]);
  expect(view([ruling, { ...replacement, replaces: undefined }]).holds[318].rows.map(({ state }) => state)).toEqual(["conflict", "conflict"]);
});

test("a satisfied integration edge requires the exact current proposal revision", () => {
  const original = validateHubReport({ ...report, queue: [{ number: 318, title: "Scratch placement", next: `Reviewed draft ${revision} awaits acceptance.`, sessionId: null }] });
  const dependency = { from: subject, to: repository + "/pull/340", title: "Integration base", state: "satisfied", source, proposalRevision: revision };
  const state = (snapshot: typeof original, dependencies: unknown[]) => projectCanvas(snapshot, readContext({ dependencies }, "mac"), Date.parse(checkedAt))
    .edges.find(({ kind }) => kind === "depends-on")?.state;
  expect(state(original, [dependency])).toBe("satisfied");
  expect(state(original, [{ ...dependency, proposalRevision: undefined }])).toBe("unverified");
  const replacement = validateHubReport({ ...original, queue: [{ ...original.queue![0], next: "Reviewed draft 12345678 awaits acceptance." }], questions: original.questions.map((question) => ({ ...question,
    reason: "Awaits acceptance at local `12345678`." })) });
  expect(state(replacement, [dependency])).toBe("unverified");
  expect(state(replacement, [{ ...dependency, proposalRevision: "12345678" }])).toBe("satisfied");
  const targetOnly = validateHubReport({ ...original, questions: [{ ...original.questions[0], source: undefined, target: subject, targetRevision: "12345678" }] });
  expect(state(targetOnly, [dependency])).toBe("unverified");
});

test("verified Markdown bindings include full source scope beyond display and fenced text", () => {
  const ledger = repository + "/issues/179";
  const tail = "Check evidence before proceeding. ".repeat(22);
  const markdown = `## Queue\n\n- [#318 Scratch placement](${subject}) Candidate awaits owner authorization. ${tail}Only the disposable fixture.\n\n## Open decisions\n\n- [#318](${subject}) authorize the checked request. ${tail}Only the disposable fixture.\n\n  \x60\x60\x60text\n  Scope: disposable fixture\n  \x60\x60\x60\n\n## Sub-sessions\n\n| Feature | State | Next step |\n| --- | --- | --- |`;
  const prepare = (body: string) => prepareMarkdownReport(body, { workspaceId: "local", workstreamId: "mac", source: "Workstream", observedAt: checkedAt, ledgerUrl: ledger });
  const first = prepare(markdown);
  const second = prepare(markdown.replaceAll("disposable fixture", "different fixture"));
  const question = first.questions[0];
  const hold = first.queue![0];
  expect(second.questions[0]).toEqual(question);
  expect(second.queue![0]).toEqual(hold);
  const inventory = readContext({ rulings: [ruling], bindings: [{ ...target, questionId: question.id, questionDigest: questionEvidenceDigest(first, question), source }],
    holdBindings: [{ ...target, issueNumber: 318, holdDigest: holdEvidenceDigest(first, hold), source }] }, "mac");
  const current = decisionEvidence(first, inventory, Date.parse(checkedAt));
  expect(current.questions[question.id].rows[0].state).toBe("current");
  expect(current.holds[318].rows[0].state).toBe("current");
  const changed = decisionEvidence(second, inventory, Date.parse(checkedAt));
  expect(changed.questions[question.id].rows).toEqual([]);
  expect(changed.holds[318]).toBeUndefined();
});

test("projects a recorded dependency with evidence and bounds a large neighborhood", () => {
  const dependencies = Array.from({ length: 170 }, (_, index) => ({
    from: subject, to: repository + `/pull/${500 + index}`, title: `Dependency ${index}`,
    state: "base-available", source,
  }));
  const graph = projectCanvas(report, readContext({ dependencies }, "mac"), Date.parse(checkedAt));
  const selected = graph.nodes.find(({ source }) => source === subject && !source.includes("comment"))!;
  expect(selected.title).toBe("Scratch placement");
  expect(graph.edges.filter(({ kind }) => kind === "depends-on")).toHaveLength(170);
  const visible = new Set(graph.nodes.map(({ id }) => id));
  const shown = canvasNeighborhood(graph, selected.id, visible, new Set());
  expect(shown.nodes.length).toBeLessThanOrEqual(30);
  expect(shown.edges.length).toBeLessThanOrEqual(60);
  expect(shown.edges.find(({ kind }) => kind === "depends-on")?.source?.url).toBe(source.url);
  const grown = canvasNeighborhood(graph, selected.id, visible, new Set(visible));
  expect(grown.nodes).toHaveLength(80);
  expect(grown.edges.length).toBeLessThanOrEqual(160);
  expect(graph.nodes.some(({ title }) => title === "Dependency 169")).toBe(true);
});

test("Canvas keeps focused and explicitly selected paths within the dense edge budget", () => {
  const graph = projectCanvas(report, readContext({}, "mac"), Date.parse(checkedAt));
  const focus = graph.nodes.find(({ id }) => id === "ticket:318")!;
  const peers = Array.from({ length: 79 }, (_, index) => ({ ...focus, id: "peer:" + index }));
  const edges: CanvasEdge[] = [
    ...peers.map(({ id }) => ({ id: "from-focus:" + id, from: focus.id, to: id, kind: "depends-on", state: "blocked" }) as const),
    ...peers.flatMap(({ id }, index) => [1, 2, 3].map((step) => ({
      id: "between:" + id + ":" + step, from: id, to: peers[(index + step) % peers.length].id, kind: "depends-on", state: "blocked",
    }) as const)),
  ];
  const planned = { root: graph.root, nodes: [focus, ...peers], edges };
  const visible = new Set(planned.nodes.map(({ id }) => id));
  const selected = edges.at(-1)!;
  const mounted = canvasNeighborhood(planned, focus.id, visible, new Set(peers.map(({ id }) => id)), 30, selected.id);
  expect(mounted.nodes).toHaveLength(80);
  expect(mounted.edges).toHaveLength(160);
  expect(mounted.edges.filter(({ from }) => from === focus.id)).toHaveLength(79);
  expect(mounted.edges).toContain(selected);
});

test("Canvas connects a session only to its exact recorded work item", () => {
  const session = { name: "Scratch placement", state: "active", activity: "Working", blockers: [],
    next: "Verify the candidate", owner: "Owner", host: "Fedora", harness: "Codex", checkedAt };
  const project = (sessions: unknown[]) => projectCanvas(validateHubReport({ ...report, sessions }), readContext({}, "mac"), Date.parse(checkedAt));
  const graph = project([{ ...session, id: "issue", reference: { kind: "issue", number: 318, state: "open" } }]);
  const associations = graph.edges.filter(({ kind }) => kind === "session-for");
  expect(associations.map(({ from, to }) => [from, to])).toEqual([["session:issue", "ticket:318"]]);
  expect(graph.edges.some(({ from, kind }) => from === "session:issue" && kind === "depends-on")).toBe(false);
  const alternative = project([
    { ...session, id: "pull", reference: { kind: "pull-request", number: 319, state: "open" } },
    { ...session, id: "unbound", name: "#318 Scratch placement" },
  ]);
  expect(alternative.edges.filter(({ kind }) => kind === "session-for")).toEqual([]);
});

test("the private read projection conceals mixed evidence and ignores publisher-supplied authority", async () => {
  const store = reportStore(":memory:");
  try {
    const origin = "https://factory.example";
    const owner = "owner-fixture-for-context-test";
    const viewer = "viewer-fixture-for-context-test";
    const publisher = "publisher-fixture-for-context-test";
    const streams = streamConfig([{ workspace: "local", workstream: "mac", epoch: "current", owner, viewer, publisher,
      context: { rulings: [ruling, { ...ruling, id: "mixed", title: "Disallowed ruling", source: { ...source,
        scope: ["mac", "hidden"], excerpt: "Disallowed excerpt", url: "https://github.com/example/private/issues/8" } }] } },
    { workspace: "local", workstream: "hidden", epoch: "current", owner, publisher: "different-publisher-for-hidden" }]);
    const api = privateWorkspace(store, { origin, streams, clock: () => Date.parse(checkedAt) + 1_000 });
    const publish = (incoming: unknown) => api(new Request(origin + "/api/v1/local/mac/reports", { method: "POST",
      headers: { authorization: `Bearer ${publisher}`, "content-type": "application/json" },
      body: JSON.stringify({ protocol: 1, epoch: "current", sequence: 1, report: incoming }) }));
    expect((await publish({ ...report, context: { rulings: [ruling] } })).status).toBe(422);
    expect((await publish(report)).status).toBe(201);
    const read = (scope: string) => api(new Request(`${origin}/api/v1/local/${scope}/view`, {
      headers: { authorization: `Basic ${btoa(`viewer:${viewer}`)}` },
    }));
    const allowed = await read("mac");
    expect(allowed.headers.get("cache-control")).toBe("no-store");
    const body = await allowed.text();
    expect(JSON.parse(body).context.questions.hold.rows).toHaveLength(1);
    expect(body).not.toContain("Disallowed");
    expect(body).not.toContain("example/private");
    expect(body).not.toContain("\"hidden\"");
    const both = await api(new Request(`${origin}/api/v1/local/mac/view`, { headers: { authorization: `Basic ${btoa(`owner:${owner}`)}` } }));
    expect((await both.json()).context.questions.hold.rows).toContainEqual(expect.objectContaining({ title: "Disallowed ruling",
      source: expect.objectContaining({ excerpt: "Disallowed excerpt" }) }));
    const hidden = await read("hidden");
    const absent = await read("absent");
    expect([hidden.status, await hidden.text()]).toEqual([absent.status, await absent.text()]);
  } finally { store.close(); }
});

test("runs use their evidenced work item for qualified Canvas search", () => {
  const graph = projectCanvas({ ...report, recordedRuns: [{ id: "live-run", title: "Focused verification", state: "active", workItem: subject }] },
    readContext(undefined, "mac"), Date.parse(checkedAt));
  const run = graph.nodes.find(({ id }) => id === "run:live-run");
  expect(run?.row.search).toContain("example/work#318");
  expect(graph.edges.find(({ from }) => from === "run:live-run")).toMatchObject({ kind: "run-for", to: "ticket:318" });
});

test("an authorization hold shows earlier acceptance only while its reviewed hold binding matches", () => {
  const next = "Candidate and reviewed runner await owner authorization for transfer to Fedora.";
  const current = { ...report, queue: [{ ...report.queue![0], next }] };
  const hold = current.queue[0];
  const scope = { subject, key: "fedora-transfer", revision: "29ed8e5b" };
  const holdDigest = createHash("sha256").update(JSON.stringify([hold.title, hold.next])).digest("hex");
  const inventory = readContext({ rulings: [{ ...ruling, relatedTo: scope }], holdBindings: [
    { ...scope, issueNumber: 318, holdDigest, source },
  ] }, "mac");
  expect(decisionEvidence(current, inventory, Date.parse(checkedAt)).holds[318].rows[0].state).toBe("related");
  expect(decisionEvidence({ ...current, queue: [{ ...hold, next: next.replace("Fedora", "another host") }] }, inventory,
    Date.parse(checkedAt)).holds[318]).toBeUndefined();
});

test("expiry of a checked binding preserves the last authorized evidence and marks it stale", () => {
  const question = { ...report.questions[0], reason: "Should this otherwise verified scope proceed?" };
  const current = { ...report, questions: [question] };
  const expiry = "2026-12-16T19:25:08Z";
  const digest = createHash("sha256").update(JSON.stringify(question)).digest("hex");
  const inventory = readContext({ rulings: [ruling], bindings: [{ ...target, questionId: question.id, questionDigest: digest,
    source: { ...source, expiresAt: expiry } }] }, "mac");
  const view = (now: string) => decisionEvidence(current, inventory, Date.parse(now)).questions.hold.rows[0];
  expect(view(checkedAt).state).toBe("current");
  expect(view(expiry)).toMatchObject({ state: "unverified", stale: true, source: { url: source.url } });
});
