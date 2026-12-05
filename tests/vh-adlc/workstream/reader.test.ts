import { afterEach, expect, spyOn, test } from "bun:test";
import { githubSource } from "../../../plugins/vh-adlc/scripts/workstream/github";
import { initializeLedger, publishLedger, readSnapshot } from "../../../plugins/vh-adlc/scripts/workstream/ledger";
import { prepareMarkdownReport } from "../../../plugins/vh-adlc/scripts/workstream/markdown-ledger";
import { startReader, type WorkstreamSource } from "../../../plugins/vh-adlc/scripts/workstream/reader";

const fixture = new URL("../../../docs/internal/prototypes/workstream-page/fixtures/", import.meta.url);
const initial: unknown = await Bun.file(new URL("initial.json", fixture)).json();
const batch: unknown = await Bun.file(new URL("clear-startup-probe.json", fixture)).json();
const legacy = await Bun.file(new URL("ledger.md", fixture)).text();
const first = initializeLedger(legacy, initial);
const second = publishLedger(first, batch).body;
const readers: Awaited<ReturnType<typeof startReader>>[] = [];

async function reader(readLedger: WorkstreamSource["readLedger"],
    options: Partial<Omit<WorkstreamSource, "workspaceId" | "workstreamId" | "readLedger">> = {}) {
  const running = await startReader({ workspaceId: "owner", workstreamId: "stackweaver-rehearsal", readLedger, ...options });
  readers.push(running);
  return {
    ...running,
    get(path = "/api/snapshot", options: RequestInit = {}) {
      const headers = new Headers(options.headers);
      if (!headers.has("Authorization")) headers.set("Authorization", "Basic " +
        Buffer.from(`${running.username}:${running.password}`).toString("base64"));
      return fetch(new URL(path, running.server.url), { ...options, headers });
    },
  };
}

afterEach(async () => {
  for (const reader of readers.splice(0)) await reader.server.stop(true);
});

test("local authentication and workspace selectors refuse before reading a cold or warm cache", async () => {
  let reads = 0;
  const running = await reader(async () => { reads++; return first; });
  const unauthenticated = await fetch(new URL("/", running.server.url));
  expect(unauthenticated.status).toBe(401);
  expect(unauthenticated.headers.get("WWW-Authenticate")).toStartWith("Basic ");
  expect((await running.get("/api/snapshot", { headers: { Origin: "https://elsewhere.example" } })).status).toBe(403);
  expect((await running.get("/api/snapshot", { headers: { Host: "localhost:9" } })).status).toBe(403);
  expect((await running.get("/api/snapshot", { method: "POST" })).status).toBe(405);
  expect((await running.get("/api/snapshot?workspace=other&workstream=stackweaver-rehearsal")).status).toBe(404);
  expect(reads).toBe(0);

  const response = await running.get("/api/snapshot?workspace=owner&workstream=stackweaver-rehearsal");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  expect(await response.json()).toMatchObject({ state: "current", snapshot: { revision: 1 } });
  expect((await running.get("/api/snapshot?workspace=other")).status).toBe(404);
  expect((await running.get("/api/snapshot?workstream=other")).status).toBe(404);
  expect(reads).toBe(1);

  const replacement = await reader(async () => first);
  expect(replacement.password).not.toBe(running.password);
  expect((await replacement.get("/api/snapshot", {
    headers: { Authorization: "Basic " + Buffer.from(`owner:${running.password}`).toString("base64") },
  })).status).toBe(401);
});

test("legacy and stale responses preserve the latest valid revision and recover", async () => {
  let body = legacy;
  const running = await reader(async () => body);
  expect(await (await running.get()).json()).toMatchObject({ state: "legacy", snapshot: null });

  body = first;
  const good = await (await running.get()).json();
  expect(good).toMatchObject({ state: "current", snapshot: { revision: 1 } });

  body = "<!-- vh-adlc:workstream:start -->";
  const stale = await (await running.get()).json();
  expect(stale).toEqual({ ...good, state: "stale" });

  body = second;
  expect(await (await running.get()).json()).toMatchObject({ state: "current", snapshot: { revision: 2 } });

  body = first;
  expect(await (await running.get()).json()).toMatchObject({ state: "stale", snapshot: { revision: 2 } });
});

