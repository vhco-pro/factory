import { createHash } from "node:crypto";
import { expect, test } from "bun:test";
import { previewHistoryReader } from "../../../tools/workstream-preview-history";

const ledgerUrl = "https://github.com/example/project/issues/179";
const archiveUrl = "https://api.github.com/repos/example/project/issues/comments/42";
const issue = "https://api.github.com/repos/example/project/issues/179";
const ledger = "## Open decisions\n\nNone.\n\n## Sub-sessions\n";
const archive = ledger + "\n## Owner decisions\r\n\r\n- 2026-12-01: Keep the recorded text.\r\n";
const reference = ledgerUrl + "#issuecomment-42";
const digest = createHash("sha256").update(archive).digest("hex");
const wrapper = (link = reference, hash = digest) =>
  ledger + `\n## History\n\n[Archive](${link})\n\nSHA-256: ${hash}\n`;

test("the public preview reads an exact same-issue archive and reuses the verified snapshot", async () => {
  const requests: string[] = [];
  const read = previewHistoryReader(ledgerUrl, async (url, init) => {
    requests.push(url);
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("authorization")).toBeNull();
    return Response.json({ id: 42, issue_url: issue, body: archive });
  });
  expect(await read(ledger + "\n```markdown\n## History\n\n" + reference + "\n```")).toBeUndefined();
  expect(await read(wrapper())).toBe(archive);
  expect(await read(wrapper())).toBe(archive);
  expect(requests).toEqual([archiveUrl]);
});

test("a missing or foreign archive link never reaches the network", async () => {
  const read = previewHistoryReader(ledgerUrl, async () => { throw new Error("Unexpected request"); });
  for (const link of [
    "https://example.net/archive.md",
    "https://github.com/example/project/issues/180#issuecomment-42",
    "https://github.com/elsewhere/project/issues/179#issuecomment-42",
  ]) {
    await expect(read(wrapper(link))).rejects.toThrow("one archive comment on its ledger issue");
  }
});

test("a substituted or modified archive cannot replace retained public history", async () => {
  const read = previewHistoryReader(ledgerUrl, async () => Response.json({
    id: 42, issue_url: issue.replace("/179", "/180"), body: archive,
  }));
  await expect(read(wrapper())).rejects.toThrow("unrelated or invalid history archive");
  const verify = previewHistoryReader(ledgerUrl, async () => Response.json({
    id: 42, issue_url: issue, body: archive + "\n",
  }));
  await expect(verify(wrapper())).rejects.toThrow("History snapshot digest does not match");
});
