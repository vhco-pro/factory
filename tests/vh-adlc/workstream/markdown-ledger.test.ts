import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { prepareMarkdownReport, prepareObservedMarkdownReport, readMarkdownLedger } from "../../../plugins/vh-adlc/scripts/workstream/markdown-ledger";

const url = "https://github.com/example/project/issues/1";
const issue = {
  title: "Current Mac work",
  updatedAt: "2026-11-30T10:19:17Z",
  body: [
    "## Open decisions",
    '- **#17 add a test?** Recommendation: yes. Reply: "17 test yes".',
    "- **Workstream budget.** Discuss in the owner chat.",
    "",
    "## Sub-sessions",
    "| Feature | Worktree (Mac) | Branch | Local session | State | Next step |",
    "| --- | --- | --- | --- | --- | --- |",
    "| [#17](https://github.com/example/project/issues/17) Queue | local | main | Codex exec | waits on fixture | Review A \\| B |",
    "| [#18](https://github.com/example/project/issues/18) Setup | helper session | done, archived | Retained as history |",
    "",
    "## Owner decisions",
    "- 2026-11-30: Review the queue once the fixture is ready.",
    "## Reports",
    "- 2026-11-29: the owner merged PR #19.",
    "- 2026-11-30: PR #21 should be merged later.",
  ].join("\n"),
};

test("the Mac ledger's full and compact rows keep their states, exact replies and recorded deliveries", () => {
  const result = readMarkdownLedger(issue, "mac-workstream", url);
  expect(result.publishedAt).toBe("2026-11-30T10:19:17.000Z");
  expect(result.sessions).toMatchObject([
    { name: "#17 Queue", state: "blocked", next: "Review A | B", checkedAt: null },
    { name: "#18 Setup", state: "done", next: "Retained as history" },
  ]);
  expect(result.asks).toMatchObject([
    { sessionId: result.sessions[0].id, options: [{ reply: "17 test yes" }] },
    { sessionId: null, options: [] },
  ]);
  expect(result.outcomes).toMatchObject([
    { kind: "decision", detail: "Review the queue once the fixture is ready." },
    { kind: "built", title: "PR #19 merged", source: "https://github.com/example/project/pull/19" },
  ]);
});

test("an issue with unrelated or damaged Markdown cannot become a live dashboard", () => {
  expect(() => readMarkdownLedger({ ...issue, body: "## Sub-sessions\nA paragraph." }, "mac-workstream", url))
    .toThrow("does not use the Mac workstream ledger format");
  expect(() => readMarkdownLedger({ ...issue, body: issue.body.replace("helper session |", "") }, "mac-workstream", url))
    .toThrow("row has the wrong columns");
});

test("the cookie decision shows the recommendation and every named alternative", () => {
  const body = issue.body.replace(
    "- **Workstream budget.** Discuss in the owner chat.",
    '- **Cookie wait (#18).** Current proof is noisy. Narrow: document the longer wait. Others: keep going (one more review, then stop if blocked), replace, park. Recommendation: narrow. Reply: "cookie: narrow".',
  );
  const parsed = readMarkdownLedger({ ...issue, body }, "mac-workstream", url);
  const ask = parsed.asks?.[1];
  expect(ask?.reason).toBe("Current proof is noisy.");
  expect(ask?.options).toEqual([
    { label: "Narrow", detail: "document the longer wait.", recommended: true, reply: "cookie: narrow" },
    { label: "Keep going", detail: "One more review, then stop if blocked." },
    { label: "Replace", detail: "" },
    { label: "Park", detail: "" },
  ]);
});

test("lettered choices remain separate and the exact reply keeps its bytes", () => {
  const body = issue.body.replace(
    'Recommendation: yes. Reply: "17 test yes".',
    'A: Keep a test. B: Remove it. Recommendation: A. Reply: `17  test A`.',
  );
  const ask = readMarkdownLedger({ ...issue, body }, "mac-workstream", url).asks?.[0];
  expect(ask?.options).toEqual([
    { label: "A", detail: "Keep a test.", recommended: true, reply: "17  test A" },
    { label: "B", detail: "Remove it." },
  ]);
});

test("the queue distinguishes assigned issues, unassigned issues and archived workers", () => {
  const repository = "https://github.com/example/project";
  const context = { workspaceId: "local", workstreamId: "mac", source: "Mac",
    ledgerUrl: url, observedAt: issue.updatedAt };
  const markdown = issue.body + `
## Queue
- [#17 Queue](${repository}/issues/17)
- [#18 Setup](${repository}/issues/18) after #17
- [Review](${repository}/pull/19)
- [Other project](https://github.com/example/other/issues/20)
- [Follow-up](${repository}/issues/22) when capacity opens
- [Duplicate](${repository}/issues/22)
`;
  const report = prepareMarkdownReport(markdown, context);
  expect(report.queue).toEqual([
    { number: 17, title: "#17 Queue", sessionId: report.sessions[0].id },
    { number: 18, title: "#18 Setup", next: "after #17", sessionId: null },
    { number: 22, title: "Follow-up", next: "when capacity opens", sessionId: null },
  ]);
  expect(report.sessions).toHaveLength(2);
});

test("retained Markdown restores decisions, delivery evidence and archived workers without duplicating live entries", () => {
  const repository = "https://github.com/example/project";
  const context = { workspaceId: "local", workstreamId: "mac", source: "Mac",
    ledgerUrl: url, observedAt: issue.updatedAt };
  const baseline = prepareMarkdownReport(issue.body, context);
  const archive = createHash("sha256").update(issue.body).digest("hex");
  const markdown = issue.body.replace(/^\| \[#18.*\n/m, "")
    .replace(/\n## Reports[\s\S]*$/, "") + `\n\n## History\n\nSHA-256: ${archive}\n`;
  const prepare = (historyMarkdown?: string) =>
    prepareObservedMarkdownReport({ repository, markdown, references: [], historyMarkdown }, context);
  const rebuilt = prepare(issue.body);
  expect(rebuilt.sessions).toEqual(baseline.sessions);
  expect(rebuilt.decisions).toEqual(baseline.decisions);
  expect(rebuilt.deliveries).toEqual(baseline.deliveries);
  expect(rebuilt.historyCoverage).toBe("unknown");
  expect(prepare().historyCoverage).toBe("partial");
  expect(() => prepare(issue.body + "\n")).toThrow("History snapshot digest does not match");

  const reordered = issue.body.replace(/(^\| \[#17.*\n)(^\| \[#18.*\n)/m, "$2$1") +
    `\n\n## History\n\nSHA-256: ${archive}\n`;
  const staged = prepareObservedMarkdownReport({ repository, markdown: reordered, references: [], historyMarkdown: issue.body }, context);
  expect(staged.sessions.filter(({ archived }) => archived)).toEqual(baseline.sessions.filter(({ archived }) => archived));
  const active = staged.sessions.find(({ archived }) => !archived);
  if (!active) throw new Error("The current worker disappeared during the rebuild");
  expect(active.id).not.toBe(baseline.sessions.find(({ archived }) => archived)?.id);
  expect(staged.questions[0].sessionId).toBe(active.id);
});