test("the installed reader serves its bundled dashboard with no prototype assets", async () => {
  const running = await reader(async () => { throw new Error("missing"); });
  expect(await (await running.get()).json()).toEqual({ state: "unavailable", snapshot: null, lastReadAt: null });
  expect(await (await running.get("/")).text()).toContain('src="/dashboard.js"');
  expect((await running.get("/dashboard.js")).status).toBe(200);
  expect((await running.get("/dashboard.css")).status).toBe(200);
  expect((await running.get("/ledger.ts")).status).toBe(404);
});


test("GitHub polling returns the same read time to multiple clients inside the polling interval", async () => {
  let reads = 0;
  const running = await reader(async () => {
    reads++;
    return { title: "Mac workstream issue", updatedAt: "2026-11-30T10:19:17Z", body: [
      "## Sub-sessions",
      "| Feature | State | Next step |",
      "| --- | --- | --- |",
      "| Prepare checks | active | Read the report |",
      "",
      "## Open decisions",
      "- **Choose the fixture.**",
    ].join("\n") };
  }, { ledgerUrl: "https://github.com/example/project/issues/1", pollIntervalMs: 90_000 });

  const first = await (await running.get()).json();
  expect(first).toMatchObject({ state: "current", format: "github-markdown",
    snapshot: { sessions: [{ name: "Prepare checks" }] } });
  expect(await (await running.get()).json()).toEqual(first);
  expect(reads).toBe(1);
});

function recordingSender(sent: string[], label = "Worker", url = "https://claude.ai/code/session_worker"): NonNullable<WorkstreamSource["replies"]> {
  const queue = async (_id: string, reply: string) => { sent.push(reply); return "queued" as const; };
  return { label, url, queue,
    async withHold(validate) {
      const available = await validate();
      if ("refused" in available) return available;
      return queue(available.askId, available.reply);
    },
  };
}

const quotedReplyProse = 'Please reply in "Worker" when ready. Read PR #41: it has the checklist.';
const unquotedReplyProse = "Please reply in the Worker chat tomorrow. Read PR #41: it has the checklist.";
const timedReplyProse = 'Please reply in "Worker" at 10:30 UTC. Read PR #41: it has the checklist.';
const linkedReplyProse = "Please reply in the Worker chat using [PR #41: checklist](https://github.com/example/project/pull/41#check:guide) tomorrow. Read PR #41: it has the checklist.";
const linkedReplyDetail = "Please reply in the Worker chat using PR #41: checklist tomorrow. Read PR #41: it has the checklist.";
const balancedChecklist = "[the checklist](https://example.invalid/a_(b)#check:guide)";
const nestedChecklist = "[PR #41: checklist](https://example.invalid/a_(b_(c))#check:guide)";
const bareChecklist = "https://example.invalid/a#check:guide";
const balancedBareChecklist = "https://example.invalid/a_(b)#check:guide";
const nestedBareChecklist = "https://example.invalid/a_(b_(c))#check:guide";
const apostrophePath = "https://example.invalid/owner's-notes#check:guide";
const apostropheFragment = "https://example.invalid/checklist#owner's-proof:ready";

