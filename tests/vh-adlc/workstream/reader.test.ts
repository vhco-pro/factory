import { afterEach, expect, test } from "bun:test";
import { initializeLedger, publishLedger } from "../../../plugins/vh-adlc/scripts/workstream/ledger";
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
    options: Pick<WorkstreamSource, "pollIntervalMs" | "ledgerUrl" | "replies"> = {}) {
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

test("a malformed inline declaration blocks only its question from legacy sending", async () => {
  const body = [
    "## Sub-sessions",
    "| Feature | State | Next step |",
    "| --- | --- | --- |",
    "| Worker | active | Read the report |",
    "## Open decisions",
    "- **Which release?**",
    '  A: Ship Reply in "Worker": "ship  it".',
    '  B: Deploy using the approved procedure Reply in "": "park".',
    "- **Which check?**",
    '  A: Review Reply in "Worker": "check  it".',
  ].join("\n");
  const sent: string[] = [];
  const running = await reader(async () => ({ title: "Workstream", body, updatedAt: "2026-11-30T10:19:17Z" }), {
    ledgerUrl: "https://github.com/example/project/issues/1",
    replies: { label: "Worker", url: "https://claude.ai/code/session_worker",
      queue: async (_id, reply) => { sent.push(reply); return "queued"; } },
  });
  const { snapshot, replyProblems } = await (await running.get()).json();
  const [blocked, valid] = snapshot.asks;
  expect(blocked.options).toMatchObject([
    { reply: "ship  it" }, { label: "B", detail: "Deploy using the approved procedure" },
  ]);
  expect(replyProblems).toEqual({ [blocked.id]: "malformed" });
  const submit = (askId: string) => running.get("/api/replies", {
    method: "POST",
    headers: { origin: running.server.url.origin, "content-type": "application/json" },
    body: JSON.stringify({ askId, revision: snapshot.revision, option: 0 }),
  });

  const refused = await submit(blocked.id);
  expect(refused.status).toBe(409);
  expect(await refused.text()).toContain("malformed reply");
  expect(sent).toEqual([]);
  expect((await submit(valid.id)).status).toBe(202);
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
    replies: { label: "Worker", url: "https://claude.ai/code/session_worker",
      queue: async (_id, reply) => { posted.push(reply); return "queued"; } },
  });
  readers.push(running);
  const authorization = "Basic " + Buffer.from(running.username + ":" + running.password).toString("base64");
  const read = async () => {
    const response = await fetch(new URL("/api/snapshot", running.server.url), { headers: { authorization } });
    return (await response.json()).snapshot;
  };
  const submit = (snapshot: { revision: number; asks: { id: string }[] }, option: number) =>
    fetch(new URL("/api/replies", running.server.url), {
      method: "POST",
      headers: { authorization, origin: running.server.url.origin, "content-type": "application/json" },
      body: JSON.stringify({ askId: snapshot.asks[0].id, revision: snapshot.revision, option }),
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
