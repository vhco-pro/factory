import { expect, test } from "bun:test";
import { publicLedger } from "../src/public-ledger";
import { factoryHandler } from "../src/server";

const target = "example/work#179";
const issue = "https://api.github.com/repos/example/work/issues/179";
const markdown = "# Demo workstream\n\n## Open decisions\n\nNone.\n\n## Sub-sessions\n\n| Feature | State | Next step |\n| --- | --- | --- |\n";

test("the standalone reader consumes the vh-adlc ledger and retains its exact report on a later outage", async () => {
  let online = true;
  const read = publicLedger(target, async (url) => {
    expect(url).toBe(issue);
    return online ? Response.json({ body: markdown, title: "Demo workstream",
      number: 179, repository_url: "https://api.github.com/repos/example/work", updated_at: "2026-12-16T01:00:00Z" }) :
      new Response(null, { status: 503 });
  });
  const report = await read();
  expect(report).toMatchObject({ schemaVersion: 1, workspaceId: "local", workstreamId: "mac", observedAt: "2026-12-16T01:00:00.000Z" });
  let now = 0;
  const origin = new URL("https://factory.example");
  const get = () => new Request(new URL("/api/v1/local/mac/view", origin));
  const handler = factoryHandler({ assetRoot: ".", origin, source: read, clock: () => now, intervalMs: 1 });
  expect(await (await handler(get())).json()).toMatchObject({ state: "fresh", report });
  online = false;
  now += 3;
  expect(await (await handler(get())).json()).toMatchObject({ state: "stale", report });
  await expect(read()).rejects.toThrow("GitHub issue unavailable");
});

test("a source with foreign repository metadata is refused before a report is built", async () => {
  const read = publicLedger(target, async () => Response.json({ body: "", number: 179,
    repository_url: "https://api.github.com/repos/other/work" }));
  await expect(read()).rejects.toThrow("different ledger");
});