test.each([
  ['Reply in "": "park".', quotedReplyProse, undefined],
  ["Reply in Worker queue: wait now.", unquotedReplyProse, undefined],
  ["**Reply in Worker queue:** wait now.", quotedReplyProse, undefined],
  ["**Reply in Worker queue**: wait now.", unquotedReplyProse, undefined],
  ["Reply in Worker queue: wait now. Read PR #42: check this first.", timedReplyProse, undefined],
  ["Reply in Worker queue: wait now. Read PR #42: check this first.", linkedReplyProse, linkedReplyDetail],
  [
    "Reply in Worker queue: " + balancedChecklist + ".",
    'Please reply in "Worker" using ' + balancedChecklist + " tomorrow. Read PR #41: it has the checklist.",
    'Please reply in "Worker" using the checklist tomorrow. Read PR #41: it has the checklist.',
  ],
  [
    "Reply in Worker queue: " + nestedChecklist + ".",
    "Please reply in the Worker chat using " + nestedChecklist + " tomorrow. Read PR #41: it has the checklist.",
    linkedReplyDetail,
  ],
  [
    "Reply in Worker queue: " + bareChecklist + ".",
    'Please reply in "Worker" using ' + bareChecklist + " tomorrow. Read PR #41: it has the checklist.",
    undefined,
  ],
  [
    "Reply in Worker queue: " + balancedBareChecklist + ".",
    'Please reply in "Worker" using ' + balancedBareChecklist + " tomorrow. Read PR #41: it has the checklist.",
    undefined,
  ],
  [
    "Reply in Worker queue: " + balancedBareChecklist + ".",
    'Please reply in "Worker" using ' + balancedBareChecklist + ". Read PR #41: it has the checklist.",
    undefined,
  ],
  [
    "Reply in Worker queue: " + nestedBareChecklist + ".",
    "Please reply in the Worker chat using " + nestedBareChecklist + "; read PR #41: it has the checklist.",
    undefined,
  ],
  [
    "Reply in Worker queue: wait now.",
    'Please reply in "Worker" after reading [the [checklist]](' + balancedBareChecklist + "). Read PR #41: it has the checklist.",
    'Please reply in "Worker" after reading the [checklist]. Read PR #41: it has the checklist.',
  ],
  [
    "Reply in Worker queue: " + apostrophePath + ".",
    `Please reply in "Worker" using ${apostrophePath} tomorrow. Read PR #41: it has the checklist.`,
    undefined,
  ],
  [
    "Reply in Worker queue: " + apostropheFragment + ".",
    `Read the owner's note. Please reply in the Worker chat using ${apostropheFragment}; read PR #41: it has the checklist.`,
    undefined,
  ],
  [
    "Reply in Worker queue: wait now.",
    `Please reply in "Worker" using '${apostropheFragment}'. Read PR #41: it has the checklist.`,
    undefined,
  ],
  [
    "Reply in Worker queue: wait now.",
    `Please reply in the Worker chat using "${apostropheFragment}". Read PR #41: it has the checklist.`,
    undefined,
  ],
] as const)("the legacy reader blocks a malformed declaration (%s) and keeps sibling prose (%s)",
async (declaration, siblingProse, siblingDetail) => {
  const malformed = [
    "## Sub-sessions",
    "| Feature | State | Next step |",
    "| --- | --- | --- |",
    "| Worker | active | Read the report |",
    "## Open decisions",
    "- **Which release?**",
    '  A: Ship Reply in "Worker": "ship  it".',
    "  B: Deploy using the approved procedure " + declaration,
    "- **Which check?**",
    '  A: Review. ' + siblingProse + ' Reply in "Worker": "check  it".',
  ].join("\n");
  const sent: string[] = [];
  let body = malformed.replace(declaration, 'Reply in "Worker": "park".');
  let updatedAt = "2026-11-30T10:19:17Z";
  let fresh = 0;
  const poll = async () => ({ title: "Workstream", body, updatedAt });
  const running = await reader(poll, {
    ledgerUrl: "https://github.com/example/project/issues/1",
    replies: recordingSender(sent),
    readLedgerForReply: async () => { fresh += 1; return poll(); },
  });
  const original = await (await running.get()).json();
  const oldAsk = original.snapshot.asks[0];
  const originalToken = original.replyApprovals[oldAsk.id].tokens[0];
  expect(originalToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  body = malformed;
  updatedAt = "2026-11-30T10:20:17Z";
  const { snapshot, replyProblems, replyApprovals } = await (await running.get()).json();
  const [blocked, valid] = snapshot.asks;
  const submit = (askId: string, revision: number, approvalToken?: string) => running.get("/api/replies", {
    method: "POST",
    headers: { origin: running.server.url.origin, "content-type": "application/json" },
    body: JSON.stringify({ askId, revision, option: 0, approvalToken }),
  });

  expect((await submit(blocked.id, snapshot.revision)).status).toBe(422);
  expect((await submit(blocked.id, snapshot.revision, "bad token")).status).toBe(422);
  expect(fresh).toBe(0);
  const previous = await submit(oldAsk.id, original.snapshot.revision, originalToken);
  const currentToken = replyApprovals[blocked.id]?.tokens?.[0];
  const current = await submit(blocked.id, snapshot.revision, currentToken ?? "A".repeat(43));
  expect({
    previous: [previous.status, (await previous.text()).includes("malformed reply")],
    current: [current.status, (await current.text()).includes("malformed reply")],
    sent,
  }).toEqual({ previous: [409, true], current: [409, true], sent: [] });
  expect(blocked.options).toMatchObject([
    { reply: "ship  it" }, { label: "B", detail: "Deploy using the approved procedure" },
  ]);
  expect(blocked.options[1].reply).toBeUndefined();
  expect(replyProblems).toEqual({ [blocked.id]: "malformed" });
  expect(currentToken).toBeUndefined();
  expect(valid.options[0].detail).toContain(siblingDetail ?? siblingProse);
  expect((await submit(valid.id, snapshot.revision, replyApprovals[valid.id].tokens[0])).status).toBe(202);
  expect(sent).toEqual(["check  it"]);
});

test("the legacy Markdown sender requires a single recorded destination matching the chat", async () => {
  const repository = "https://github.com/example/project";
  const ledgerUrl = repository + "/issues/1";
  const markdown = `## Sub-sessions
| Feature | State | Next step |
| --- | --- | --- |
| #42 Worker | active | Read the report |

## Open decisions
- **Choose the next action.** Target: PR #42 at 9d51f135.
  A: Keep the test. Reply in "Worker": "keep  the test".
  B: Park it. Reply in "Coordinator": "park  it".
`;
  const posted: string[] = [];
  let body = markdown;
  let updatedAt = "2026-11-30T10:19:17Z";
  const running = await startReader({
    workspaceId: "owner", workstreamId: "stackweaver-rehearsal", ledgerUrl,
    readLedger: async () => ({ title: "Workstream", body, updatedAt }),
    readLedgerForReply: async () => ({ title: "Workstream", body, updatedAt }),
    replies: recordingSender(posted),
  });
  readers.push(running);
  const authorization = "Basic " + Buffer.from(running.username + ":" + running.password).toString("base64");
  let approvals: { [askId: string]: { tokens?: Record<number, string> } } | undefined;
  const read = async () => {
    const response = await fetch(new URL("/api/snapshot", running.server.url), { headers: { authorization } });
    const view = await response.json();
    approvals = view.replyApprovals;
    return view.snapshot;
  };
  const submit = (snapshot: { revision: number; asks: { id: string }[] }, option: number) =>
    fetch(new URL("/api/replies", running.server.url), {
      method: "POST",
      headers: { authorization, origin: running.server.url.origin, "content-type": "application/json" },
      body: JSON.stringify({ askId: snapshot.asks[0].id, revision: snapshot.revision, option,
        approvalToken: approvals?.[snapshot.asks[0].id]?.tokens?.[option] ?? "A".repeat(43) }),
    });
  const distinct = await read();
  expect((await submit(distinct, 0)).status).toBe(409);
  expect(distinct.asks[0]).toMatchObject({ target: "PR #42 at 9d51f135", channel: null, options: [
    { reply: "keep  the test", replyChannel: "Worker" },
    { reply: "park  it", replyChannel: "Coordinator" },
  ] });
  expect((await submit(distinct, 1)).status).toBe(409);
  expect(prepareMarkdownReport(markdown, { workspaceId: "owner", workstreamId: "stackweaver-rehearsal",
    source: "Workstream", observedAt: updatedAt, ledgerUrl }).questions[0]).toMatchObject({
    channel: null, options: [{ replyChannel: "Worker", reply: "keep  the test" }, { replyChannel: "Coordinator", reply: "park  it" }],
  });
  body = markdown.replace(' in "Coordinator"', "");
  updatedAt = "2026-11-30T10:20:17Z";
  expect((await submit(await read(), 1)).status).toBe(409);
  body = markdown.replaceAll(/in "(Worker|Coordinator)"/g, 'in "Orchestrator chat"');
  updatedAt = "2026-11-30T10:21:17Z";
  expect((await submit(await read(), 1)).status).toBe(409);
  expect(posted).toEqual([]);

  body = markdown.replaceAll(/in "(Worker|Coordinator)"/g, 'in " Worker"');
  updatedAt = "2026-11-30T10:22:17Z";
  const lookalike = await read();
  expect((await submit(lookalike, 0)).status).toBe(409);
  expect(lookalike.asks[0].channel).toBe(" Worker");
  expect(posted).toEqual([]);

  body = markdown.replace("park  it", "keep  the test");
  updatedAt = "2026-11-30T10:23:17Z";
  const duplicate = await read();
  expect(duplicate.asks[0]).toMatchObject({ channel: null, options: [
    { reply: "keep  the test", replyChannel: "Worker" },
    { reply: "keep  the test", replyChannel: "Coordinator" },
  ] });
  expect((await submit(duplicate, 1)).status).toBe(409);
  expect(posted).toEqual([]);

  updatedAt = "2026-11-30T10:24:17Z";
  body = body.replace('in "Coordinator"', 'in "Worker"');
  const duplicateInWorker = await read();
  expect(duplicateInWorker.asks[0]).toMatchObject({ channel: null, options: [
    { label: "A", reply: "keep  the test", replyChannel: "Worker" },
    { label: "B", reply: "keep  the test", replyChannel: "Worker" },
  ] });
  expect((await submit(duplicateInWorker, 0)).status).toBe(409);
  expect((await submit(duplicateInWorker, 1)).status).toBe(409);
  expect(posted).toEqual([]);

  body = markdown.replace(/  A:.*\n  B:.*/, [
    '  Reply in "Worker": "keep  the test".',
    '  Reply in "Coordinator": "park  it".',
  ].join("\n"));
  updatedAt = "2026-11-30T10:25:17Z";
  const standalone = await read();
  expect(standalone.asks[0]).toMatchObject({ channel: null, options: [
    { reply: "keep  the test", replyChannel: "Worker" },
    { reply: "park  it", replyChannel: "Coordinator" },
  ] });
  expect((await submit(standalone, 0)).status).toBe(409);
  expect((await submit(standalone, 1)).status).toBe(409);
  expect(posted).toEqual([]);

  body = markdown.replace('in "Coordinator"', 'in "Worker"');
  updatedAt = "2026-11-30T10:26:17Z";
  const common = await read();
  expect(common.asks[0].channel).toBe("Worker");
  expect((await submit(common, 1)).status).toBe(202);
  expect(posted).toEqual(["park  it"]);
});


test("dedicated GitHub submit reads exclude cached or incomplete responses and preserve issue identity", async () => {
  const refuseNetwork = () => { throw new Error("Unexpected network call"); };
  const network = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => refuseNetwork(),
    { preconnect: refuseNetwork }));
  try {
    const issue = { number: 12, repository_url: "https://api.github.com/repos/example/work", title: "Fixture",
      body: legacy, updated_at: "2026-11-30T10:19:17Z" };
    const calls: [string, RequestInit | undefined][] = [];
    let result = () => Response.json(issue);
    const source = githubSource("Example/Work#12", { markdown: true, token: "disposable fixture secret",
      fetchIssue: async (url, init) => { calls.push([url, init]); return result(); } });
    await source.readLedger();
    expect(await source.readLedgerForReply()).toMatchObject({ title: "Fixture" });
    await source.readLedgerForReply();
    expect(calls[0][0]).toBe("https://api.github.com/repos/Example/Work/issues/12");
    expect(new URL(calls[1][0]).pathname).toBe(new URL(calls[0][0]).pathname);
    expect(new URL(calls[1][0]).search).not.toBe("");
    expect(calls[1][0]).not.toBe(calls[2][0]);
    expect(calls[1][1]).toMatchObject({ cache: "no-store", redirect: "error" });
    expect(new Headers(calls[1][1]?.headers).get("Cache-Control")).toBe("no-cache, no-store");
    for (const bad of [() => Response.json(issue, { headers: { Age: "2" } }), () => new Response(null, { status: 304 }),
      () => Response.json(issue, { status: 206 }), () => Response.json({ ...issue, number: 13 }),
      () => Response.json({ ...issue, repository_url: "https://api.github.com/repos/elsewhere/work" })]) {
      result = bad;
      await expect(source.readLedgerForReply()).rejects.toThrow();
    }
    expect(network).not.toHaveBeenCalled();
  } finally { network.mockRestore(); }
});

const replyLedgerUrl = "https://github.com/example/project/issues/1";
const replyUpdatedAt = "2026-11-30T10:19:17Z";
const replyMarkdown = [
  "## Sub-sessions", "| Feature | State | Next step |", "| --- | --- | --- |", "| Worker | active | Read the report |",
  "", "## Open decisions", "- **Which release?**", '  A: Ship Reply in "Worker": "ship  it".',
].join("\n");

type RunningReader = Awaited<ReturnType<typeof reader>>;
async function submitApproval(running: RunningReader, view: { snapshot: { revision: number; asks: { id: string }[] };
  replyApprovals: Record<string, { tokens: Record<number, string> }> }, ask = 0, option = 0) {
  const askId = view.snapshot.asks[ask].id;
  return running.get("/api/replies", { method: "POST",
    headers: { origin: running.server.url.origin, "content-type": "application/json" },
    body: JSON.stringify({ askId, revision: view.snapshot.revision, option,
      approvalToken: view.replyApprovals[askId].tokens[option] }) });
}

test("an unchanged reply and label cannot carry approval into another Claude destination", async () => {
  const load = async () => ({ title: "Workstream", body: replyMarkdown, updatedAt: replyUpdatedAt });
  const sentToFirst: string[] = [];
  const sentToSecond: string[] = [];
  const firstUrl = "https://claude.ai/code/session_worker";
  const secondUrl = "https://claude.ai/code/session_alternate";
  const start = (sent: string[], url: string) => reader(load, {
    ledgerUrl: replyLedgerUrl, replies: recordingSender(sent, "Worker", url), readLedgerForReply: load,
  });
  const original = await start(sentToFirst, firstUrl);
  const replacement = await start(sentToSecond, secondUrl);
  const earlier = await (await original.get()).json();
  const later = await (await replacement.get()).json();
  expect(earlier.snapshot).toEqual(later.snapshot);
  expect(earlier.replyTo).toEqual({ label: "Worker", url: firstUrl });
  expect(later.replyTo).toEqual({ label: "Worker", url: secondUrl });
  expect((await submitApproval(replacement, earlier)).status).toBe(409);
  expect(sentToFirst).toEqual([]);
  expect(sentToSecond).toEqual([]);
  expect((await submitApproval(replacement, later)).status).toBe(202);
  expect(sentToSecond).toEqual(["ship  it"]);
});

test("a changed authorization prevents an already open approval from sending the unchanged reply", async () => {
  const sent: string[] = [];
  let seal = "Approve the fixture only";
  let updatedAt = replyUpdatedAt;
  const load = async () => ({ title: "Workstream", updatedAt,
    body: replyMarkdown.replace("Ship Reply", `Ship. Authorization: ${seal}. Reply`) });
  const running = await reader(load, { ledgerUrl: replyLedgerUrl, replies: recordingSender(sent), readLedgerForReply: load });
  const earlier = await (await running.get()).json();
  expect(earlier.snapshot.asks[0].options[0]).toMatchObject({ authorization: seal, reply: "ship  it" });
  seal = "Approve only after review";
  updatedAt = "2026-11-30T10:20:17Z";
  expect((await submitApproval(running, earlier)).status).toBe(409);
  expect(sent).toEqual([]);
  const later = await (await running.get()).json();
  expect(later.snapshot.asks[0].options[0]).toMatchObject({ authorization: seal, reply: "ship  it" });
  expect((await submitApproval(running, later)).status).toBe(202);
  expect(sent).toEqual(["ship  it"]);
});

test("same revision, question and choice selectors cannot carry approval into another ledger format", async () => {
  const sent: string[] = [];
  let body = replyMarkdown;
  const load = async () => ({ title: "Workstream", body, updatedAt: replyUpdatedAt });
  const running = await reader(load, { ledgerUrl: replyLedgerUrl, replies: recordingSender(sent), readLedgerForReply: load });
  const prior = await (await running.get()).json();
  const shown = prior.snapshot.asks[0];
  const managed = readSnapshot(first);
  body = initializeLedger(replyMarkdown, { ...managed,
    asks: [{ ...shown, sessionId: managed.sessions[0].id, options: [{ ...shown.options[0], detail: "Ship", reply: "managed  text" }] }],
  }).replace('"revision":1,', '"revision":' + prior.snapshot.revision + ',');
  expect((await submitApproval(running, prior)).status).toBe(409);
  expect(sent).toEqual([]);
  const current = await (await running.get()).json();
  expect(current.format).toBeUndefined();
  expect(current.snapshot.revision).toBe(prior.snapshot.revision);
  expect(current.snapshot.asks[0].id).toBe(shown.id);
  expect(current.replyApprovals[shown.id].tokens[0]).not.toBe(prior.replyApprovals[shown.id].tokens[0]);
  expect((await submitApproval(running, current)).status).toBe(202);
  expect(sent).toEqual(["managed  text"]);
});

test("a fresh submit never waits for or reuses an in-flight ordinary poll", async () => {
  const sent: string[] = [];
  const ordinaryPending = Promise.withResolvers<void>();
  const ordinaryRelease = Promise.withResolvers<void>();
  const result = { title: "Workstream", body: replyMarkdown, updatedAt: replyUpdatedAt };
  let loads = 0;
  let fresh = 0;
  const running = await reader(async () => {
    if (++loads > 1) { ordinaryPending.resolve(); await ordinaryRelease.promise; }
    return result;
  }, { ledgerUrl: replyLedgerUrl, replies: recordingSender(sent),
    readLedgerForReply: async () => { fresh += 1; return result; } });
  const prior = await (await running.get()).json();
  const refreshing = running.get();
  await ordinaryPending.promise;
  try {
    const submitted = await Promise.race([submitApproval(running, prior), Bun.sleep(200).then(() => null)]);
    expect(submitted?.status).toBe(202);
    expect(fresh).toBe(1);
    expect(sent).toEqual(["ship  it"]);
  } finally { ordinaryRelease.resolve(); await refreshing; }
});

test("a changed Markdown body with the same timestamp stays stale until a new reader sees it", async () => {
  const sent: string[] = [];
  let body = replyMarkdown;
  const load = async () => ({ title: "Workstream", body, updatedAt: replyUpdatedAt });
  const options = { ledgerUrl: replyLedgerUrl, replies: recordingSender(sent), readLedgerForReply: load };
  const running = await reader(load, options);
  const earlier = await (await running.get()).json();
  body = body.replace("ship  it", "review  it");
  expect((await submitApproval(running, earlier)).status).toBe(409);
  const retained = await (await running.get()).json();
  expect(retained.state).toBe("stale");
  expect(retained.replyApprovals?.[earlier.snapshot.asks[0].id]?.tokens).toBeUndefined();
  expect(sent).toEqual([]);
  const restarted = await reader(load, options);
  const current = await (await restarted.get()).json();
  expect((await submitApproval(restarted, current)).status).toBe(202);
  expect(sent).toEqual(["review  it"]);
});

test("invisible confirmation characters disable a whole question while ordinary Unicode sends exact bytes", async () => {
  const managed = readSnapshot(first);
  const common = { sessionId: managed.sessions[0].id, reason: "Review this choice", target: "Fixture", channel: "Worker" };
  const snapshot = { ...managed, asks: [
    { ...common, id: "blocked", title: "Choose a direction", options: [
      { label: "Keep", detail: "Keep the check", reply: "keep  now" },
      { label: "Park", detail: "Park it", reply: "park\u202Eit" },
    ] },
    { ...common, id: "ok", title: "Review café?", options: [{ label: "Continue", detail: "Plain text", reply: "réviser  café" }] },
  ] };
  const load = async () => initializeLedger(legacy, snapshot);
  const sent: string[] = [];
  const running = await reader(load, { ledgerUrl: replyLedgerUrl, replies: recordingSender(sent), readLedgerForReply: load });
  const view = await (await running.get()).json();
  expect(view.replyApprovals.blocked).toMatchObject({ unsafeCodePoints: ["U+202E"], unsafeOptions: [1] });
  expect(view.replyApprovals.blocked.tokens).toBeUndefined();
  expect((await submitApproval(running, view, 1)).status).toBe(202);
  expect(sent).toEqual(["réviser  café"]);
});
