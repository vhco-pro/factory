import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { prepareHubReport, ReportFieldError, validateSnapshot } from "../../../plugins/vh-adlc/scripts/workstream/ledger";
import { decisionChoices } from "../../../plugins/vh-adlc/scripts/workstream/decision-choices";
import {
  prepareMarkdownReport,
  prepareObservedMarkdownReport,
  readMarkdownLedger,
  readMarkdownLedgerView,
} from "../../../plugins/vh-adlc/scripts/workstream/markdown-ledger";
import { bunChild } from "./fixtures/runtime";

const cli = fileURLToPath(new URL("../../../plugins/vh-adlc/scripts/workstream/cli.ts", import.meta.url));
const ledgerUrl = "https://github.com/example/work/issues/179";
const observedAt = "2026-11-30T09:30:00.000Z";
const context = { workspaceId: "local", workstreamId: "mac", source: "Mac status" };

function run(input: unknown, args: string[] = []) {
  return Bun.spawnSync(bunChild(cli, "hub", "prepare", ...args), {
    stdin: new Blob([typeof input === "string" ? input : JSON.stringify(input)]),
    stdout: "pipe",
    stderr: "pipe",
  });
}

function prepared(input: unknown, args: string[] = []) {
  const result = run(input, args);
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  const stdout = result.stdout.toString();
  expect(stdout.split("\n").length).toBe(2);
  const record = JSON.parse(stdout);
  expect(record).toMatchObject({ schemaVersion: 1, command: "prepare", status: "prepared" });
  return record.report;
}

const markdown = `## Sub-sessions
| Feature | Worktree (Mac) | Branch | Local session | State | Next step |
| --- | --- | --- | --- | --- | --- |
| #163 Cookie wait | feature | prototype/cookie | cookie | working | wait |
| #239 Worker | codex exec | done | inspect history |

## Open decisions
- **Cookie wait (#163).** Narrow: reduce scope. Others: replace, park. Recommendation: narrow. Reply: "cookie: narrow".
- **Cookie wait (#163).** Narrow: reduce scope. Others: replace, park. Recommendation: narrow. Reply: "cookie: narrow".
- **Which next step?** Reply in "Worker": "continue".

## Reports
- 2026-11-28: PR #20 merged.
- 2026-11-30: PR #24 merged.
- 2026-11-29: PR #25 might be merged later.

## Owner decisions
- 2026-11-30: Scheduling note quoting "PR #37 merged" as an example.
`;

function reportInput() {
  return {
    schemaVersion: 1,
    ...context,
    observedAt,
    historyCoverage: "partial",
    historyRange: { start: "2026-11-28T12:15:00+02:00", end: "2026-11-29T04:30:00-03:00" },
    sessions: [],
    questions: [{
      id: "q-first", sessionId: null, title: "What is next?", reason: "A decision is needed.",
      target: "PR #24", targetRevision: "abc123", channel: null,
      options: [{ id: "leave", label: "Leave open", detail: "", authorization: "No further changes" }],
    }],
    deliveries: [
      { id: "second", title: "Second", recordedAt: "2026-11-29T00:00:00.000Z", source: "https://github.com/example/work/pull/29" },
      { id: "first", title: "First", recordedAt: "2026-11-30T00:00:00.000Z", source: "https://github.com/example/work/pull/30" },
    ],
    decisions: [],
  };
}

test("Mac Markdown keeps archived sessions separate and carries GitHub evidence into the report", () => {
  const body = markdown.replace(
    "| #239 Worker | codex exec | done | inspect history |",
    "| [Worker](https://github.com/example/work/issues/239) | codex exec | done, stopped and archived 2026-11-29. #239 closed. Draft PR #205 at `28d38c1e` | inspect history |",
  );
  const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.referenceRepository).toBe("https://github.com/example/work");
  expect(report.sessions[1]).toMatchObject({
    archived: true, state: "done", reference: { kind: "issue", number: 239, state: "closed" },
  });
  expect(report.sessions[0].archived).toBeUndefined();
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 205, state: "draft" },
    { kind: "pull-request", number: 24, state: "merged" },
  ]));
});

test("the observed Markdown input prefers verified states and rejects invalid repository facts", () => {
  const args = ["--markdown-observations", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const source = {
    repository: "https://github.com/example/work", markdown: markdown.replace("working | wait", "working | Draft PR #163"),
    references: [{ kind: "pull-request", number: 163, state: "open" }, { kind: "issue", number: 239, state: "closed" }],
  };
  const report = prepared(source, args);
  expect(report.referenceRepository).toBe(source.repository);
  expect(report.sessions.map((session: { reference: unknown }) => session.reference)).toEqual(source.references);
  expect(report.references).toEqual(expect.arrayContaining(source.references));
  for (const invalid of [
    { ...source, repository: "https://github.com/example/other" },
    { ...source, references: [...source.references, source.references[0]] },
    { ...source, references: [{ kind: "issue", number: 163, state: "draft" }] },
    { ...source, token: "private-fixture" },
  ]) {
    const result = run(invalid, args);
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({ status: "refused", reason: "invalid_report" });
    expect(result.stdout.toString() + result.stderr.toString()).not.toContain("private-fixture");
  }
  expect(run(source, [...args, "--markdown"]).exitCode).toBe(2);
});

test("a typed report refuses contradictory states for the same GitHub item", () => {
  const session = { id: "worker", name: "Worker", activity: "Working", state: "active",
    blockers: [], next: "Verify", owner: "None", host: "Mac", harness: "Codex", checkedAt: null };
  const result = run({ ...reportInput(), references: [{ kind: "issue", number: 12, state: "closed" }],
    sessions: [{ ...session, reference: { kind: "issue", number: 12, state: "open" } }] });
  expect(result.exitCode).toBe(2);
});

test("typed report validation identifies known fields at their original indices", () => {
  const report = reportInput();
  const [delivery] = report.deliveries;
  const [question] = report.questions;
  const [choice] = question.options;
  const decision = { id: "keep", title: "Keep it", recordedAt: observedAt };
  const reference = { kind: "issue", number: 12, state: "open" };
  const session = { id: "worker", name: "Worker", activity: "Working", state: "active",
    blockers: [{ id: "waiting", label: "Waiting" }], next: "Verify", owner: "None", host: "Mac",
    harness: "Codex", checkedAt: null, archived: false };
  const { workstreamId: _workstreamId, ...missingWorkstream } = report;
  const invalid: [string, unknown][] = [
    ["report", []],
    ["report", { ...report, "unrecognized fixture property": true }],
    ["extra_field7", { ...report, extra_field7: true }],
    ["x".repeat(64), { ...report, ["x".repeat(64)]: true }],
    ["historyRange", { ...report, historyRange: { ...report.historyRange, extra_field7: true } }],
    ["schemaVersion", { ...report, schemaVersion: 3 }],
    ["workstreamId", missingWorkstream],
    ["workspaceId", { ...report, workspaceId: "invalid field" }],
    ["source", { ...report, source: "" }],
    ["observedAt", { ...report, observedAt: "2026-02-31T02:00:00+02:00" }],
    ["historyCoverage", { ...report, historyCoverage: "incomplete" }],
    ["historyRange", { ...report, historyRange: { ...report.historyRange, end: "private-fixture-value" } }],
    ["historyRange", { ...report, historyRange: { start: observedAt, end: report.historyRange.end } }],
    ["deliveries", { ...report, deliveries: false }],
    ["deliveries.0", { ...report, deliveries: [null] }],
    ["deliveries.0.source", { ...report, deliveries: [{ id: "ship", title: "Ship", recordedAt: observedAt }] }],
    ["deliveries.0.recordedAt", { ...report, deliveries: [{ ...delivery, recordedAt: "2026-11-30T12:00:00+01:00" }] }],
    ["deliveries.0.recordedPrecision", { ...report, deliveries: [{ ...delivery, recordedAt: "2026-11-29T15:00:00Z", recordedPrecision: "day" }] }],
    ["deliveries.1.id", { ...report, deliveries: [delivery, delivery] }],
    ["deliveries.0.source", { ...report, deliveries: [{ ...delivery, source: "http://example.test/unsafe" }] }],
    ["decisions.0.detail", { ...report, decisions: [{ ...decision, detail: 10 }] }],
    ["decisions.0.title", { ...report, decisions: [{ ...decision, title: "" }] }],
    ["decisions.1.id", { ...report, decisions: [decision, decision] }],
    ["references.0.kind", { ...report, references: [{ ...reference, kind: "page" }] }],
    ["references.0.state", { ...report, references: [{ ...reference, state: "merged" }] }],
    ["references.1.number", { ...report, references: [reference, reference] }],
    ["questions.0.sessionId", { ...report, questions: [{ ...question, sessionId: 3 }] }],
    ["questions.0.options.1.id", { ...report, questions: [{ ...question, options: [choice, choice] }] }],
    ["questions.0.options.0.recommended", { ...report, questions: [{ ...question, options: [{ ...choice, recommended: "yes" }] }] }],
    ["questions.1.id", { ...report, questions: [question, question] }],
    ["sessions.0.host", { ...report, sessions: [{ ...session, host: "" }] }],
    ["sessions.0.blockers.0.label", { ...report, sessions: [{ ...session, blockers: [{ id: "waiting" }] }] }],
    ["sessions.0.reference.state", { ...report, sessions: [{ ...session, reference: { ...reference, state: "merged" } }] }],
    ["sessions.0.archived", { ...report, sessions: [{ ...session, archived: "yes" }] }],
  ];
  const actual = invalid.map(([expected, input]) => {
    try { prepareHubReport(input); return [expected, "accepted"]; }
    catch (error) { return [expected, error instanceof ReportFieldError ? error.field : "generic"]; }
  });
  expect(actual).toEqual(invalid.map(([field]) => [field, field]));
});

test("typed preparation normalizes session checks without relaxing legacy ledger timestamps", () => {
  const session = { id: "worker", name: "Worker", activity: "Working", state: "active",
    blockers: [], next: "Verify", owner: "None", host: "Mac", harness: "Codex", checkedAt: "2026-11-30T10:30:00+02:00" };
  const report = { ...reportInput(), sessions: [
    session,
    { ...session, id: "night-worker", checkedAt: "2026-11-29T23:15:00.123456-06:00" },
    { ...session, id: "unchecked", checkedAt: null },
  ] };
  expect(prepared(report).sessions.map(({ checkedAt }: { checkedAt: string | null }) => checkedAt))
    .toEqual(["2026-11-30T08:30:00.000Z", "2026-11-30T05:15:00.123Z", null]);

  for (const checkedAt of ["2026-11-31T10:00:00+02:00", "2026-11-30T10:00:00+00:60",
    "2026-11-30T08:30:00", "2026-11-30T08:30:00-02:00"]) {
    const result = run({ ...report, sessions: [{ ...session, checkedAt }] });
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({ status: "refused", reason: "invalid_report" });
  }
  const legacy = { schemaVersion: 1, revision: 1, publishedAt: observedAt,
    workstream: { id: "mac", title: "Mac", description: "Mac workstream" } };
  expect(() => validateSnapshot({ ...legacy, sessions: [session] })).toThrow("Session check must be an ISO timestamp in UTC");
  expect(validateSnapshot({ ...legacy, sessions: [{ ...session, checkedAt: "2026-11-30T08:30:00.000Z" }] })
    .sessions[0].checkedAt).toBe("2026-11-30T08:30:00.000Z");
});

test("different reply channels stay attached to the exact Markdown choices", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    '  A: Keep the test. Reply in "Worker": "keep  the test".',
    '  B: Park the work. Reply in "Orchestrator": "park  the work".',
  ].join("\n"));
  const { questions } = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(questions[2]).toMatchObject({
    channel: null, options: [
      { label: "A", reply: "keep  the test", replyChannel: "Worker" },
      { label: "B", reply: "park  the work", replyChannel: "Orchestrator" },
    ],
  });
});

test("preparation preserves typed question details and normalizes history to UTC", () => {
  const result = prepared(reportInput());
  expect(result).toMatchObject({
    ...context,
    observedAt,
    historyCoverage: "partial",
    historyRange: { start: "2026-11-28T10:15:00.000Z", end: "2026-11-29T07:30:00.000Z" },
    questions: reportInput().questions,
  });
  expect(result.deliveries.map(({ id }: { id: string }) => id)).toEqual(["first", "second"]);
  expect(prepared({ ...reportInput(), historyCoverage: "complete", historyRange: undefined, deliveries: [] }).historyCoverage)
    .toBe("complete");
});

test("Mac Markdown keeps duplicate questions distinct and only reports recorded deliveries", () => {
  const result = prepared(markdown, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(result).toMatchObject({ ...context, observedAt, historyCoverage: "unknown" });
  expect(result.questions.length).toBe(3);
  expect(new Set(result.questions.map(({ id }: { id: string }) => id)).size).toBe(3);
  expect(result.questions[0]).toMatchObject({
    sessionId: result.sessions[0].id, channel: null,
    options: [
      { id: expect.any(String), label: "Narrow", reply: "cookie: narrow", recommended: true },
      { id: expect.any(String), label: "Replace" },
      { id: expect.any(String), label: "Park" },
    ],
  });
  expect(result.questions[2]).toMatchObject({ sessionId: null, channel: "Worker" });
  expect(result.deliveries.map(({ source }: { source: string }) => source)).toEqual([
    "https://github.com/example/work/pull/24", "https://github.com/example/work/pull/20",
  ]);
  expect(result.decisions.length).toBe(1);
});

test("invalid schemas, duplicate IDs and invalid history bounds refuse without leaking input", () => {
  const input = reportInput();
  for (const data of [
    { ...input, schemaVersion: 2 },
    { ...input, questions: [...input.questions, input.questions[0]] },
    { ...input, historyRange: { start: observedAt, end: "2026-11-29T09:30:00.000Z" } },
    { ...input, questions: [{ ...input.questions[0], options: [...input.questions[0].options, input.questions[0].options[0]] }] },
    { ...input, source: "X".repeat(501) + "raw-private-fixture" },
  ]) {
    const result = run(data);
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({ schemaVersion: 1, command: "prepare", status: "refused", reason: "invalid_report" });
    expect(result.stderr.toString()).not.toContain("raw-private-fixture");
  }
});

test("Mac Reports retain the day of recorded merges and order deliveries that share a day", () => {
  const section = `## Reports
- 2026-11-27: The owner merged PR #201.
- 2026-11-27: the owner merged PR #200 (proportional-review follow-up verdicts).
- 2026-11-27: Schedule a review of the note ‘the owner merged PR #202’.
- 2026-11-27: Unchecked claim: owner merged PR #203.
- 2026-11-27: PR #204 merged in the example, but remains open in this workstream.
`;
  const document = markdown.replace(/## Reports\n[\s\S]*?(?=## Owner decisions)/, section + "\n");
  const parsed = prepared(document, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", "https://github.com/michielvha/vh-adlc/issues/179", "--observed-at", observedAt]);
  expect(parsed.deliveries).toMatchObject([
    { id: "pr-200", recordedAt: "2026-11-27T00:00:00.000Z", recordedPrecision: "day",
      source: "https://github.com/michielvha/vh-adlc/pull/200" },
    { id: "pr-201", recordedAt: "2026-11-27T00:00:00.000Z", recordedPrecision: "day",
      source: "https://github.com/michielvha/vh-adlc/pull/201" },
  ]);
});

test("Mac Reports retain annotated and grouped live merge statements", () => {
  const section = `## Reports
- 2026-11-27: the owner merged #182 on its Claude reviews and green CI, to unblock a Mac run.
- 2026-11-28: the owner merged #202 (Codex reviews on macOS) and #203 (#172 record).
- 2026-11-28: the owner merged #181, #192 and #189 ("merge all"); #190 held on a version conflict.
- 2026-11-28: the owner merged #190 (remote-gui red, #188) and accepted #101.
- 2026-11-28: the owner merged #213, accepted #101, and said ship #207.
- 2026-11-28: the owner merged [PR #216](https://github.com/example/work/pull/216) and [PR #217](https://github.com/example/work/issues/217).
- 2026-11-28: PR #204 merged (in the example only).
- 2026-11-28: PR #205 merged in the example, but remains open in this workstream.
`;
  const document = markdown.replace(/## Reports\n[\s\S]*?(?=## Owner decisions)/, section + "\n");
  const { deliveries } = prepared(document, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(deliveries.map(({ id }: { id: string }) => id)).toEqual([
    "pr-181", "pr-189", "pr-190", "pr-192", "pr-202", "pr-203", "pr-213", "pr-216", "pr-182",
  ]);
});

test("typed preparation classifies an explicitly bounded source as partial workstream history", () => {
  const full = { ...reportInput(), historyCoverage: "complete" };
  const ranged = prepared(full);
  expect(ranged).toMatchObject({
    historyCoverage: "partial",
    historyRange: { start: "2026-11-28T10:15:00.000Z", end: "2026-11-29T07:30:00.000Z" },
  });
  const onlyStart = prepared({ ...full, historyRange: { start: full.historyRange.start } });
  expect(onlyStart.historyCoverage).toBe("partial");
  expect(onlyStart.historyRange).toBeUndefined();
});

test("wrapped Mac decisions retain their choices, recommendation, reply and channel", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** We need a decision. A: Keep the test",
    "  B: Park the work.",
    "  **Recommendation:** A.",
    '  **Reply in "Worker":** `keep  the test`.',
    "- **Separate question.** Ask the owner.",
  ].join("\n"));
  const { questions } = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(questions.slice(2)).toMatchObject([
    { title: "Which next step?", reason: "We need a decision.", channel: "Worker", options: [
      { label: "A", detail: "Keep the test", recommended: true, reply: "keep  the test" },
      { label: "B", detail: "Park the work." },
    ] },
    { title: "Separate question.", channel: null, options: [] },
  ]);
});

test("Mac Markdown retains explicit targets and nested choice details", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?**",
    "  Target: PR #163 at `9d51f135`.",
    "  We need a decision.",
    "  - **A:** Keep the test.",
    "    This covers the slow retry.",
    "  - **Park**: Keep the issue open.",
    "  Recommendation: A.",
    '  Reply in "Worker": `keep  the test`.',
  ].join("\n"));
  const { questions } = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(questions[2]).toMatchObject({
    target: "PR #163", targetRevision: "9d51f135", reason: "We need a decision.", channel: "Worker", options: [
      { label: "A", detail: "Keep the test. This covers the slow retry.", recommended: true, reply: "keep  the test" },
      { label: "Park", detail: "Keep the issue open." },
    ],
  });
});

test("reply text resembling question metadata keeps its exact bytes and destination in both readers", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** We need a decision.",
    '  A: Keep it. Reply in "Worker A": "Proceed. Target: docs  only.".',
    '  B: Park it. Reply in "Worker B": “Wait. Revision: deadbeef.”.',
  ].join("\n"));
  const args = ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const expected = { channel: null, options: [
    { replyChannel: "Worker A", reply: "Proceed. Target: docs  only." },
    { replyChannel: "Worker B", reply: "Wait. Revision: deadbeef." },
  ] };
  const report = prepared(body, args);
  expect(report.questions[2]).toMatchObject({ ...expected, target: null });
  expect(report.questions[2].targetRevision).toBeUndefined();
  const legacyBody = body.replace(/^- \*\*Cookie wait [^\n]+\n/m, "");
  const legacy = readMarkdownLedger({ title: "Mac status", body: legacyBody, updatedAt: observedAt }, "mac", ledgerUrl);
  expect(legacy.asks?.find(({ title }) => title === "Which next step?"))
    .toMatchObject({ ...expected, target: "Mac workstream" });
  const targeted = body.replace('We need a decision.\n', 'We need a decision.\n  Target: PR #163.\n');
  expect(prepared(targeted, args).questions[2]).toMatchObject({ ...expected, target: "PR #163" });
});

test("Mac Reports accept explicit deliveries and decline corrected or qualified merge claims", () => {
  const section = `## Reports
- 2026-11-27: PR #201 was merged into main after the checks passed.
- 2026-11-28: Delivered PR #202 to the workstream.
- 2026-11-29: The owner merged PR #203; correction: it was merged only in the dry run and remains open.
- 2026-11-29: The owner merged PR #204.
  Update: this was a rehearsal only and PR #204 is still open.
- 2026-11-29: The owner merged PR #205; this was only a simulation.
- 2026-11-28: [PR #206](https://github.com/example/work/pull/206#event-42) was merged.
- 2026-11-28: [PR #207](https://github.com/example/other/pull/207#event-42) was merged.
- 2026-11-28: [PR #208](https://github.com/example/work/pull/209#event-42) was merged.
`;
  const document = markdown.replace(/## Reports\n[\s\S]*?(?=## Owner decisions)/, section + "\n");
  const { deliveries } = prepared(document, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(deliveries).toMatchObject([
    { id: "pr-202", title: "PR #202 delivered" },
    { id: "pr-206", title: "PR #206 merged", source: "https://github.com/example/work/pull/206#event-42" },
    { id: "pr-201", title: "PR #201 merged" },
  ]);
});

test("Mac Reports qualify delivery claims against the PR they describe", () => {
  const section = `## Reports
- 2026-11-28: The owner merged PR #200. PR #201 remains open.
- 2026-11-29: PR #202 was merged into main. PR #203 remains open.
- 2026-11-29: The owner merged PR #204 and PR #205. PR #205 remains open.
- 2026-11-29: The owner merged PR #206. PR #206 remains open after the dry run.
- 2026-11-29: The owner merged PR #207. This was only a simulation.
- 2026-11-29: PR #214 was merged. Delivered PR #215 to the workstream.
- 2026-11-29: Review this note: "We drafted an example. The owner merged PR #216."
- 2026-11-29: PR #217 remains open. PR #217 was merged.
`;
  const { deliveries } = prepared(markdown.replace(/## Reports\n[\s\S]*?(?=## Owner decisions)/, section + "\n"),
    ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-202", "pr-204", "pr-214", "pr-215", "pr-217", "pr-200"]);
});

test("Mac Markdown attaches each recorded reply to its own choice", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    '  - **Keep:** Keep the test. Reply: "keep  the test".',
    "  - **Park:** Keep the issue open.",
    '    **Reply in "Worker":** `park  the work`.',
    "  **Recommendation:** Keep.",
  ].join("\n"));
  const { questions } = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(questions[2]).toMatchObject({
    reason: "Choose the next action.", channel: null, options: [
      { label: "Keep", detail: "Keep the test.", recommended: true, reply: "keep  the test" },
      { label: "Park", detail: "Keep the issue open.", reply: "park  the work", replyChannel: "Worker" },
    ],
  });
});

test("Mac Markdown attaches exact replies to lettered choices in the same channel", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    '  A: Keep the test. Reply in "Worker": "keep  the test".',
    "  B: Keep the issue open.",
    '    Reply in "Worker": "park  the work".',
    "  Recommendation: A.",
  ].join("\n"));
  const { questions } = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(questions[2]).toMatchObject({
    channel: "Worker", options: [
      { label: "A", detail: "Keep the test.", recommended: true, reply: "keep  the test" },
      { label: "B", detail: "Keep the issue open.", reply: "park  the work" },
    ],
  });
});

test("conflicting choice replies cannot fill the recommended choice or become standalone replies", () => {
  const body = markdown.replace(/## Open decisions\n[\s\S]*?(?=## Reports)/, [
    "## Open decisions",
    '- **Choose the next action.**',
    '  A: Deploy using the approved procedure Reply in "Worker": "ship  it". Reply in "Worker": "ship another".',
    '  B: Park the work. Reply in "Worker": "park  it".',
    "  Recommendation: A.",
    '  Reply in "Worker": "review separately".',
    "",
    "",
  ].join("\n"));
  const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  const legacy = readMarkdownLedger({ title: "Mac status", body, updatedAt: observedAt }, "mac", ledgerUrl);
  for (const options of [report.questions[0].options, legacy.asks?.[0]?.options]) {
    expect(options?.map(({ label, reply, recommended }: { label: string; reply?: string; recommended?: boolean }) =>
      [label, reply, recommended])).toEqual([
      ["A", undefined, true], ["B", "park  it", undefined],
      ["Reply recorded in the ledger", "review separately", undefined],
    ]);
  }
});

test.each([
  'Reply in "": "park".',
  'Reply in "   ": "park".',
  'Reply in "Worker" "park".',
  'Reply in "Worker":',
  'Reply in "Worker": "".',
  'Reply in "Worker": "unfinished',
  'Reply in "Worker": unquoted',
  "Reply in Worker queue: wait now.",
  "Reply in Worker.Team queue: wait now.",
  'Reply in "Worker queue" wait now: use the checklist.',
  "Reply in: wait now.",
  "**Reply in:** wait now.",
  'Reply in"Worker": "wait now".',
])("malformed declarations inside choice prose keep a readable choice: %s", (declaration) => {
  const result = decisionChoices([
    'A: First choice Reply in "Worker": "ship  it".',
    "B: Deploy using the approved procedure " + declaration,
    "Recommendation: B.",
    'Reply in "Worker": "inspect separately".',
  ].join("\n"));
  expect(result).toMatchObject({
    replyProblem: "malformed",
    choices: [
      { label: "A", reply: "ship  it" },
      { label: "B", detail: "Deploy using the approved procedure", recommended: true },
      { label: "Reply recorded in the ledger", reply: "inspect separately" },
    ],
  });
  expect(result.choices[1].reply).toBeUndefined();
});

test("ordinary reply prose keeps literal colons and later exact declarations", () => {
  const result = decisionChoices([
    'A: Please reply in "Worker" when ready. Reply in "Worker": "ship  it".',
    'B: Read this note: ‘Reply in "": "park"’. Reply in "Worker": "park  it".',
    'C: Review. Reply in "Worker": "review  it". Reply in "Worker": "review  it".',
    'D: Please reply in the "Worker: queue" tomorrow. Reply in "Worker": "check  it".',
    'E: Please reply in `Worker: queue` tomorrow Reply in "Worker": "read  it".',
    'F: Please reply in “Worker: queue” when ready. Reply in "Worker": "see  it".',
    'G: Please reply in the Worker chat tomorrow. Reply in "Worker": "ship  tomorrow".',
  ].join("\n"));
  expect(result).not.toHaveProperty("replyProblem");
  expect(result.choices).toMatchObject([
    { detail: 'Please reply in "Worker" when ready.', reply: "ship  it" },
    { reply: "park  it" }, { reply: "review  it" },
    { detail: 'Please reply in the "Worker: queue" tomorrow.', reply: "check  it" },
    { detail: 'Please reply in `Worker: queue` tomorrow', reply: "read  it" },
    { detail: "Please reply in “Worker: queue” when ready.", reply: "see  it" },
    { detail: "Please reply in the Worker chat tomorrow.", reply: "ship  tomorrow" },
  ]);
});

test.each([
  ["https://example.invalid/a_(b)#check:guide", "."],
  ["https://example.invalid/a_(b)#check:guide", ";"],
  ["https://example.invalid/a_(b_(c))#check:guide", "."],
  ["https://example.invalid/a_(b_(c))#check:guide", ";"],
])("both Markdown prepare modes keep ordinary reply prose with %s and trailing %s", (url, punctuation) => {
  const repository = "https://github.com/example/work";
  const body = markdown.replace('Reply in "Worker": "continue".', ["",
    `  A: Please reply in ${url}${punctuation} Read PR #41: it has the checklist. Reply in "Worker": "keep  now".`,
    '  B: Park the work. Reply in "Worker": "park  it".',
  ].join("\n"));
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  const plain = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  expect(plain.questions[2].options).toMatchObject([
    { label: "A", detail: `Please reply in ${url}${punctuation} Read PR #41: it has the checklist.`, reply: "keep  now" },
    { label: "B", detail: "Park the work.", reply: "park  it" },
  ]);
  expect(observed.questions).toEqual(plain.questions);
});

test("a malformed declaration leaves a separate exact reply on the same line readable", () => {
  const result = decisionChoices([
    'A: Ship Reply in Worker queue: wait now. Reply in "Worker": "ship  it".',
    'B: Park Reply in "Worker": "park  it".',
  ].join("\n"));
  expect(result).toMatchObject({
    replyProblem: "malformed",
    choices: [
      { label: "A", detail: "Ship", reply: "ship  it" },
      { label: "B", detail: "Park", reply: "park  it" },
    ],
  });
});

test.each([
  'Please reply in "Worker" when ready. Read PR #41: it has the checklist.',
  "Please reply in the Worker chat tomorrow. Read PR #41: it has the checklist.",
  'Please reply in "Worker" when ready! Read PR #41: it has the checklist.',
  "Please reply in the Worker chat tomorrow; read PR #41: it has the checklist.",
  'Please reply in "Worker" at 10:30 UTC. Read PR #41: it has the checklist.',
  "Please reply in the Worker chat at 08:05. Read PR #41: it has the checklist.",
  'Please reply in "Worker" at 2026-11-30T12:15:00+02:00. Read PR #41: it has the checklist.',
  'Please reply in "Worker" at https://example.invalid:8443/chat. Read PR #41: it has the checklist.',
  'Please reply in "Worker" using [the checklist](https://github.com/example/work/pull/41) tomorrow. Read PR #41: it has the checklist.',
  "Please reply in the Worker chat using [PR #41: checklist](https://github.com/example/work/pull/41#check:guide) tomorrow. Read PR #41: it has the checklist.",
  'Please reply in "Worker" using [the checklist](https://example.invalid/a_(b)#check:guide) tomorrow. Read PR #41: it has the checklist.',
  "Please reply in the Worker chat using [PR #41: checklist](https://example.invalid/a_(b_(c))#check:guide) tomorrow. Read PR #41: it has the checklist.",
])("both Markdown preparers preserve ordinary instructions before later prose: %s", (prose) => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".',
    '**Which next step?** Review the checklist.\n  A: ' + prose + ' Reply in "Worker": "check  it".');
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status",
    "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const plain = prepared(body, ["--markdown", ...args]);
  const reference = { kind: "pull-request", number: 41, state: "open" };
  const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [reference] },
    ["--markdown-observations", ...args]);
  const questions = [plain, observed].map(({ questions }) =>
    questions.find(({ title }: { title: string }) => title === "Which next step?"));
  const expected = { channel: "Worker", options: [{ detail: prose, reply: "check  it" }] };
  expect(questions).toMatchObject([expected, expected]);
  expect(observed.references).toContainEqual(reference);
});

test("other independent same-line fields do not reserve earlier reply prose", () => {
  const result = decisionChoices([
    'A: Please reply in the Worker chat tomorrow. Authorization: Update docs. Reply in "Worker": "ship  it".',
    'B: Please reply in the Worker chat next week. Recommendation: B.',
    'C: Please reply in the Worker chat when ready. D: Park. Reply in "Worker": "park  it".',
  ].join("\n"));
  expect(result).not.toHaveProperty("replyProblem");
  expect(result.choices).toMatchObject([
    { detail: "Please reply in the Worker chat tomorrow.", authorization: "Update docs", reply: "ship  it" },
    { detail: "Please reply in the Worker chat next week.", recommended: true },
    { detail: "Please reply in the Worker chat when ready." },
    { detail: "Park.", reply: "park  it" },
  ]);
});

test("target and revision after prose remain separate from reply fields", () => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status",
    "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const original = '**Which next step?** Reply in "Worker": "continue".';
  const updated = '**Which next step?** Please reply in the Worker chat tomorrow. Target: PR #42. Revision: 9d51f135.\n' +
    '  A: Proceed. Reply in "Worker": "continue".';
  expect(markdown).toContain(original);
  const body = markdown.replace(original, updated);
  const plain = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  for (const report of [plain, observed]) {
    const question = report.questions.find(({ title }: { title: string }) => title === "Which next step?");
    expect(question).toMatchObject({ target: "PR #42", targetRevision: "9d51f135",
      channel: "Worker", options: [{ reply: "continue" }] });
  }
});

test("Markdown keeps an answer channel local to its choice and preserves choice authorization", () => {
  const withOverrides = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    '  A: Keep the test. Authorization: Update docs. Reply in "Worker": "keep  the test".',
    '  B: Park the work. Reply: "park  the work".',
  ].join("\n"));
  const args = ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const question = prepared(withOverrides, args).questions[2];
  expect(question.channel).toBeNull();
  expect(question.options).toMatchObject([
    { label: "A", detail: "Keep the test.", authorization: "Update docs", replyChannel: "Worker", reply: "keep  the test" },
    { label: "B", reply: "park  the work" },
  ]);
  expect(question.options[1].replyChannel).toBeUndefined();
  const wrapped = withOverrides.replace(" Authorization: Update docs. ", "\n    Authorization: Update docs.\n    ");
  expect(prepared(wrapped, args).questions[2].options[0].authorization).toBe("Update docs");
  const overlong = wrapped.replace("Update docs.", "Add material. " + "x".repeat(500) + " Never publish the reference.");
  expect(run(overlong, args).exitCode).toBe(2);

  const split = prepared(withOverrides.replace('Reply in "Worker": "keep', 'Reply  in "Worker A": "keep')
    .replace('Reply: "park', 'Reply in "Worker B": "park'), args).questions[2];
  expect(split.options).toMatchObject([
    { replyChannel: "Worker A", reply: "keep  the test" },
    { replyChannel: "Worker B", reply: "park  the work" },
  ]);
  expect(split.channel).toBeNull();

  const common = prepared(withOverrides.replace('Reply: "park', 'Reply in "Worker": "park'), args).questions[2];
  expect(common.channel).toBe("Worker");
  expect(common.options.map((option: { replyChannel?: string }) => option.replyChannel)).toEqual([undefined, undefined]);
});

test("next-step status questions stay unknown and the latest completed PR event is order independent", () => {
  const repository = "https://github.com/example/work";
  const args = ["--markdown-observations", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const reports = ["- 2026-11-27: PR #41 delivered.", "- 2026-11-28: PR #41 merged."];
  for (const records of [reports, reports.toReversed()]) {
    const source = markdown.replace("working | wait", "Check whether PR #42 is open. PR #54 is open? PR #55 is open, correct? Draft PR #56 if ready | Check whether PR #53 is closed");
    const envelope = { repository, markdown: source.replace("- 2026-11-28: PR #20 merged.", records.join("\n")), references: [] };
    const unknown = prepared(envelope, args);
    expect(unknown.references).toContainEqual({ kind: "pull-request", number: 42, state: "unknown" });
    expect(unknown.references).toContainEqual({ kind: "pull-request", number: 53, state: "unknown" });
    expect(unknown.references).toContainEqual({ kind: "pull-request", number: 54, state: "unknown" });
    expect(unknown.references).toContainEqual({ kind: "pull-request", number: 55, state: "unknown" });
    expect(unknown.references).toContainEqual({ kind: "pull-request", number: 56, state: "unknown" });
    expect(unknown.deliveries.filter(({ id }: { id: string }) => id === "pr-41")).toMatchObject([
      { title: "PR #41 merged", recordedAt: "2026-11-28T00:00:00.000Z", source: repository + "/pull/41" },
    ]);
    const checked = { kind: "pull-request", number: 42, state: "open" };
    expect(prepared({ ...envelope, references: [checked] }, args).references).toContainEqual(checked);
  }
});

test("the explicit target repository survives preparation and a merge beats a delivery in either clause order", () => {
  const subject = markdown.replace("**Which next step?**", "**Which next step?** Target: [PR #42](https://github.com/example/other/pull/42).");
  const clauses = ["Delivered PR #42 to the workstream.", "PR #42 was merged."];
  for (const order of [clauses, clauses.toReversed()]) {
    const body = subject.replace("PR #20 merged.", order.join(" "));
    const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(report.questions[2].target).toBe("[PR #42](https://github.com/example/other/pull/42)");
    expect(report.deliveries.filter(({ id }: { id: string }) => id === "pr-42")).toMatchObject([
      { title: "PR #42 merged", recordedAt: "2026-11-28T00:00:00.000Z", source: "https://github.com/example/work/pull/42" },
    ]);
  }
});

test("later dated corrections retract the earlier merge and retain unrelated deliveries", () => {
  const repository = "https://github.com/example/work";
  const args = ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const reports = [
    "- 2026-11-25: The owner merged PR #201 and PR #202.",
    "- 2026-11-26: Correction: PR #201 was merged only in the dry run and remains open.",
    "- 2026-11-27: PR #203 merged.",
  ];
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, "## Reports\n" + reports.join("\n") + "\n\n## Owner decisions")
    .replace("working | wait", "PR #201 is open. | wait");
  for (const entries of [reports, reports.toReversed()]) {
    const report = prepared(body.replace(reports.join("\n"), entries.join("\n")), args);
    expect(report.deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-203", "pr-202"]);
    expect(report.references).toContainEqual({ kind: "pull-request", number: 201, state: "open" });
  }
  const otherOrder = body
    .replace("PR #201 was merged only in the dry run and remains open.", "The owner did not merge PR #201. PR #201 remains open.")
    .replace("PR #203 merged.", "Delivered PR #203 to the workstream. PR #203 remains open.");
  const corrected = prepared(otherOrder, args);
  expect(corrected.deliveries.map(({ title }: { title: string }) => title)).toEqual(["PR #203 delivered", "PR #202 merged"]);
  expect(corrected.references).toContainEqual({ kind: "pull-request", number: 201, state: "open" });

  const recovered = prepared(body.replace("PR #203 merged.", "PR #201 merged."), args);
  expect(recovered.deliveries[0]).toMatchObject({ title: "PR #201 merged", source: repository + "/pull/201" });
});

test("same-day merge corrections respect explicit relative ordering in both Markdown inputs", () => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const cases = [
    { correction: "", merge: ", later that day", merged: true },
    { correction: ", earlier that day", merge: "", merged: true },
    { correction: ", later that day", merge: "", merged: false },
    { correction: "", merge: "", merged: false },
  ];
  for (const { correction, merge, merged } of cases) {
    const reports = [
      `- 2026-11-30${correction}: Correction: PR #42 is still open.`,
      `- 2026-11-30${merge}: The owner merged PR #42.`,
    ];
    for (const entries of [reports, reports.toReversed()]) {
      const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
        "## Reports\n" + entries.join("\n") + "\n\n## Owner decisions")
        .replace("working | wait", "working | Inspect PR #42");
      const report = prepared(body, ["--markdown", ...args]);
      const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
      expect(observed.deliveries).toEqual(report.deliveries);
      expect(observed.references).toEqual(report.references);
      expect(report.deliveries).toMatchObject(merged ? [{ title: "PR #42 merged", recordedPrecision: "day",
        recordedAt: "2026-11-30T00:00:00.000Z", source: repository + "/pull/42" }] : []);
      expect(report.references).toContainEqual({ kind: "pull-request", number: 42, state: merged ? "merged" : "unknown" });
    }
  }
});

test("sequenced merge reports require an explicit dated completion in both Markdown inputs", () => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const reports = [
    "- 2026-11-30: The owner then merged PR #42.",
    "- 2026-11-30: The owner then merged PR #43 if the upload succeeded.",
    "- 2026-11-30: The owner then merged PR #44 in a staging rehearsal.",
    '- 2026-11-30: "The owner then merged PR #45."',
    "- 2026-11-30: The owner then merged PR #46 (provided verification succeeded).",
    "- 2026-11-30: The owner then merged PR #47 once review completes.",
  ];
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n" + reports.join("\n") + "\n\n## Owner decisions")
    .replace("working | wait", "working | Inspect PR #42, PR #43, PR #44, PR #45, PR #46 and PR #47");
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
  expect(report.deliveries).toMatchObject([{ title: "PR #42 merged", source: repository + "/pull/42" }]);
  expect(report.references).toEqual(expect.arrayContaining([42, 43, 44, 45, 46, 47].map((number) =>
    ({ kind: "pull-request", number, state: number === 42 ? "merged" : "unknown" }))));
});

test("a dated open correction restores a separately recorded delivery without preserving the merge", () => {
  const args = ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const reports = [
    "- 2026-11-25: PR #41 delivered.",
    "- 2026-11-26: PR #41 merged.",
    "- 2026-11-27: Correction: PR #41 remains open.",
    "- 2026-11-28: PR #42 was delivered to the workstream.",
  ];
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n" + reports.join("\n") + "\n\n## Owner decisions")
    .replace("working | wait", "PR #41 remains open. | Compare the build at \x60deadbeef\x60");
  const report = prepared(body, args);
  expect(report.deliveries.map(({ title }: { title: string }) => title)).toEqual([
    "PR #42 delivered", "PR #41 delivered",
  ]);
  expect(report.references).toContainEqual({ kind: "pull-request", number: 41, state: "open" });
  expect(report.sessions[0].next).toBe("Compare the build at \x60deadbeef\x60");
});

test("every dated correction clause applies only to its own earlier merge", () => {
  const args = ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const reports = [
    "- 2026-11-25: PR #41 delivered.",
    "- 2026-11-26: The owner merged PR #41, PR #42 and PR #43.",
    "- 2026-11-28: Checks reran. Correction: PR #41 remains open. Correction: PR #42 remains open. Correction: PR #43 remains open?",
  ];
  const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n" + reports.join("\n") + "\n\n## Owner decisions")
    .replace("working | wait", "PR #41 remains open. PR #42 remains open. | wait");
  const report = prepared(doc, args);
  expect(report.deliveries.map(({ title }: { title: string }) => title)).toEqual([
    "PR #43 merged", "PR #41 delivered",
  ]);
  expect(report.references).toEqual(expect.arrayContaining([41, 42].map((number) =>
    ({ kind: "pull-request", number, state: "open" }))));
});

test("PR evidence with a generic label still binds the claimed PR to its actual repository", () => {
  const args = ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const doc = markdown.replace("PR #20 merged.",
    "PR #42 merged ([source](https://github.com/example/other/pull/42)). " +
    "PR #43 merged ([source](https://github.com/example/work/pull/43#event-9)).");
  const report = prepared(doc, args);
  expect(report.deliveries).not.toContainEqual(expect.objectContaining({ id: "pr-42" }));
  expect(report.references).not.toContainEqual({ kind: "pull-request", number: 42, state: "merged" });
  expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-43", source: "https://github.com/example/work/pull/43#event-9" }));
});

test("explicit merge evidence is scoped to its own claim in a dated report", () => {
  const local = "https://github.com/example/work/pull/41#event-3";
  const report = prepared(markdown.replace("PR #20 merged.",
    `PR #41 merged ([source](${local})). Compare [PR #41](https://github.com/example/other/pull/41). ` +
    "Correction: [PR #41](https://github.com/example/other/pull/41) remains open."),
  ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-41", title: "PR #41 merged", source: local }));
  expect(report.references).toContainEqual({ kind: "pull-request", number: 41, state: "merged" });
});

test("a generic explicit source must identify the claimed pull request", () => {
  const report = prepared(markdown.replace("PR #20 merged.",
    "PR #43 merged ([source](https://github.com/example/other/pull/99)). " +
    "PR #44 merged ([source](https://github.com/example/work/pull/99)). " +
    "The owner merged [PR #45](https://github.com/example/work/pull/45#event-1) and " +
    "[PR #46](https://github.com/example/work/pull/46#event-2)."),
  ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries).not.toContainEqual(expect.objectContaining({ id: "pr-43" }));
  expect(report.deliveries).not.toContainEqual(expect.objectContaining({ id: "pr-44" }));
  expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-45", source: "https://github.com/example/work/pull/45#event-1" }));
  expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-46", source: "https://github.com/example/work/pull/46#event-2" }));
});

test("dated open corrections with a source retract only the named repository's merge", () => {
  const reports = [
    "- 2026-11-27: PR #41 merged. PR #42 merged.",
    "- 2026-11-28: Correction: PR #41 remains open ([source](https://github.com/example/work/pull/41#audit)). " +
      "Correction: PR #42 remains open ([source](https://github.com/example/other/pull/42#audit)).",
  ];
  const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n" + reports.join("\n") + "\n\n## Owner decisions")
    .replace("working | wait", "PR #41 remains open. PR #42 remains open. | wait");
  const { deliveries, references } = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-42"]);
  expect(references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 41, state: "open" }, { kind: "pull-request", number: 42, state: "unknown" },
  ]));
});

test("foreign comparison links and their follow-up state leave the local merge intact", () => {
  const local = "https://github.com/example/work/pull/41#event-3";
  const foreign = "[PR #41](https://github.com/example/other/pull/41)";
  for (const reports of [
    `PR #41 merged ([source](${local})). Compare ${foreign}. It remains open.`,
    `PR #41 merged ([source](${local}); compare ${foreign}).`,
  ]) {
    const doc = markdown.replace("PR #20 merged.", reports);
    const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-41", title: "PR #41 merged", source: local }));
  }
});

test("repeated merge assertions use the same evidence tie-break inside and across bullets", () => {
  const source = "https://github.com/example/work/pull/41#event-";
  const assertions = ["a", "z"].map((suffix) => `PR #41 merged ([source](${source}${suffix})).`);
  for (const ordered of [assertions, [...assertions].reverse()]) {
    for (const separator of [" ", "\n- 2026-11-28: "]) {
      const report = prepared(markdown.replace("PR #20 merged.", ordered.join(separator)),
        ["--markdown", "--workspace", "local", "--workstream", "mac",
          "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
      expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-41", source: source + "z" }));
    }
  }
});

test("literal reply fields inside exact answers do not change the common channel", () => {
  const exact = 'Reply in "Other": continue  with tests';
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    '  A: Keep going. Reply in "Owner": ' + "\x60" + exact + "\x60.",
    '  B: Park the work. Reply in "Owner": "park  the work".',
  ].join("\n"));
  const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  const legacyBody = body.replace(/^- \*\*Cookie wait [^\n]+\n/m, "");
  const legacy = readMarkdownLedger({ title: "Mac status", body: legacyBody, updatedAt: observedAt }, "mac", ledgerUrl);
  for (const question of [report.questions[2], legacy.asks?.find(({ title }) => title === "Which next step?")]) {
    expect(question).toMatchObject({ channel: "Owner", options: [{ reply: exact }, { reply: "park  the work" }] });
    expect(question?.options?.map(({ replyChannel }: { replyChannel?: string }) => replyChannel)).toEqual([undefined, undefined]);
  }
});

test("follow-up state uses the target of a descriptively labelled comparison", () => {
  const local = "https://github.com/example/work/pull/41#event";
  const doc = markdown.replace("PR #20 merged.",
    `PR #41 merged ([source](${local})). Compare [Related PR](https://github.com/example/other/pull/41). It remains open.`);
  const { deliveries } = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(deliveries).toContainEqual(expect.objectContaining({ id: "pr-41", source: local }));
});

test("inline code examples do not assert delivery or State facts", () => {
  const code = "\x60Output follows. PR #41 merged. End of output.\x60";
  const stateCode = "\x60\x60Output follows. PR #42 merged. Use \x60git status\x60.\x60\x60";
  const doc = markdown.replace("PR #20 merged.", `Report scheduling ${code}. PR #43 merged.`)
    .replace("working | wait", `${stateCode}. PR #44 is open. | wait`);
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries).not.toContainEqual(expect.objectContaining({ id: "pr-41" }));
  expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-43" }));
  expect(report.references).not.toContainEqual({ kind: "pull-request", number: 42, state: "merged" });
  expect(report.references).toContainEqual({ kind: "pull-request", number: 44, state: "open" });
});

test("spelled-out pull request merge assertions match abbreviated reports", () => {
  const doc = markdown.replace("PR #20 merged.",
    "Pull request #41 was merged. The owner merged pull request #42 and PR #43.");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  for (const number of [41, 42, 43]) {
    expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-" + number }));
    expect(report.references).toContainEqual({ kind: "pull-request", number, state: "merged" });
  }
});

test("reversing multiple citations inside a merge assertion preserves its evidence URL", () => {
  const source = "https://github.com/example/work/pull/41#event-";
  const citations = ["a", "z"].map((suffix) => `[source](${source}${suffix})`);
  for (const ordered of [citations, [...citations].reverse()]) {
    const report = prepared(markdown.replace("PR #20 merged.", `PR #41 merged (${ordered.join(", ")}).`),
      ["--markdown", "--workspace", "local", "--workstream", "mac",
        "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-41", source: source + "z" }));
  }
});

test("matching code-span delimiters preserve literal backticks in a choice reply", () => {
  const exact = "run \x60go test\x60 now";
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    '  A: Keep going. Reply in "Owner": ' + "\x60\x60" + exact + "\x60\x60.",
    '  B: Park the work. Reply in "Owner": "park".',
  ].join("\n"));
  const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  const legacyBody = body.replace(/^- \*\*Cookie wait [^\n]+\n/m, "");
  const legacy = readMarkdownLedger({ title: "Mac status", body: legacyBody, updatedAt: observedAt }, "mac", ledgerUrl);
  for (const question of [report.questions[2], legacy.asks?.find(({ title }) => title === "Which next step?")]) {
    expect(question).toMatchObject({ channel: "Owner", options: [{ label: "A", reply: exact }, { label: "B", reply: "park" }] });
  }
});

test("dated deliveries preserve a validated attached pull request citation", () => {
  const source = "https://github.com/example/work/pull/41#event";
  const reports = `PR #41 was delivered ([Source](${source})). ` +
    "Delivered PR #42 ([Source](https://github.com/example/other/pull/42)).";
  const { deliveries } = prepared(markdown.replace("PR #20 merged.", reports),
    ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(deliveries).toContainEqual(expect.objectContaining({ id: "pr-41", title: "PR #41 delivered", source,
    recordedAt: "2026-11-28T00:00:00.000Z" }));
  expect(deliveries).not.toContainEqual(expect.objectContaining({ id: "pr-42" }));
});

test("quoted examples and qualified dry runs do not establish State facts", () => {
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  const repository = "https://github.com/example/work";
  const document = markdown.replace("working | wait", 'Waiting. The summary quotes "Example output. PR #41 merged. End of output.". ' +
    "PR #42 merged only in the dry run. PR #43 merged. PR #44 remains open. | wait");
  for (const [mode, input] of [["--markdown", document], ["--markdown-observations", JSON.stringify({
    repository, markdown: document, references: [{ kind: "pull-request", number: 43, state: "open" }],
  })]]) {
    const { references } = prepared(input, [mode, ...args]);
    expect(references).not.toContainEqual({ kind: "pull-request", number: 41, state: "merged" });
    expect(references).not.toContainEqual({ kind: "pull-request", number: 42, state: "merged" });
    expect(references).toContainEqual({ kind: "pull-request", number: 43, state: mode === "--markdown" ? "merged" : "open" });
    expect(references).toContainEqual({ kind: "pull-request", number: 44, state: "open" });
  }
});

test("parenthesized rehearsals do not establish deliveries or State facts", () => {
  const doc = markdown.replace("PR #20 merged.", "PR #41 was merged (dry run). PR #42 was merged.")
    .replace("working | wait", "PR #43 was merged (dry run). PR #44 was merged (simulation only). | wait");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-24", "pr-42"]);
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 42, state: "merged" }, { kind: "pull-request", number: 43, state: "unknown" },
    { kind: "pull-request", number: 44, state: "unknown" },
  ]));
});

test("rehearsal annotations apply to their own pull request in grouped reports", () => {
  for (const rehearsal of ["dry run", "staging rehearsal"]) {
    const doc = markdown.replace("PR #20 merged.",
      `The owner merged PR #41 (live) and PR #42 (${rehearsal}). ` +
      "PR #43 was merged (staging rehearsal). PR #44 was merged (after staging rehearsal).")
      .replace("working | wait", "PR #41 is open. PR #45 was merged (staging rehearsal). | wait");
    const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(report.deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-24", "pr-41", "pr-44"]);
    expect(report.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 41, state: "unknown" }, { kind: "pull-request", number: 45, state: "unknown" },
    ]));
  }
});

test("a quoted rehearsal cannot retract a completed live merge", () => {
  const doc = markdown.replace("PR #20 merged.",
    'PR #41 was merged (live). The owner quoted "PR #41 was merged (staging rehearsal)" as an example.');
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-41", title: "PR #41 merged" }));
  expect(report.references).toContainEqual({ kind: "pull-request", number: 41, state: "merged" });
});

test("State rehearsal qualifiers apply only to their own comma-separated assertion", () => {
  for (const value of ["PR #41 is open, PR #42 was merged (staging rehearsal).",
    "PR #42 was merged (dry run), PR #41 is open."]) {
    const doc = markdown.replace("working | wait", `${value} PR #43 is open, if checks pass. | wait`);
    const report = prepared(JSON.stringify({ repository: "https://github.com/example/work", markdown: doc, references: [] }),
      ["--markdown-observations", "--workspace", "local", "--workstream", "mac",
        "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(report.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 41, state: "open" }, { kind: "pull-request", number: 42, state: "unknown" },
      { kind: "pull-request", number: 43, state: "unknown" },
    ]));
  }
});

test("a report about a rehearsal leaves the PR's separate delivery intact", () => {
  const doc = markdown.replace("PR #20 merged.", "PR #41 was delivered. PR #41 was merged (dry run).");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries).toContainEqual(expect.objectContaining({ id: "pr-41", title: "PR #41 delivered" }));
  expect(report.references).not.toContainEqual({ kind: "pull-request", number: 41, state: "merged" });
});

test("shared State qualifiers and separate questions retain their scopes", () => {
  const cases = [
    ["If the owner approves, PR #41 stays open and PR #42 is closed.", "unknown", "unknown"],
    ["For the rehearsal, PR #41 was merged, PR #42 was closed.", "unknown", "unknown"],
    ["PR #41 is open, and is PR #42 closed?", "open", "unknown"],
    ["PR #41 is open, correct? PR #42 is closed, if approved.", "unknown", "unknown"],
  ];
  for (const [state, first, second] of cases) {
    const doc = markdown.replace("working | wait", `${state} | wait`);
    const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(report.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 41, state: first }, { kind: "pull-request", number: 42, state: second },
    ]));
  }
});

test("indented code is excluded from dated delivery history", () => {
  const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n\n    - 2026-11-27: PR #41 was merged.\n\n- 2026-11-28: PR #42 was delivered.\n\n## Owner decisions");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-42"]);
  expect(report.references).not.toContainEqual({ kind: "pull-request", number: 41, state: "merged" });
});

test("a dated is-open correction retracts only the earlier merge", () => {
  const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n- 2026-11-26: PR #41 was delivered.\n- 2026-11-27: PR #41 was merged.\n" +
    "- 2026-11-28: Correction: PR #41 is open.\n\n## Owner decisions")
    .replace("working | wait", "PR #41 is open. | wait");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries).toMatchObject([{ id: "pr-41", title: "PR #41 delivered" }]);
  expect(report.references).toContainEqual({ kind: "pull-request", number: 41, state: "open" });
});

test("an inline reply before the recommendation stays on its own choice", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".',
    '**Which next step?** A: Keep. B: Park. Reply in "Worker B": "park  it". Recommendation: A.');
  const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  const legacyBody = body.replace(/^- \*\*Cookie wait [^\n]+\n/m, "");
  const legacy = readMarkdownLedger({ title: "Mac status", body: legacyBody, updatedAt: observedAt }, "mac", ledgerUrl);
  for (const question of [report.questions[2], legacy.asks?.find(({ title }) => title === "Which next step?")]) {
    expect(question).toMatchObject({ options: [{ label: "A", recommended: true }, { label: "B", reply: "park  it" }] });
    expect(question?.options?.[0].reply).toBeUndefined();
    expect(question?.options?.[1].replyChannel ?? question?.channel).toBe("Worker B");
  }
});

test("an explicitly shared trailing State qualifier applies to each part", () => {
  for (const state of ["PR #41 is open and PR #42 is closed, both only if the owner approves.",
    "PR #41 was merged and PR #42 was closed (both in rehearsal).", "PR #41 is open and PR #42 is closed unless the owner objects."]) {
    const doc = markdown.replace("working | wait", `${state} | wait`);
    const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(report.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 41, state: "unknown" }, { kind: "pull-request", number: 42, state: "unknown" },
    ]));
  }
});

test.each([
  ["the reported comma-and case", "PR #41 is open, and PR #43 stays closed if the owner approves #43.", "open"],
  ["a trailing condition on the named last item", "PR #41 is open and PR #43 stays closed if the owner approves PR #43.", "open"],
  ["two full clauses with a comma", "PR #41 is open, and PR #43 stays closed if the owner approves.", "open"],
  ["a separate draft with a prerequisite", "PR #41 is open, and draft PR #43 after owner approval.", "open"],
  ["a draft prerequisite that names its item", "PR #41 is open and draft PR #43 after the owner approves #43.", "open"],
  ["a semicolon boundary", "PR #41 is open; PR #43 stays closed if the owner approves #43.", "open"],
  ["an ambiguous trailing condition", "PR #41 is open and PR #43 stays closed if the owner approves.", "unknown"],
  ["an explicitly shared condition", "PR #41 is open, and PR #43 stays closed, both only if the owner approves #43.", "unknown"],
  ["an explicitly shared draft condition", "PR #41 is open, and draft PR #43, both only if the owner approves #43.", "unknown"],
  ["a shared leading condition", "If the owner approves #43, PR #41 is open, and PR #43 stays closed.", "unknown"],
])("Markdown State scopes separate and shared prerequisites for %s", (_name, text, firstState) => {
  const body = markdown.replace("working | wait", text + " | Inspect PR #41 and PR #43");
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  const repository = "https://github.com/example/work";
  const plain = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  const first = { kind: "pull-request", number: 41, state: firstState };
  const second = { kind: "pull-request", number: 43, state: "unknown" };
  for (const result of [plain, observed]) {
    expect(result.references).toEqual(expect.arrayContaining([first, second]));
  }
  const checked = { ...second, state: "closed" };
  const verified = prepared({ repository, markdown: body, references: [checked] }, ["--markdown-observations", ...args]);
  expect(verified.references).toEqual(expect.arrayContaining([first, checked]));
});

test("the latest delivery can follow an unretracted merged state", () => {
  const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n- 2026-11-27: PR #41 was merged.\n- 2026-11-28: PR #41 was delivered.\n\n## Owner decisions");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries).toMatchObject([{ id: "pr-41", title: "PR #41 delivered" }]);
  expect(report.references).toContainEqual({ kind: "pull-request", number: 41, state: "merged" });
});

test("explicitly unchecked Markdown claims establish neither delivery nor inferred state", () => {
  const doc = markdown.replace("PR #20 merged.", "PR #41 was merged (unchecked claim). PR #43 was merged.")
    .replace("working | wait", "PR #42 is open (unchecked claim). PR #44 is open. | wait");
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  for (const [mode, input] of [["--markdown", doc], ["--markdown-observations", JSON.stringify({
    repository: "https://github.com/example/work", markdown: doc, references: [{ kind: "pull-request", number: 42, state: "closed" }],
  })]]) {
    const report = prepared(input, [mode, ...args]);
    expect(report.deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-24", "pr-43"]);
    expect(report.references).not.toContainEqual({ kind: "pull-request", number: 41, state: "merged" });
    expect(report.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 42, state: mode === "--markdown" ? "unknown" : "closed" },
      { kind: "pull-request", number: 43, state: "merged" }, { kind: "pull-request", number: 44, state: "open" },
    ]));
  }
});

test("nested option bullets retain their scoped fields at either valid indentation", () => {
  for (const indent of ["  ", "    "]) {
    const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
      "**Which next step?** Choose the next action.",
      indent + "- **Keep:** Keep the check.",
      indent + "  Authorization: Update checks.",
      indent + '  Reply in "Worker A": "keep  it".',
      indent + "- **Park:** Leave it queued.",
      indent + "  Authorization: Keep the issue open.",
      indent + '  Reply in "Worker B": "park  it".',
    ].join("\n"));
    const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    const legacyBody = body.replace(/^- \*\*Cookie wait [^\n]+\n/m, "");
    const legacy = readMarkdownLedger({ title: "Mac status", body: legacyBody, updatedAt: observedAt }, "mac", ledgerUrl);
    for (const question of [report.questions[2], legacy.asks?.find(({ title }) => title === "Which next step?")]) {
      expect(question).toMatchObject({ channel: null, options: [
        { label: "Keep", authorization: "Update checks", reply: "keep  it", replyChannel: "Worker A" },
        { label: "Park", authorization: "Keep the issue open", reply: "park  it", replyChannel: "Worker B" },
      ] });
    }
  }
});

test("standalone and shared unverified markers leave PRs unrecorded", () => {
  const doc = markdown.replace("PR #20 merged.", "PR #41 was merged (unverified). PR #42 was merged. " +
    "The owner merged PR #43 and PR #44 (both were unverified claims).")
    .replace("working | wait", "PR #45 is open (unverified). PR #46 is open and PR #47 is closed (both were unverified). | wait");
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  const report = prepared(doc, ["--markdown", ...args]);
  const withObservation = prepared(JSON.stringify({ repository: "https://github.com/example/work", markdown: doc,
    references: [{ kind: "pull-request", number: 45, state: "open" }] }), ["--markdown-observations", ...args]);
  for (const result of [report, withObservation]) {
    expect(result.deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-24", "pr-42"]);
    expect(result.references).not.toContainEqual({ kind: "pull-request", number: 41, state: "merged" });
    expect(result.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 42, state: "merged" }, { kind: "pull-request", number: 46, state: "unknown" },
      { kind: "pull-request", number: 47, state: "unknown" },
    ]));
  }
  expect(report.references).toContainEqual({ kind: "pull-request", number: 45, state: "unknown" });
  expect(withObservation.references).toContainEqual({ kind: "pull-request", number: 45, state: "open" });
});

test("numbered choices retain their fields and exclude an indented code sibling", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    "    1. **Keep:** Keep the check.",
    "       Authorization: Update checks.",
    '       Reply in "Worker A": "keep  it".',
    '           Reply in "Example": "ignored".',
    "    2. **Park:** Leave it queued.",
    "       Authorization: Keep the issue open.",
    '       Reply in "Worker B": "park  it".',
  ].join("\n"));
  const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  const legacyBody = body.replace(/^- \*\*Cookie wait [^\n]+\n/m, "");
  const legacy = readMarkdownLedger({ title: "Mac status", body: legacyBody, updatedAt: observedAt }, "mac", ledgerUrl);
  for (const question of [report.questions[2], legacy.asks?.find(({ title }) => title === "Which next step?")]) {
    expect(question).toMatchObject({ channel: null, options: [
      { label: "Keep", authorization: "Update checks", reply: "keep  it", replyChannel: "Worker A" },
      { label: "Park", authorization: "Keep the issue open", reply: "park  it", replyChannel: "Worker B" },
    ] });
  }
});

test("explicit not-verified and negated draft statements stay unrecorded", () => {
  const doc = markdown.replace("PR #20 merged.", "PR #42 merged (not verified). PR #43 merged.")
    .replace("working | wait", "Draft PR #41 was never created. PR #46 is open (not verified). PR #47 is closed. | wait");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-24", "pr-43"]);
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 41, state: "unknown" }, { kind: "pull-request", number: 46, state: "unknown" },
    { kind: "pull-request", number: 43, state: "merged" }, { kind: "pull-request", number: 47, state: "closed" },
  ]));
});

test("actor-first reports retain unambiguous dated work completions", () => {
  const doc = markdown.replace("PR #20 merged.", "The owner delivered PR #44 to the workstream. " +
    "The owner merged PR #45 after the checks passed. The owner will deliver PR #46. " +
    "The owner merged PR #47 (not verified).");
  const { deliveries } = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(deliveries.map(({ title }: { title: string }) => title)).toEqual(["PR #24 merged", "PR #44 delivered", "PR #45 merged"]);
  expect(deliveries[1]).toMatchObject({ recordedAt: "2026-11-28T00:00:00.000Z", source: "https://github.com/example/work/pull/44" });
});

test("indented question metadata reaches the target and revision fields", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.", "    Target: PR #42.", "    Revision: a1b2c3d4.",
    '  Reply in "Worker": "continue".',
  ].join("\n"));
  const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.questions[2]).toMatchObject({ reason: "Choose the next action.", target: "PR #42", targetRevision: "a1b2c3d4" });
});

test("pending verification is context for both Reports and State", () => {
  const doc = markdown.replace("PR #20 merged.", "PR #42 was merged (pending verification). PR #43 was merged.")
    .replace("working | wait", "PR #46 is open (pending verification). PR #50 is open. PR #51 is open? | wait");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-24", "pr-43"]);
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 46, state: "unknown" }, { kind: "pull-request", number: 50, state: "open" },
    { kind: "pull-request", number: 51, state: "unknown" },
  ]));
});

test("conjoined explicit completions keep separate PR evidence", () => {
  const first = "https://github.com/example/work/pull/43#a";
  const second = "https://github.com/example/work/pull/44#b";
  const doc = markdown.replace("PR #20 merged.", `[PR #43](${first}) was merged and [PR #44](${second}) was delivered to the workstream. ` +
    "PR #45 was merged and PR #46 was delivered (both were unverified).");
  const { deliveries } = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(deliveries.map(({ title }: { title: string }) => title)).toEqual(["PR #24 merged", "PR #43 merged", "PR #44 delivered"]);
  expect(deliveries.slice(1).map(({ source }: { source: string }) => source)).toEqual([first, second]);
});

test("an emphasized revision reaches the decision field without its Markdown delimiters", () => {
  const doc = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.", "    Revision: **a1b2c3d4**.", '  Reply in "Worker": "continue".',
  ].join("\n"));
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.questions[2]).toMatchObject({ reason: "Choose the next action.", targetRevision: "a1b2c3d4" });
});

test("authorization remains distinct when choice prose follows the exact reply", () => {
  const doc = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.", "  A: Review the change.", "    Authorization: Review only.",
    '    Reply in "Reviewer": "review  again".', "    Wait for the next local run.",
    '  B: Park the work. Reply in "Owner": "park".',
  ].join("\n"));
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.questions[2]).toMatchObject({ channel: null, options: [
    { label: "A", detail: "Review the change. Wait for the next local run.", authorization: "Review only",
      reply: "review  again", replyChannel: "Reviewer" },
    { label: "B", detail: "Park the work.", reply: "park", replyChannel: "Owner" },
  ] });
});

test("actor-first conjunctions and grouped deliveries retain each evidence URL", () => {
  const root = "https://github.com/example/work/pull/";
  const doc = markdown.replace("PR #20 merged.",
    `PR #42 was merged and the owner delivered [PR #43](${root}43#handoff) to the workstream. ` +
    `The owner delivered [PR #44](${root}44#a) and [PR #45](${root}45#b) to the workstream.`);
  const { deliveries } = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(deliveries.map(({ title }: { title: string }) => title)).toEqual([
    "PR #24 merged", "PR #42 merged", "PR #43 delivered", "PR #44 delivered", "PR #45 delivered",
  ]);
  expect(deliveries.slice(1).map(({ source }: { source: string }) => source)).toEqual([root + "42", root + "43#handoff", root + "44#a", root + "45#b"]);
});

test("dated corrections recognize either placement of only without losing a real delivery", () => {
  const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n- 2026-11-24: PR #41 was delivered. PR #41 was merged. PR #42 was merged.\n" +
    "- 2026-11-29: Correction: PR #41 was only merged in a rehearsal. Correction: PR #42 was merged only in a rehearsal.\n\n## Owner decisions")
    .replace("working | wait", "PR #41 is open. PR #42 is open. | wait");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries).toMatchObject([{ id: "pr-41", title: "PR #41 delivered" }]);
  expect(report.references).toEqual(expect.arrayContaining([41, 42].map((number) => ({ kind: "pull-request", number, state: "open" }))));
});

test("unopened and future drafts leave fallback state unknown", () => {
  const doc = markdown.replace("working | wait", "Draft PR #61 has not yet been opened. Draft PR #62 was opened. " +
    "Draft PR #63 will be opened tomorrow. | wait");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 61, state: "unknown" }, { kind: "pull-request", number: 62, state: "draft" },
    { kind: "pull-request", number: 63, state: "unknown" },
  ]));
});

test("an inline authorization stops at its exact reply field", () => {
  const doc = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    '  A: Review the change. Authorization: Review only. Reply in "Reviewer": "review  again". Wait for the next local run.',
    '  B: Park the work. Reply in "Owner": "park".',
  ].join("\n"));
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.questions[2]).toMatchObject({ channel: null, options: [
    { label: "A", detail: "Review the change. Wait for the next local run.", authorization: "Review only",
      reply: "review  again", replyChannel: "Reviewer" },
    { label: "B", detail: "Park the work.", reply: "park", replyChannel: "Owner" },
  ] });
});

test("conjoined actor-first deliveries allow bare pull request numbers", () => {
  const root = "https://github.com/example/work/pull/";
  const assertion = "PR #42 was merged";
  const delivery = "the owner delivered #43 to the workstream";
  for (const clauses of [[assertion, delivery], [delivery, assertion]]) {
    const doc = markdown.replace("PR #20 merged.", clauses.join(" and ") + ".");
    const { deliveries } = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(deliveries.map(({ title }: { title: string }) => title)).toEqual(["PR #24 merged", "PR #42 merged", "PR #43 delivered"]);
    expect(deliveries.slice(1).map(({ source }: { source: string }) => source)).toEqual([root + "42", root + "43"]);
  }
});

test("a draft label defers to the state actually asserted about the PR", () => {
  const doc = markdown.replace("working | wait", "Draft PR #61. Draft PR #62 was closed. Draft PR #63 is planned for tomorrow. | wait");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 61, state: "draft" }, { kind: "pull-request", number: 62, state: "closed" },
    { kind: "pull-request", number: 63, state: "unknown" },
  ]));
});

test("a dated delivery retraction preserves an independent merge and removes the invalid delivery", () => {
  const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n- 2026-11-26: PR #42 was merged.\n- 2026-11-27: PR #42 was delivered. PR #43 was delivered.\n" +
    "- 2026-11-28: Correction: PR #42 was never delivered. Correction: PR #43 was never delivered.\n\n## Owner decisions");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries).toMatchObject([{ id: "pr-42", title: "PR #42 merged" }]);
  expect(report.references).toContainEqual({ kind: "pull-request", number: 42, state: "merged" });
});

test("comma-separated completions retain history, exact evidence, and merged states", () => {
  const base = "https://github.com/example/work/pull/";
  const doc = markdown.replace("PR #20 merged.", `[PR #42](${base}42#merge) was merged, PR #43 was delivered, and PR #44 was merged. ` +
    "PR #45 was merged, and the owner delivered #46 to the workstream.");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries.map(({ id }: { id: string }) => id)).toEqual(["pr-24", "pr-42", "pr-43", "pr-44", "pr-45", "pr-46"]);
  expect(report.deliveries[1].source).toBe(base + "42#merge");
  expect(report.references).toEqual(expect.arrayContaining([42, 44, 45].map((number) => ({ kind: "pull-request", number, state: "merged" }))));
});

test("grouped delivery denials retract their own events while timing corrections retain them", () => {
  for (const denial of ["Correction: PR #42 was never delivered and PR #43 was never delivered.",
    "Correction: PR #42 and PR #43 were never delivered."]) {
    const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
      "## Reports\n- 2026-11-26: PR #42 was merged.\n- 2026-11-27: PR #42 was delivered. PR #43 was delivered. PR #44 was delivered.\n" +
      `- 2026-11-28: ${denial} Correction: PR #44 was not delivered until after the checks passed.\n\n## Owner decisions`);
    const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(report.deliveries).toMatchObject([{ id: "pr-44", title: "PR #44 delivered" }, { id: "pr-42", title: "PR #42 merged" }]);
    expect(report.references).toContainEqual({ kind: "pull-request", number: 42, state: "merged" });
  }
});

test("closed state predicates override draft labels with current or past wording", () => {
  const doc = markdown.replace("working | wait", "Draft PR #61 is now closed. PR #62 is now closed. " +
    "Draft PR #63 has been closed. PR #64 has been closed. | wait");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.references).toEqual(expect.arrayContaining([61, 62, 63, 64].map((number) => ({ kind: "pull-request", number, state: "closed" }))));
});

test("choice markers inside code spans leave the real authorization and reply intact", () => {
  const sample = "\x60defaults. B: enabled\x60";
  const doc = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.", `  A: Check ${sample}.`,
    `    Authorization: Document the sample ${sample} in the guide.`,
    '    Reply in "Worker": "keep  now".', '  B: Park the work. Reply in "Owner": "park".',
  ].join("\n"));
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.questions[2]).toMatchObject({ channel: null, options: [
    { label: "A", detail: "Check defaults. B: enabled.", authorization: "Document the sample defaults. B: enabled in the guide",
      reply: "keep  now", replyChannel: "Worker" },
    { label: "B", detail: "Park the work.", reply: "park", replyChannel: "Owner" },
  ] });
});

test("a grouped merge denial retracts each merge and preserves an independent delivery", () => {
  const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n- 2026-11-26: The owner merged PR #41 and PR #42.\n- 2026-11-27: PR #41 was delivered.\n" +
    "- 2026-11-28: Correction: PR #41 and PR #42 were never merged.\n\n## Owner decisions")
    .replace("working | wait", "PR #41 is open. PR #42 is open. | wait");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries).toMatchObject([{ id: "pr-41", title: "PR #41 delivered" }]);
  expect(report.references).toEqual(expect.arrayContaining([41, 42].map((number) => ({ kind: "pull-request", number, state: "open" }))));
});

test("literal code examples do not declare authorization or another reply channel", () => {
  const doc = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    '**Which next step?** The example is \x60Reply in "Examples":\x60.',
    '  Example: \x60Example. Target: PR #98. Revision: deadbeef.\x60.', '  Target: PR #99.', '  Revision: a1b2c3d4.',
    '  A: Document the sample \x60Run checks. Authorization: Example only\x60 without running it. Reply in "Worker": "keep  now".',
    '  B: Park the work. Reply in "Worker": "park  it".',
  ].join("\n"));
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.questions[2]).toMatchObject({ target: "PR #99", targetRevision: "a1b2c3d4" });
  const legacyBody = doc.replace(/^- \*\*Cookie wait [^\n]+\n/m, "");
  const legacy = readMarkdownLedger({ title: "Mac status", body: legacyBody, updatedAt: observedAt }, "mac", ledgerUrl);
  for (const question of [report.questions[2], legacy.asks?.find(({ title }) => title === "Which next step?")]) {
    expect(question).toMatchObject({ channel: "Worker", options: [
      { label: "A", detail: "Document the sample Run checks. Authorization: Example only without running it.", reply: "keep  now" },
      { label: "B", detail: "Park the work.", reply: "park  it" },
    ] });
    expect(question?.options?.[0].authorization).toBeUndefined();
  }
});

test("a None placeholder never enters Needs you", () => {
  const body = markdown.replace(/## Open decisions[\s\S]*?(?=## Reports)/,
    "## Open decisions\n\n- None.\n\n");
  const withQuestion = body.replace("- None.", "- None.\n- **Retain this question?** Choose the next action.");
  const args = ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  expect(prepared(body, args).questions).toEqual([]);
  expect(prepared(withQuestion, args).questions).toMatchObject([{ title: "Retain this question?" }]);
});

test("successive grouped and rehearsal-only merge corrections retain all of their subjects", () => {
  for (const corrections of ["Correction: PR #41 was never merged and PR #42 and PR #43 were never merged.",
    "Correction: PR #41 and PR #42 and PR #43 were only merged in the rehearsal."]) {
    const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
      "## Reports\n- 2026-11-26: The owner merged PR #41, PR #42, and PR #43.\n- 2026-11-27: PR #41 was delivered.\n" +
      `- 2026-11-28: ${corrections}\n\n## Owner decisions`)
      .replace("working | wait", "PR #41 is open. PR #42 is open. PR #43 is open. | wait");
    const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(report.deliveries).toMatchObject([{ id: "pr-41", title: "PR #41 delivered" }]);
    expect(report.references).toEqual(expect.arrayContaining([41, 42, 43].map((number) => ({ kind: "pull-request", number, state: "open" }))));
  }
});

test("a real authorization marker after a code example retains its exact field", () => {
  const doc = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    '  A: Document \x60Example. Authorization: Example only\x60. Authorization: Update docs. Reply in "Worker": "keep  now".',
    '  B: Park the work. Reply in "Owner": "park".',
  ].join("\n"));
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.questions[2]).toMatchObject({ channel: null, options: [
    { label: "A", detail: "Document Example. Authorization: Example only.", authorization: "Update docs",
      reply: "keep  now", replyChannel: "Worker" },
    { label: "B", detail: "Park the work.", reply: "park", replyChannel: "Owner" },
  ] });
});

test("a multiline code example leaves actual replies in their common channel", () => {
  const doc = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Example \x60use this markup:",
    '  Reply in "Examples": "demo".', "  End example\x60. Choose the next action.",
    '  A: Keep going. Reply in "Worker": "keep  now".', '  B: Park the work. Reply in "Worker": "park  it".',
  ].join("\n"));
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  const legacyBody = doc.replace(/^- \*\*Cookie wait [^\n]+\n/m, "");
  const legacy = readMarkdownLedger({ title: "Mac status", body: legacyBody, updatedAt: observedAt }, "mac", ledgerUrl);
  for (const question of [report.questions[2], legacy.asks?.find(({ title }) => title === "Which next step?")]) {
    expect(question).toMatchObject({ channel: "Worker", options: [{ label: "A", reply: "keep  now" }, { label: "B", reply: "park  it" }] });
  }
});

test("passive grouped completions preserve each explicit PR source", () => {
  const root = "https://github.com/example/work/pull/";
  const doc = markdown.replace("PR #20 merged.", `[PR #41](${root}41#a) and [PR #42](${root}42#b) were merged. ` +
    "PR #43 and PR #44 were delivered to the workstream.");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries.slice(1)).toMatchObject([
    { id: "pr-41", title: "PR #41 merged", recordedAt: "2026-11-28T00:00:00.000Z", source: root + "41#a" },
    { id: "pr-42", title: "PR #42 merged", recordedAt: "2026-11-28T00:00:00.000Z", source: root + "42#b" },
    { id: "pr-43", title: "PR #43 delivered" }, { id: "pr-44", title: "PR #44 delivered" },
  ]);
});

test("independent open and shorthand clauses both retract the prior merge", () => {
  for (const second of ["PR #42 is still open", "#42 was never merged"]) {
    const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
      "## Reports\n- 2026-11-26: The owner merged PR #41 and PR #42.\n- 2026-11-27: PR #42 was delivered.\n" +
      `- 2026-11-28: Correction: PR #41 was never merged and ${second}.\n\n## Owner decisions`)
      .replace("working | wait", "PR #41 is still open. PR #42 is still open. PR #43 is still open? | wait");
    const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
    expect(report.deliveries).toMatchObject([{ id: "pr-42", title: "PR #42 delivered" }]);
    expect(report.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 41, state: "open" }, { kind: "pull-request", number: 42, state: "open" },
      { kind: "pull-request", number: 43, state: "unknown" },
    ]));
  }
});

test("quoted samples cannot supply a choice authorization", () => {
  const doc = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.", '  A: Document the sample “A. Authorization: Example only”.',
    "    Authorization: Update docs.", '    Reply in "Worker": "keep  now".',
  ].join("\n"));
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.questions[2]).toMatchObject({ channel: "Worker", options: [
    { label: "A", detail: 'Document the sample “A. Authorization: Example only”.', authorization: "Update docs", reply: "keep  now" },
  ] });
});

test("plural and semicolon-delimited open corrections retract only the intended merges", () => {
  const cases = [
    ["Correction: PR #41 and PR #42 are still open.", ["PR #41 delivered"]],
    ["Correction: PR #41 and PR #42 are both still open because the merge was only simulated.", ["PR #41 delivered"]],
    ["Correction: PR #41 is still open; PR #42 is still open because its checks are pending.", ["PR #41 delivered"]],
    ["Correction: PR #41 is still open and PR #42 is still open.", ["PR #41 delivered"]],
    ["Correction: PR #41 and PR #42 are both still open?", ["PR #41 delivered", "PR #42 merged"]],
    ["Correction: PR #41 and PR #42 are both still open if publication is cancelled.", ["PR #41 delivered", "PR #42 merged"]],
  ] as const;
  for (const [correction, titles] of cases) {
    const doc = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
      "## Reports\n- 2026-11-26: The owner merged PR #41 and PR #42.\n- 2026-11-27: PR #41 was delivered.\n" +
      `- 2026-11-28: ${correction}\n\n## Owner decisions`)
      .replace("working | wait", "PR #41 is open. PR #42 is open. | wait");
    const args = ["--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
    const report = prepared(doc, ["--markdown", ...args]);
    expect(report.deliveries.map(({ title }: { title: string }) => title), correction).toEqual([...titles]);
    const checkedState = { kind: "pull-request", number: 42, state: "closed" };
    const observed = prepared({ repository: "https://github.com/example/work", markdown: doc, references: [checkedState] },
      ["--markdown-observations", ...args]);
    expect(observed.deliveries).toEqual(report.deliveries);
    expect(observed.references).toContainEqual(checkedState);
  }
});

test("word apostrophes do not terminate a quoted choice example", () => {
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  for (const example of ["'Use the owner's input. Authorization: Illustrate only'",
    "‘Use the owner’s input. Authorization: Illustrate only’",
    "‘Use Café d’Été. Authorization: Illustrate only’",
    "'Use le cafe\u0301 d'E\u0301te\u0301. Authorization: Illustrate only'"]) {
    const doc = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
      "**Which next step?** Choose the next action.", `  A: Document the sample ${example}.`,
      "    Authorization: Update docs.", '    Reply in "Worker": "keep  now".',
    ].join("\n"));
    const report = prepared(doc, ["--markdown", ...args]);
    const observed = prepared({ repository: "https://github.com/example/work", markdown: doc, references: [] },
      ["--markdown-observations", ...args]);
    expect(observed.questions).toEqual(report.questions);
    expect(report.questions[2]).toMatchObject({ channel: "Worker", options: [
      { label: "A", detail: `Document the sample ${example}.`, authorization: "Update docs", reply: "keep  now" },
    ] });
  }
});

test("State predicates apply to all subjects while questions and conditionals stay unknown", () => {
  const doc = markdown.replace("working | wait", "PR #77 and PR #78 are both open. PR #79 and PR #80 are both closed if approved. " +
    "PR #81 and PR #82 are both open? PR #83, PR #84 and PR #85 are all still open. | wait");
  const report = prepared(doc, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.references).toEqual(expect.arrayContaining([77, 78, 79, 80, 81, 82, 83, 84, 85].map((number) =>
    ({ kind: "pull-request", number, state: number < 79 || number > 82 ? "open" : "unknown" }))));
});

test("prerequisite clauses leave conditional State unknown until checked in both Markdown inputs", () => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const body = markdown.replace("working | wait", "PR #42 is open provided the upload succeeded. " +
    "Draft PR #43 once review completes. PR #44 is open. Draft PR #45. " +
    "PR #46 is open and PR #47 is closed once the checks finish. " +
    "PR #48 is open only after the upload succeeds. Only after the upload succeeds, PR #49 is open. " +
    "PR #50 is open if the upload succeeds. PR #51 is open unless the upload fails. " +
    "PR #52 is open when the upload succeeds. | wait");
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  expect(observed.references).toEqual(report.references);
  expect(report.references).toEqual(expect.arrayContaining([
    ...[42, 43, 46, 47, 48, 49, 50, 51, 52].map((number) => ({ kind: "pull-request", number, state: "unknown" })),
    { kind: "pull-request", number: 44, state: "open" },
    { kind: "pull-request", number: 45, state: "draft" },
  ]));
  const checked = [{ kind: "pull-request", number: 48, state: "closed" },
    { kind: "pull-request", number: 43, state: "open" }];
  const withChecked = prepared({ repository, markdown: body, references: checked }, ["--markdown-observations", ...args]);
  expect(withChecked.references).toEqual(expect.arrayContaining(checked));
  expect(withChecked.references.find(({ number }: { number: number }) => number === 44)).toEqual(
    { kind: "pull-request", number: 44, state: "open" });
});

test.each([
  ["unconditional", "PR #42 is open.", "open"],
  ["question", "PR #42 is open?", "unknown"],
  ["separate local note", "PR #42 is open. The local rehearsal starts tomorrow.", "open"],
  ["completed CI check", "PR #42 is open after CI passed.", "open"],
  ["past-perfect completed check", "PR #42 is open after CI had passed.", "open"],
  ["past-perfect completed checks", "After CI had passed and smoke tests had succeeded, PR #42 is open.", "open"],
  ["past-perfect checklist with a pending check", "PR #42 is open after CI had passed and smoke tests had yet to pass.", "unknown"],
  ["past-perfect negative check", "PR #42 is open after CI had not passed.", "unknown"],
  ["completed GitHub checks", "PR #42 is open after GitHub checks passed.", "open"],
  ["completed check list", "PR #42 is open after CI, smoke tests, and type checks passed.", "open"],
  ["separate completed results", "PR #42 is open after CI passed and smoke tests succeeded.", "open"],
  ["leading coordinated results", "After CI passed, smoke tests succeeded, and type checks passed, PR #42 is open.", "open"],
  ["leading mixed check list", "After CI passed, smoke tests are pending, PR #42 is open.", "unknown"],
  ["trailing mixed check list", "PR #42 is open after CI passed and smoke tests are pending.", "unknown"],
  ["leading completed checks", "After GitHub Actions and smoke tests passed, PR #42 is open.", "open"],
  ["trailing after prerequisite", "PR #42 is open after the upload succeeds.", "unknown"],
  ["pending check list", "PR #42 is open after CI, smoke tests, and type checks pass.", "unknown"],
  ["conditional despite completed checks", "PR #42 is open only after CI passed.", "unknown"],
  ["completed checks in a question", "PR #42 is open after CI passed?", "unknown"],
  ["leading before prerequisite", "Before the upload completes, PR #42 is open.", "unknown"],
  ["trailing before prerequisite", "PR #42 is open before the upload completes.", "unknown"],
  ["draft after prerequisite", "Draft PR #42 after the upload succeeds.", "unknown"],
  ["local rehearsal", "PR #42 is open only in a local rehearsal.", "unknown"],
  ["local-only state", "PR #42 is open locally.", "unknown"],
  ["parenthesized local rehearsal", "PR #42 is open (local rehearsal).", "unknown"],
  ["trailing assumption", "PR #42 is open assuming the upload succeeds.", "unknown"],
  ["leading assumption", "Assuming the upload succeeds, PR #42 is open.", "unknown"],
  ["confirmation pending", "PR #42 is open pending confirmation.", "unknown"],
  ["owner confirmation pending", "PR #42 is open pending owner confirmation.", "unknown"],
  ["named confirmation awaited", "PR #42 is open awaiting the maintainer’s verification.", "unknown"],
  ["shared named confirmation", "PR #42 is open and PR #43 is closed pending reviewer approval.", "unknown"],
  ["separate named confirmation", "PR #42 is open, but PR #43 is closed pending owner confirmation.", "open"],
  ["verification awaited", "PR #42 is open awaiting verification.", "unknown"],
  ["parenthesized confirmation", "PR #42 is open (pending confirmation).", "unknown"],
  ["subject to confirmation", "PR #42 is open subject to confirmation.", "unknown"],
  ["subject to verification", "PR #42 is open after CI passed, subject to verification.", "unknown"],
  ["parenthesized unchecked report", "PR #42 is open (reported, not checked).", "unknown"],
  ["uncertain annotation with a note", "PR #42 is open (unverified, see notes).", "unknown"],
  ["uncertain as-of qualifier", "PR #42 is open (unverified as of this morning).", "unknown"],
  ["uncertain clock qualifier", "PR #42 is open (PR #42: unverified at 09:00).", "unknown"],
  ["uncertain clock qualifier with seconds", "PR #42 is open (unverified as of 21:05:30 UTC).", "unknown"],
  ["uncertain check qualifier", "PR #42 is open (unchecked at the last check).", "unknown"],
  ["uncertain evidence qualifier", "PR #42 is open (unconfirmed from the owner’s note).", "unknown"],
  ["uncertain qualifier with a reason", "PR #42 is open (unverified because the check failed).", "unknown"],
  ["uncertain qualifier due to a failed check", "PR #42 is open (PR #42: unverified due to the failed check).", "unknown"],
  ["uncertain qualifier until a check finishes", "PR #42 is open (unverified until the check finishes).", "unknown"],
  ["negated uncertainty despite a pending check", "PR #42 is open (not unverified until the check finishes).", "open"],
  ["as long as prerequisite", "PR #42 is open as long as approval is pending.", "unknown"],
  ["leading so long as prerequisite", "So long as approval remains pending, PR #42 is open.", "unknown"],
  ["as long as in unrelated text", 'PR #42 is open (the note quotes "as long as approval is pending").', "open"],
  ["negated uncertainty with a reason", "PR #42 is open (not unverified because the check passed).", "open"],
  ["timed uncertainty scoped to the same PR", "PR #42 is open (PR #42: unverified as of yesterday).", "unknown"],
  ["nested uncertainty scoped to a different PR", "PR #42 is open (PR #43 is closed (unverified)).", "open"],
  ["unrelated uncertainty beside the subject", "PR #42 (PR #43: unverified) is open.", "open"],
  ["own uncertainty beside the subject", "PR #42 (PR #42: unverified) is open.", "unknown"],
  ["shared note names the subject first", "PR #42 is open (PR #42 and PR #43: unverified).", "unknown"],
  ["shared note names the subject second", "PR #42 is open (PR #43 and PR #42: unverified).", "unknown"],
  ["uncertainty scoped to a different linked PR", "PR #42 is open ([PR #43](https://github.com/example/work/pull/43): unverified).", "open"],
  ["uncertainty scoped to a foreign same-number PR", "PR #42 is open ([PR #42](https://github.com/example/other/pull/42): unverified).", "open"],
  ["negated timed uncertainty", "PR #42 is open (not unverified as of yesterday).", "open"],
  ["quoted timed uncertainty", 'PR #42 is open (the note said "unverified as of this morning").', "open"],
  ["uncertainty after a note", "PR #42 is open (see notes; unconfirmed).", "unknown"],
  ["sentence within a note", "PR #42 is open (see notes. Unconfirmed).", "unknown"],
  ["state wording within a note", "PR #42 is open (unverified, PR #43 is closed).", "unknown"],
  ["negated annotation", "PR #42 is open (not an unverified claim, see notes).", "open"],
  ["unrelated annotation", "PR #42 is open (see the unverified report for PR #43).", "open"],
  ["quoted annotation", 'PR #42 is open (the notes said "unverified").', "open"],
  ["bare unverified report", "PR #42 is open, reported but not yet verified.", "unknown"],
  ["shared unchecked report", "PR #42 is open and PR #43 is closed (reported, not checked).", "unknown"],
  ["separate unchecked report", "PR #42 is open, but PR #43 is closed (reported, not checked).", "open"],
  ["shared assumption", "PR #42 is open and PR #43 is closed assuming the upload succeeds.", "unknown"],
  ["shared confirmation", "PR #42 is open and PR #43 is closed pending confirmation.", "unknown"],
  ["separate provisional statement", "PR #42 is open, but PR #43 is closed pending verification.", "open"],
])("Markdown State qualification: %s", (_name, state, expected) => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const body = markdown.replace("working | wait", `${state} | wait`);
  const reference = { kind: "pull-request", number: 42, state: expected };
  const report = prepared(body, ["--markdown", ...args]);
  const source = { repository, markdown: body, references: [] };
  const observed = prepared(source, ["--markdown-observations", ...args]);
  expect(report.references).toContainEqual(reference);
  expect(observed.references).toEqual(report.references);
  if (state.includes("PR #43")) {
    expect(report.references).toContainEqual({ ...reference, number: 43, state: "unknown" });
  }
  const checked = { ...reference, state: "closed" };
  expect(prepared({ ...source, references: [checked] }, ["--markdown-observations", ...args]).references)
    .toContainEqual(checked);
});

const verificationStatePr = "[PR #44](https://github.com/example/work/pull/44#state_(44):exact)";
const verificationOtherRepo = "[PR #44](https://github.com/example/other/pull/44#foreign)";

test.each([
  ["same PR", "PR #44 is open, and independent verification of PR #44 is pending.", "unknown", undefined],
  ["different PR", "PR #44 is open, and independent verification of PR #45 is pending.", "open", "unknown"],
  ["same linked PR", `${verificationStatePr} is open, and independent verification of ${verificationStatePr} is pending.`, "unknown", undefined],
  ["foreign same-number PR", `PR #44 is open, and independent verification of ${verificationOtherRepo} is pending.`, "open", undefined],
  ["mixed foreign and same local PR", `PR #44 is open, and independent verification of ${verificationOtherRepo} and PR #44 is pending.`, "unknown", undefined],
  ["same number in a different kind", `${verificationStatePr} is open, and independent verification of issue #44 is pending.`, "open", undefined],
  ["shared check names both PRs", "PR #44 and PR #45 are open, and independent verification of both PR #44 and PR #45 is pending.", "unknown", "unknown"],
  ["check names one member of a shared assertion", "PR #44 and PR #45 are open, and independent verification of PR #44 is pending.", "unknown", "open"],
  ["quoted verification", 'PR #44 is open, and the note quotes "independent verification of PR #44 is pending".', "open", undefined],
  ["preceding state is conditional", "PR #44 is open if approved, and independent verification of PR #45 is pending.", "unknown", "unknown"],
  ["a question still cannot establish fallback State", "PR #44 is open, and independent verification of PR #45 is pending?", "unknown", "unknown"],
])("Markdown fallback State scopes trailing pending verification for %s", (_name, assertion, state, siblingState) => {
  const activity = `PR #46 is closed. ${assertion}`;
  const body = markdown.replace("working | wait", `${activity} | wait`);
  const checkedReference = { kind: "pull-request", number: 44, state: "closed" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed]) {
    expect(result.references).toContainEqual({ ...checkedReference, state });
    expect(result.references).toContainEqual({ kind: "pull-request", number: 46, state: "closed" });
    if (siblingState) expect(result.references).toContainEqual({ kind: "pull-request", number: 45, state: siblingState });
    expect(result.sessions[0].activity).toBe(activity);
  }
  expect(checked.references).toContainEqual(checkedReference);
});

test.each([
  ["checks name two other targets", ", and independent verification of PR #45 is pending, and independent verification of PR #46 is pending", [44]],
  ["a later check names the first subject", ", and independent verification of PR #45 is pending, and independent verification of PR #44 is pending", [46]],
  ["local, foreign and issue references keep separate identities",
    `, and independent verification of ${verificationOtherRepo} is pending, and independent verification of issue #44 is pending, and independent verification of PR #45 is pending`, [44, 46]],
  ["named checks follow mixed conjunctions", ", but independent verification of PR #45 is pending, and independent verification of PR #44 is pending", [46]],
  ["a lone unresolved check link keeps the existing contrast boundary",
    ", but independent verification of [the setup](https://example.invalid/no-forge-target) is pending", [44, 45, 46]],
  ["an unresolved leading contrast does not hide a later check on a sibling",
    ", but independent verification of [the setup](https://example.invalid/no-forge-target) is pending, and independent verification of PR #45 is pending", [44, 46]],
  ["an unresolved leading contrast does not hide a later check on the first subject",
    ", but independent verification of [the setup](https://example.invalid/no-forge-target) is pending, and independent verification of PR #44 is pending", [45, 46]],
  ["pending contrast followed by a completed check",
    ", but independent verification of PR #44 is pending, and independent verification of PR #45 is complete", [45, 46]],
  ["completed contrast followed by a pending check",
    ", while independent verification of PR #45 is now complete, and independent verification of PR #44 is pending", [45, 46]],
  ["completed and pending checks can name the same item",
    ", and independent verification of PR #44 is complete, and owner confirmation for PR #44 is still pending", [45, 46]],
  ["an unresolved coordinated check after a pending contrast",
    ", but independent verification of PR #44 is pending, and independent verification of [PR #44](https://example.invalid/no-forge-target) is pending", [45, 46]],
  ["an unresolved contrast after a pending check",
    ", and independent verification of PR #44 is pending, but independent verification of [the setup](https://example.invalid/no-forge-target) is pending", [45, 46]],
  ["an unresolved coordinated check before a pending check",
    ", and independent verification of [the setup](https://example.invalid/no-forge-target) is pending, and independent verification of PR #44 is pending", [45, 46]],
  ["completed checks alone do not introduce uncertainty",
    ", but independent verification of PR #44 is complete, and owner confirmation for PR #45 has been completed", [44, 45, 46]],
  ["a trailing generic contrast retains the preceding named checks",
    ", but independent verification of PR #44 is pending, and independent verification of PR #45 is complete, but the setup notes are available", [45, 46]],
  ["a trailing generic while-clause retains the preceding named checks",
    ", but independent verification of PR #44 is pending, and independent verification of PR #45 is complete, while the setup notes are available", [45, 46]],
  ["a pending contrast followed by ordinary comma-and prose",
    ", but independent verification of PR #44 is pending, and the owner updated the release notes", [45, 46]],
  ["a pending contrast followed by ordinary comma-while prose",
    ", but independent verification of PR #44 is pending, while the owner updated the release notes", [45, 46]],
  ["a foreign check and trailing prose leave local claims intact",
    `, but independent verification of ${verificationOtherRepo} is pending, and the owner updated the release notes`, [44, 45, 46]],
  ["a completed check and trailing prose leave confirmed claims intact",
    ", but independent verification of PR #44 is complete, and the owner updated the release notes", [44, 45, 46]],
  ["a pending contrast followed by a shared condition remains provisional",
    ", but independent verification of PR #44 is pending, and only if the release is approved", []],
  ["an ordinary note between completed and pending verification leaves the pending check in scope",
    ", but independent verification of PR #45 is complete, and the owner updated the release notes, and independent verification of PR #44 is pending", [45, 46]],
  ["an ordinary leading note leaves the later pending check in scope",
    ", but the owner updated the release notes, and independent verification of PR #44 is pending", [45, 46]],
  ["an ordinary unpunctuated note after a pending check leaves that check in scope",
    ", but independent verification of PR #44 is pending and the owner updated the release notes", [45, 46]],
  ["ordinary notes surrounding a pending check do not broaden its target",
    ", while the owner updated the release notes and independent verification of PR #44 is pending and the owner published the handoff notes", [45, 46]],
  ["a later shared condition remains visible after an independent ordinary note",
    ", but independent verification of PR #44 is pending and the owner updated the release notes, and only if the release is approved", []],
  ["an ordinary note leaves local, foreign and issue check targets distinct",
    `, but the owner updated the release notes, and independent verification of ${verificationOtherRepo} is pending, and independent verification of issue #44 is pending, and independent verification of PR #45 is pending`, [44, 46]],
])("Markdown verification scope aggregates multiple pending tails for %s", (_name, tail, confirmed) => {
  assertVerificationTailScope(tail, confirmed);
});

test("Markdown verification scope aggregates multiple pending tails for a comma-and within the grouped assertion", () => {
  assertVerificationTailScope(", and independent verification of PR #45 is pending", [44, 46], ", and ");
});

test("Markdown verification scope keeps independent facts and undated corrections beside ordinary notes", () => {
  const subject = groupedVerificationLink(44, "prior");
  const sibling = groupedVerificationLink(46, "separate");
  const noteThenPending = ", but the owner updated the release notes, and independent verification of PR #44 is pending";
  const activity = `${subject} is open${noteThenPending}, and ${sibling} is closed.`;
  const withReports = (...rows: string[]) => markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    ["## Reports", ...rows, "", "## Owner decisions"].join("\n"));
  const state = prepareLinkedAssertion(markdown.replace("working | wait", `${activity} | wait`));
  const delivery = prepareLinkedAssertion(withReports(
    `- 2026-11-25: The owner merged ${subject}${noteThenPending}, and the owner merged ${sibling}.`,
  ));
  const correction = prepareLinkedAssertion(withReports(
    `- 2026-11-25: The owner merged ${subject} and ${sibling}.`,
    `- 2026-11-28: Correction: ${subject} and ${sibling} were never merged${noteThenPending}.`,
  ));
  for (const result of [state.plain, state.observed]) {
    expect(result.references).toContainEqual({ kind: "pull-request", number: 44, state: "unknown" });
    expect(result.references).toContainEqual({ kind: "pull-request", number: 46, state: "closed" });
    expect(result.sessions[0].activity).toBe(activity);
  }
  for (const result of [delivery.plain, delivery.observed]) {
    expect(result.deliveries.map(({ id, source }: { id: string; source?: string }) => [id, source]))
      .toEqual([["pr-46", groupedVerificationSource(46, "separate")]]);
  }
  for (const result of [correction.plain, correction.observed]) {
    expect(result.deliveries.map(({ id, source }: { id: string; source?: string }) => [id, source]))
      .toEqual([["pr-44", groupedVerificationSource(44, "prior")]]);
  }
});

const filedReportNotes = ", but the owner filed the release notes";
const filedPendingCheck = filedReportNotes + ", and independent verification of PR #44 is pending";
const pendingSource = "[Source](https://github.com/example/work/pull/44#verification)";
const reportOptions = { ...context, ledgerUrl, observedAt };

function preparedInBothMarkdownModes(body: string, options = reportOptions) {
  return [
    prepareMarkdownReport(body, options),
    prepareObservedMarkdownReport({ repository: descriptiveCompletionRepo, markdown: body, references: [] }, options),
  ];
}

function markdownWithPendingReports(...rows: string[]) {
  return markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    ["## Reports", ...rows, "", "## Owner decisions"].join("\n"));
}

test.each([
  ["a pending check beyond filed notes", filedPendingCheck + ".", false],
  ["an ordinary continuation follows the pending check", filedPendingCheck + " and the maintainer logged the follow-up.", false],
  ["inline Source evidence follows the pending check", filedPendingCheck + ` ${pendingSource}.`, false],
  ["parenthetical evidence follows the pending check", filedPendingCheck + ` (Source: ${pendingSource}).`, false],
  ["a question about a different PR follows the pending check", filedPendingCheck + ", but was PR #45 merged?", false],
  ["a condition still qualifies the pending check", filedPendingCheck + " if the release is approved.", true],
  ["a pending check names a different PR", filedReportNotes + ", and independent verification of PR #45 is pending.", true],
  ["a pending check names the same foreign PR number",
    filedReportNotes + `, and independent verification of ${verificationOtherRepo} is pending.`, true],
  ["a pending check names the same issue number", filedReportNotes + ", and independent verification of issue #44 is pending.", true],
  ["a pending check is in the next sentence", filedReportNotes + ". Independent verification of PR #44 is pending.", true],
  ["a pending check is across a semicolon", filedReportNotes + "; independent verification of PR #44 is pending.", true],
  ["a pending check is quoted", filedReportNotes + " “, and independent verification of PR #44 is pending”.", true],
  ["a pending check is in code", filedReportNotes + " ` , and independent verification of PR #44 is pending `.", true],
  ["a pending check is a query", filedReportNotes + ", and independent verification of PR #44 is pending?", true],
  ["an inverted question follows a confirmed claim", ", and is independent verification of PR #44 pending?", true],
  ["timing qualifies a separate role-led follow-up", filedPendingCheck +
    " and the maintainer logged the follow-up after the review.", false],
  ["a condition qualifies a separate role-led follow-up", filedPendingCheck +
    " and the maintainer logged the follow-up if additional evidence was needed.", false],
  ["timing qualifies the pending check itself", filedPendingCheck + " after the review.", true],
  ["a trailing when question about another PR", filedPendingCheck + ", but when was PR #45 merged?", false],
  ["a declarative question follows a confirmed claim", ", but independent verification of PR #45 is pending?", true],
  ["a separate follow-up has a different subject and timing", filedPendingCheck +
    " and QA logged the follow-up after the review.", false],
  ["an unpunctuated contrast follows the pending check", filedPendingCheck + " but the notes went out on time.", false],
  ["a trailing why question about another PR", filedPendingCheck + ", but why was PR #45 merged?", false],
  ["an issue State question follows a confirmed claim", ", and is issue #45 closed?", true],
  ["a linked issue State question follows a confirmed claim",
    ", and is [issue #45](https://github.com/example/work/issues/45#status) closed?", true],
  ["a draft PR question follows a confirmed claim", ", and is PR #45 draft?", true],
  ["an issue question includes a time modifier", ", and is issue #45 now closed?", true],
  ["a linked issue question includes a time modifier",
    ", and is [issue #45](https://github.com/example/work/issues/45#status) now closed?", true],
  ["independent CI question follows a named pending check", filedPendingCheck + ", and has PR #45 passed CI?", false],
  ["an elliptical question asks about a separate issue", ", and what about issue #45?", true],
  ["an elliptical question includes a trailing time modifier", ", and what about issue #45 now?", true],
  ["a subject question asks who acts on a separate issue", ", and who owns issue #45?", true],
])("Markdown Reports scope named pending checks within hard statement boundaries for %s", (_name, tail, factual) => {
  const subject = groupedVerificationLink(44, "z");
  const sibling = groupedVerificationLink(46, "separate");
  const delivery = preparedInBothMarkdownModes(markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${sibling}.`,
    `- 2026-11-25: The owner merged ${subject}${tail}`,
  ));
  const correction = preparedInBothMarkdownModes(markdownWithPendingReports(
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44, "a")}.`,
    `- 2026-11-25: The owner merged ${subject}.`,
    `- 2026-11-28: Correction to 2026-11-25: ${subject} was never merged${tail}`,
  ));
  for (const result of delivery) {
    const expected = factual ? [["pr-44", groupedVerificationSource(44, "z"), "2026-11-25"]] : [];
    expected.push(["pr-46", groupedVerificationSource(46, "separate"), "2026-11-24"]);
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)])).toEqual(expected);
  }
  for (const result of correction) {
    const prior = result.deliveries.find(({ id }) => id === "pr-44");
    expect([prior?.source, prior?.recordedAt.slice(0, 10)]).toEqual([
      groupedVerificationSource(44, factual ? "a" : "z"), "2026-11-25",
    ]);
  }
});

test.each(["--markdown", "--markdown-observations"])("hub prepare %s preserves the prior delivery for a pending check", (mode) => {
  const subject = groupedVerificationLink(44, "requested");
  const sibling = groupedVerificationLink(46, "prior");
  const markdown = markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${sibling}.`,
    `- 2026-11-25: The owner merged ${subject}${filedPendingCheck} and the maintainer logged the follow-up.`,
  );
  const input = mode === "--markdown" ? markdown : { repository: descriptiveCompletionRepo, markdown, references: [] };
  const report = prepared(input, [mode, "--workspace", context.workspaceId, "--workstream", context.workstreamId,
    "--source", context.source, "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.deliveries.map(({ id, source }: { id: string; source?: string }) => [id, source]))
    .toEqual([["pr-46", groupedVerificationSource(46, "prior")]]);
});

test("Markdown State keeps an affirmative State before an inverted verification question", () => {
  const subject = groupedVerificationLink(53, "state");
  const activity = `${subject} is open, but is independent verification of PR #53 pending?`;
  for (const result of preparedInBothMarkdownModes(markdown.replace("working | wait", `${activity} | wait`))) {
    expect(result.references).toContainEqual({ kind: "pull-request", number: 53, state: "open" });
    expect(result.sessions[0].activity).toBe(activity);
  }
});

test.each([
  "is issue #45 now closed?",
  "what about issue #45?",
  "how about [issue #45](https://github.com/example/work/issues/45#status)?",
  "what about issue #45 now?",
  "what about [issue #45](https://github.com/example/work/issues/45#status) now?",
  "who owns issue #45?",
])("Markdown Reports preserve a passive dated merge before %s", (question) => {
  const subject = groupedVerificationLink(44, "passive");
  const body = markdownWithPendingReports(
    `- 2026-11-25: ${subject} was merged, and ${question}`,
  ).replace("working | wait", "working | inspect issue #45");
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)]))
      .toEqual([["pr-44", groupedVerificationSource(44, "passive"), "2026-11-25"]]);
    expect(result.references).toContainEqual({ kind: "issue", number: 45, state: "unknown" });
  }
});

test.each([
  "PR #44 was merged, and has passed CI?",
  "Has PR #44 passed CI, and was PR #45 merged?",
  "PR #44 was merged if approved, and has PR #45 passed CI?",
])("Markdown Reports keep ambiguous, leading or conditional question content nonfactual for %s", (claim) => {
  for (const result of preparedInBothMarkdownModes(markdownWithPendingReports(`- 2026-11-25: ${claim}`))) {
    expect(result.deliveries).toEqual([]);
  }
});

test.each([
  "but do we know whether issue #45 is closed?",
  "and what about issue #45?",
  "and what about issue #45 now?",
  "and who owns issue #45?",
])("Markdown State keeps the affirmative claim before %s", (question) => {
  const activity = `PR #44 is open, ${question}`;
  const body = markdown.replace("working | wait", `${activity} | wait`);
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.references).toContainEqual({ kind: "pull-request", number: 44, state: "open" });
    expect(result.references).toContainEqual({ kind: "issue", number: 45, state: "unknown" });
    expect(result.sessions[0].activity).toBe(activity);
  }
  const observation = { kind: "issue", number: 45, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  expect(checked.references).toContainEqual({ kind: "pull-request", number: 44, state: "open" });
});

test.each([
  ["bare negation", "is it not?", "was it not?"],
  ["punctuation-only tag", "is it ...?", "was it ...?"],
  ["confirmation of the premise", "is it true?", "is it true?"],
  ["explicit state and merge words", "is it still open?", "was it merged?"],
])("Markdown keeps a referential question attached to its claim for %s", (_name, stateQuestion, reportQuestion) => {
  const activity = `PR #44 is open, ${stateQuestion}`;
  const state = markdown.replace("working | wait", `${activity} | wait`);
  for (const result of preparedInBothMarkdownModes(state)) {
    expect(result.references).toContainEqual({ kind: "pull-request", number: 44, state: "unknown" });
    expect(result.sessions[0].activity).toBe(activity);
  }
  const subject = groupedVerificationLink(44, "z");
  const delivery = markdownWithPendingReports(`- 2026-11-25: ${subject} was merged, ${reportQuestion}`);
  for (const result of preparedInBothMarkdownModes(delivery)) {
    expect(result.deliveries).toEqual([]);
  }
  const correction = markdownWithPendingReports(
    `- 2026-11-25: ${groupedVerificationLink(44, "a")} was merged.`,
    `- 2026-11-25: ${subject} was merged.`,
    `- 2026-11-28: Correction to 2026-11-25: ${subject} was never merged, ${reportQuestion}`,
  );
  for (const result of preparedInBothMarkdownModes(correction)) {
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)]))
      .toEqual([["pr-44", groupedVerificationSource(44, "z"), "2026-11-25"]]);
  }
});

test.each([
  ["the negative tag", "is it not", "unknown"],
  ["the referential confirmation request", "can you confirm it is open", "unknown"],
  ["a named request about a different PR", "can you confirm PR #47 is open", "open"],
] satisfies [string, string, "open" | "unknown"][])("Markdown State scopes %s before an independent question", (_name, firstQuestion, state) => {
  const activity = `PR #46 is draft. PR #44 is open, ${firstQuestion}, and is PR #45 closed?`;
  const body = markdown.replace("working | wait", `${activity} | wait`);
  const observation = { kind: "pull-request", number: 44, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.references).toContainEqual({ kind: "pull-request", number: 44, state });
    expect(result.references).toContainEqual({ kind: "pull-request", number: 45, state: "unknown" });
    expect(result.references).toContainEqual({ kind: "pull-request", number: 46, state: "draft" });
  }
});

test.each([
  ["singular", (subject) => `${subject} was merged, wasn't it?`],
  ["plural", (subject, sibling) => `${subject} and ${sibling} were merged, weren't they?`],
  ["explicitly named", () => "were PR #44 and PR #46 merged?"],
] satisfies [string, (subject: string, sibling: string) => string][])("Markdown Reports preserve a separate delivery before a %s merge question", (_name, renderQuestion) => {
  const question = renderQuestion(groupedVerificationLink(44, "questioned"), groupedVerificationLink(46, "questioned"));
  const body = markdownWithPendingReports(
    `- 2026-11-25: ${groupedVerificationLink(43, "confirmed")} was delivered, and ${question}`,
  ).replace("working | wait", "working | inspect PR #43, PR #44 and PR #46");
  const observation = { kind: "pull-request", number: 44, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  for (const result of [...preparedInBothMarkdownModes(body), checked]) {
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])).toEqual([
      ["pr-43", groupedVerificationSource(43, "confirmed"), "2026-11-25T00:00:00.000Z"],
    ]);
  }
});

test.each([
  ["the shorthand confirmation", "Draft PR #44, is it not?", "unknown"],
  ["the explicit confirmation", "PR #44 is draft, is it not?", "unknown"],
  ["the plain shorthand", "Draft PR #44.", "draft"],
] satisfies [string, string, "unknown" | "draft"][])("Markdown State scopes %s on a draft PR", (_name, assertion, state) => {
  const body = markdown.replace("working | wait", `PR #46 is closed. ${assertion} | wait`);
  const observation = { kind: "pull-request", number: 44, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.references).toContainEqual({ kind: "pull-request", number: 44, state });
    expect(result.references).toContainEqual({ kind: "pull-request", number: 46, state: "closed" });
  }
});

test.each([
  ["the active actor tag", (subject) => `The owner merged ${subject}, didn't they?`, false],
  ["the passive subject tag", (subject) => `${subject} was merged, wasn't it?`, false],
  ["the unqualified active merge", (subject) => `The owner merged ${subject}.`, true],
] satisfies [string, (subject: string) => string, boolean][])("Markdown Reports retain the separate delivery after %s", (_name, render, keepsMerge) => {
  const body = markdownWithPendingReports(
    `- 2026-11-25: ${render(groupedVerificationLink(44, "recorded"))} ${groupedVerificationLink(46, "confirmed")} was delivered.`,
  ).replace("working | wait", "working | inspect PR #44 and PR #46");
  const merge = ["pr-44", groupedVerificationSource(44, "recorded"), "2026-11-25T00:00:00.000Z"];
  const delivery = ["pr-46", groupedVerificationSource(46, "confirmed"), "2026-11-25T00:00:00.000Z"];
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])).toEqual(keepsMerge ? [merge, delivery] : [delivery]);
    expect(result.references).toContainEqual({ kind: "pull-request", number: 44, state: keepsMerge ? "merged" : "unknown" });
  }
});

test.each([
  ["repeated predicates", "PR #42 is open and PR #44 is open", (first, last) => `${first} was merged and ${last} was merged`],
  ["a shared predicate", "PR #42 and PR #44 are open", (first, last) => `${first} and ${last} were merged`],
] satisfies [string, string, (first: string, last: string) => string][])("Markdown plural confirmation scopes %s and keeps separate facts", (_name, state, render) => {
  const stateBody = markdown.replace("working | wait", `PR #46 is closed. ${state}, are they both open? | wait`);
  const assertion = render(groupedVerificationLink(42, "first"), groupedVerificationLink(44, "second"));
  const reportBody = markdownWithPendingReports(
    `- 2026-11-24: ${groupedVerificationLink(46, "confirmed")} was delivered.`,
    `- 2026-11-25: ${assertion}, were they both merged?`,
  ).replace("working | wait", "working | inspect PR #42 and PR #44 and PR #46");
  const observation = { kind: "pull-request", number: 44, state: "merged" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: stateBody, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const states = preparedInBothMarkdownModes(stateBody).map((result) =>
    [42, 44, 46].map((expected) => result.references?.find(({ number }) => number === expected)?.state));
  const deliveries = preparedInBothMarkdownModes(reportBody).map((result) =>
    result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt]));
  const expectedStates: typeof states[number] = ["unknown", "unknown", "closed"];
  const expectedReceipts = [["pr-46", groupedVerificationSource(46, "confirmed"), "2026-11-24T00:00:00.000Z"]];
  expect({ states, deliveries }).toEqual({ states: [expectedStates, expectedStates], deliveries: [expectedReceipts, expectedReceipts] });
});

test("Markdown confirmation about both named claims retains an earlier fact with the same predicate", () => {
  const stateBody = markdown.replace("working | wait",
    "PR #46 is open, PR #42 is open and PR #44 is open, are they both open? | wait");
  const independentlyMerged = groupedVerificationLink(46, "confirmed");
  const firstQuestioned = groupedVerificationLink(42, "questioned");
  const secondQuestioned = groupedVerificationLink(44, "questioned");
  const reportBody = markdownWithPendingReports(
    `- 2026-11-25: ${independentlyMerged} was merged, ${firstQuestioned} was merged and ${secondQuestioned} was merged, were they both merged?`,
  ).replace("working | wait", "working | inspect PR #42 and PR #44 and PR #46");
  for (const result of preparedInBothMarkdownModes(stateBody)) {
    expect([42, 44, 46].map((id) => result.references?.find(({ number }) => number === id)?.state))
      .toEqual(["unknown", "unknown", "open"]);
  }
  for (const result of preparedInBothMarkdownModes(reportBody)) {
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])).toEqual([
      ["pr-46", groupedVerificationSource(46, "confirmed"), "2026-11-25T00:00:00.000Z"],
    ]);
  }
});

const ownershipQuestionTarget = "[issue #45](https://github.com/example/work/issues/45#discussion)";
const confirmationQuestionTarget = "[PR #44](https://github.com/example/work/pull/44#verification)";
const askForConfirmation = (target: string, predicate: string) => `but can you confirm ${target} ${predicate}?`;

function askAboutAlternatives(target: string, predicate: string) {
  if (predicate === "is open") return `but is ${target} open or is ${target} closed?`;
  if (predicate === "was merged") return `but did the owner merge or deliver ${target}?`;
  return `but did the owner never merge ${target}, or not?`;
}

function askAboutAnUnrecognizedAlternative(predicate: string, recognizedFirst: boolean) {
  if (predicate === "is open") {
    return recognizedFirst
      ? "but is PR #44 open or waiting for the checks?"
      : "but is PR #44 waiting for the checks or open?";
  }
  return recognizedFirst
    ? "but was PR #44 merged or closed without merging?"
    : "but was PR #44 closed without merging or merged?";
}

test.each([
  ["indefinite ownership subject", () => "and does anyone own issue #45?", true],
  ["modal subject-WH ownership", () => `and who can take ${ownershipQuestionTarget}?`, true],
  ["ownership of the same PR is a separate relation", () => "and who owns PR #44?", true],
  ["confirmation of the same proposition", (predicate: string) => askForConfirmation("PR #44", predicate), false],
  ["confirmation with a validated link to the same PR", (predicate: string) => askForConfirmation(confirmationQuestionTarget, predicate), false],
  ["confirmation about a different PR", (predicate: string) => askForConfirmation("PR #45", predicate), true],
  ["confirmation about the same number in another repository",
    (predicate: string) => askForConfirmation(verificationOtherRepo, predicate), true],
  ["confirmation of reviewer assignment is a separate fact",
    () => askForConfirmation("PR #44", "has a reviewer"), true],
  ["confirmation of a different lifecycle relation is separate",
    (predicate: string) => askForConfirmation("PR #44", predicate === "is open" ? "is draft" : "was delivered"), true],
  ["an epistemic or direct question repeats the same assertion",
    (predicate: string) => predicate === "was merged" ? "but was PR #44 actually merged?" :
      `but do we know whether PR #44 ${predicate}?`, false],
  ["active and passive questions address the same outcome", (predicate: string) => {
    if (predicate === "is open") return "but is PR #44 still open?";
    if (predicate === "was merged") return "but did the owner actually merge PR #44?";
    return "but can you tell whether the owner never merged PR #44?";
  }, false],
  ["an explicit or-not alternative questions the same claim", (predicate: string) =>
    predicate === "is open" ? "but is PR #44 still open or not?" : "but was PR #44 actually merged or not?", false],
  ["an active question offers the negation as an alternative", (predicate: string) => {
    if (predicate === "is open") return "but can you confirm PR #44 is open or not?";
    if (predicate === "was merged") return "but did the owner merge PR #44 or not?";
    return "but do we know whether the owner never merged PR #44 or not?";
  }, false],
  ["full clauses, coordinated actions, and punctuated or-not question the same item",
    (predicate: string) => askAboutAlternatives("PR #44", predicate), false],
  ["the same alternatives can ask about a foreign PR with the same number",
    (predicate: string) => askAboutAlternatives(verificationOtherRepo, predicate), true],
  ["alternatives can sit inside a confirmation request", (predicate: string) => {
    if (predicate === "is open") return "but do we know whether PR #44 is open or PR #44 is closed?";
    if (predicate === "was merged") return "but can you confirm whether the owner merged or delivered PR #44?";
    return "but can you confirm whether the owner never merged PR #44 or the owner delivered PR #44?";
  }, false],
  ["a recognized option is followed by different wording",
    (predicate: string) => askAboutAnUnrecognizedAlternative(predicate, true), false],
  ["a recognized option follows different wording",
    (predicate: string) => askAboutAnUnrecognizedAlternative(predicate, false), false],
  ["an action question includes a separate phrase", (predicate: string) => {
    if (predicate === "is open") return "but can you confirm PR #44 is open or waiting for the checks?";
    if (predicate === "was merged") return "but did the owner review the change or merge PR #44?";
    return "but did the owner never merge PR #44 or leave it to the maintainer?";
  }, false],
] satisfies [string, (predicate: string) => string, boolean][])(
  "Markdown distinguishes an independent item question from confirmation of the same claim for %s", (_name, question, factual) => {
    const activity = `PR #44 is open, ${question("is open")}`;
    const state = preparedInBothMarkdownModes(markdown.replace("working | wait", `${activity} | wait`));
    const subject = groupedVerificationLink(44, "z");
    const sibling = groupedVerificationLink(46, "separate");
    const delivery = preparedInBothMarkdownModes(markdownWithPendingReports(
      `- 2026-11-24: ${sibling} was merged.`,
      `- 2026-11-25: ${subject} was merged, ${question("was merged")}`,
    ));
    const correction = preparedInBothMarkdownModes(markdownWithPendingReports(
      `- 2026-11-25: ${groupedVerificationLink(44, "a")} was merged.`,
      `- 2026-11-25: ${subject} was merged.`,
      `- 2026-11-28: Correction to 2026-11-25: ${subject} was never merged, ${question("was never merged")}`,
    ));
    const deliveryRows = (result: typeof delivery[number]) =>
      result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)]);
    const expectedDelivery = [
      ...(factual ? [["pr-44", groupedVerificationSource(44, "z"), "2026-11-25"]] : []),
      ["pr-46", groupedVerificationSource(46, "separate"), "2026-11-24"],
    ];
    const expectedState = { kind: "pull-request", number: 44, state: factual ? "open" : "unknown" } as const;
    const expectedCorrection = [["pr-44", groupedVerificationSource(44, factual ? "a" : "z"), "2026-11-25"]];
    expect({
      state: state.map((result) => result.references?.find(({ number }) => number === 44)),
      activity: state.map((result) => result.sessions[0].activity),
      delivery: delivery.map(deliveryRows),
      correction: correction.map(deliveryRows),
    }).toEqual({
      state: [expectedState, expectedState],
      activity: [activity, activity],
      delivery: [expectedDelivery, expectedDelivery],
      correction: [expectedCorrection, expectedCorrection],
    });
  },
);

test.each([
  ["either the preceding open state or a closed state", "open", "is PR #44 open or closed?", "unknown"],
  ["either an open state or the preceding closed state", "closed", "is PR #44 open or closed?", "unknown"],
  ["a repeated full clause names the preceding closed state", "closed",
    "is PR #44 open or is PR #44 closed?", "unknown"],
  ["one of three named states", "closed", "is PR #44 open, draft, or closed?", "unknown"],
  ["reviewer assignment is a separate fact", "closed", "can you confirm PR #44 has a reviewer?", "closed"],
] satisfies [string, "open" | "closed", string, "unknown" | "closed"][])(
  "Markdown State applies explicit alternatives to the claim they question for %s", (_name, preceding, question, expected) => {
    const activity = `PR #44 is ${preceding}, but ${question}`;
    const body = markdown.replace("working | wait", `${activity} | wait`);
    for (const result of preparedInBothMarkdownModes(body)) {
      expect(result.references).toContainEqual({ kind: "pull-request", number: 44, state: expected });
      expect(result.sessions[0].activity).toBe(activity);
    }
  },
);

test("Markdown Reports keep an active merge unconfirmed before coordinated alternative actions", () => {
  const subject = groupedVerificationLink(44, "questioned");
  const sibling = groupedVerificationLink(46, "confirmed");
  const delivery = markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${sibling}.`,
    `- 2026-11-25: The owner merged ${subject}, ${askAboutAlternatives("PR #44", "was merged")}`,
  );
  for (const result of preparedInBothMarkdownModes(delivery)) {
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)]))
      .toEqual([["pr-46", groupedVerificationSource(46, "confirmed"), "2026-11-24"]]);
  }
});

test("Markdown keeps an exact grouped sibling when one item has an unrecognized question alternative", () => {
  const subject = groupedVerificationLink(44, "questioned");
  const sibling = groupedVerificationLink(46, "confirmed");
  const activity = `PR #44 and PR #46 are open, ${askAboutAnUnrecognizedAlternative("is open", true)}`;
  const state = preparedInBothMarkdownModes(markdown.replace("working | wait", `${activity} | wait`));
  const delivery = preparedInBothMarkdownModes(markdownWithPendingReports(
    `- 2026-11-25: The owner merged ${subject} and ${sibling}, ${askAboutAnUnrecognizedAlternative("was merged", false)}`,
  ));
  const groupedState = [
    { kind: "pull-request", number: 44, state: "unknown" },
    { kind: "pull-request", number: 46, state: "open" },
  ] as const;
  const exactDelivery = [["pr-46", groupedVerificationSource(46, "confirmed"), "2026-11-25"]];
  expect({
    state: state.map((result) => result.references?.filter(({ number }) => number === 44 || number === 46)),
    activity: state.map((result) => result.sessions[0].activity),
    delivery: delivery.map((result) => result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)])),
  }).toEqual({
    state: [[...groupedState], [...groupedState]],
    activity: [activity, activity],
    delivery: [exactDelivery, exactDelivery],
  });
});

test.each([
  "did the owner review PR #45 or merge PR #44?",
  "did the owner merge PR #44 or review PR #45?",
  "did the owner review PR #45 or did the owner merge PR #44?",
  "did the owner deliver PR #46 or merge PR #44?",
  "do we know whether the owner reviewed PR #45 or merged PR #44?",
  "did the owner merge or deliver PR #44?",
])("Markdown scopes each alternative to its own action and item for %s", (question) => {
  const subject = groupedVerificationLink(44, "questioned");
  const sibling = groupedVerificationLink(46, "confirmed");
  const body = markdownWithPendingReports(
    `- 2026-11-25: The owner merged ${subject} and ${sibling}, but ${question}`,
  ).replace("working | wait", "working | inspect PR #44 and PR #46");
  const reports = preparedInBothMarkdownModes(body);
  const receipts = reports.map((result) => ({
    delivery: result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)]),
    states: [44, 46].map((expected) => result.references?.find(({ number }) => number === expected)?.state),
  }));
  const expected: typeof receipts[number] = {
    delivery: [["pr-46", groupedVerificationSource(46, "confirmed"), "2026-11-25"]],
    states: ["unknown", "merged"],
  };
  expect(receipts).toEqual([expected, expected]);
});

test.each([
  ["comma-separated", "did the owner review PR #45, merge PR #44, or deliver PR #46?", 46],
  ["shared action subject", "did the owner review PR #45 and merge PR #44?", 48],
  ["repeated action subject", "did the owner review PR #45 and did the owner merge PR #44?", 48],
  ["shared perfect auxiliary", "has the owner reviewed PR #45 and merged PR #44?", 48],
] satisfies [string, string, number][])("Markdown Reports bind coordinated question actions to their own items for %s", (_name, question, siblingNumber) => {
  const subject = groupedVerificationLink(44, "questioned");
  const sibling = groupedVerificationLink(siblingNumber, "confirmed");
  const body = markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${sibling}.`,
    `- 2026-11-25: The owner merged ${subject}, but ${question}`,
  ).replace("working | wait", `working | inspect PR #44 and PR #${siblingNumber}`);
  const receipts = preparedInBothMarkdownModes(body).map((result) => ({
    delivery: result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)]),
    states: [44, siblingNumber].map((expected) => result.references?.find(({ number }) => number === expected)?.state),
  }));
  const expected: typeof receipts[number] = {
    delivery: [[`pr-${siblingNumber}`, groupedVerificationSource(siblingNumber, "confirmed"), "2026-11-24"]],
    states: ["unknown", "merged"],
  };
  expect(receipts).toEqual([expected, expected]);
});

test.each([
  ["active future", "will the owner merge PR #44?", true],
  ["passive future", "will PR #44 be merged?", true],
  ["future perfect", "will the owner have merged PR #44?", true],
  ["possible future merge", "could PR #44 be merged?", true],
  ["modal perfect active", "might the owner have merged PR #44?", false],
  ["modal perfect passive", "might PR #44 have been merged?", false],
  ["embedded modal perfect active", "do we know whether the owner might have merged PR #44?", false],
  ["embedded modal perfect passive", "do we know whether PR #44 might have been merged?", false],
  ["embedded modal perfect about another PR", "do we know whether PR #45 might have been merged?", true],
  ["completed merge", "has the owner merged PR #44?", false],
  ["embedded completed merge", "do we know whether the owner has merged PR #44?", false],
  ["embedded negative contraction", "do we know whether the owner hasn’t merged PR #44?", false],
  ["expanded negative", "has the owner not merged PR #44?", false],
  ["contracted negative", "hasn't the owner merged PR #44?", false],
  ["contracted negative with curly apostrophe", "hasn’t the owner merged PR #44?", false],
  ["completed merge of another PR", "hasn't the owner merged PR #45?", true],
  ["verification with fronted whether-or-not", "can we confirm whether or not PR #44 was merged?", false],
  ["verification of the recorded day", "do we know whether PR #44 might have been merged that day?", false],
  ["verification of a different day", "do we know whether PR #44 might have been merged on 2026-11-24?", true],
  ["verification of the exact date in active voice", "can we confirm whether the owner merged PR #44 on 2026-11-25?", false],
  ["verification of the exact date in passive voice", "do we know whether PR #44 was merged on 2026-11-25?", false],
  ["verification of a different exact date", "do we know whether PR #44 was merged on 2026-11-24?", true],
  ["same-date verification of a previously delivered PR", "do we know whether PR #48 was merged on 2026-11-25?", true],
  ["advice about a completed merge", "do we know whether the owner should have merged PR #44?", true],
  ["verification of a get-passive merge", "can we verify if PR #44 actually got merged?", false],
  ["direct get-passive merge", "did PR #44 get merged?", false],
  ["direct modal perfect get-passive merge", "could PR #44 have gotten merged?", false],
  ["direct coordinated get-passives", "did PR #44 get merged or PR #46 get delivered?", false],
  ["future get-passive merge", "will PR #44 get merged?", true],
  ["verification of a be-passive merge", "can we verify if PR #44 actually was merged?", false],
  ["verification of another PR's get-passive merge", "can we verify if PR #45 actually got merged?", true],
  ["alternative subjects with the asserted PR", "was PR #44 or PR #45 merged?", false],
  ["alternative subjects with only other PRs", "was PR #45 or PR #46 merged?", true],
  ["conjoined subjects with the asserted PR", "were PR #44 and PR #45 merged?", false],
  ["shared matching date", "was PR #44 merged or closed on 2026-11-25?", false],
  ["shared different date", "was PR #44 merged or closed on 2026-11-24?", true],
  ["separate dates with the merge on the recorded day", "was PR #44 merged on 2026-11-25 or closed on 2026-11-24?", false],
  ["separate dates with only the closure on the recorded day", "was PR #44 merged on 2026-11-24 or closed on 2026-11-25?", true],
] satisfies [string, string, boolean][])("Markdown Reports distinguish recorded merges from %s questions", (_name, question, retainsRecorded) => {
  const recorded = groupedVerificationLink(44, "recorded");
  const independent = groupedVerificationLink(48, "confirmed");
  const body = markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${independent}.`,
    `- 2026-11-25: The owner merged ${recorded}, but ${question}`,
  ).replace("working | wait", "working | inspect PR #44 and PR #48");
  const receipts = preparedInBothMarkdownModes(body).map((result) => ({
    deliveries: result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)]),
    states: [44, 48].map((expected) => result.references?.find(({ number }) => number === expected)?.state),
  }));
  const independentDelivery = ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24"];
  const recordedDelivery = ["pr-44", groupedVerificationSource(44, "recorded"), "2026-11-25"];
  const expected: typeof receipts[number] = {
    deliveries: retainsRecorded ? [recordedDelivery, independentDelivery] : [independentDelivery],
    states: [retainsRecorded ? "merged" : "unknown", "merged"],
  };
  for (const state of ["closed", "merged"] as const) {
    const checkedReference = { kind: "pull-request", number: 44, state } as const;
    const checked = prepareObservedMarkdownReport({
      repository: descriptiveCompletionRepo, markdown: body, references: [checkedReference],
    }, reportOptions);
    expect(checked.references).toContainEqual(checkedReference);
  }
  expect(receipts).toEqual([expected, expected]);
});

test.each([
  ["the active question on the recorded day", "did the owner merge PR #44 and PR #46 on 2026-11-25?", [48]],
  ["the active question on a different day", "did the owner merge PR #44 and PR #46 on 2026-11-24?", [44, 46, 48]],
  ["the passive question on the recorded day", "were PR #44 and PR #46 merged on 2026-11-25?", [48]],
  ["the passive question on a different day", "were PR #44 and PR #46 merged on 2026-11-24?", [44, 46, 48]],
  ["the passive predicate first stated in the later alternative", "was PR #44 on 2026-11-25 or PR #46 merged on 2026-11-24?", [46, 48]],
  ["the passive predicate stated for each alternative", "was PR #44 merged on 2026-11-25 or PR #46 merged on 2026-11-24?", [46, 48]],
] satisfies [string, string, number[]][])("Markdown Reports scope dates and subjects of %s", (_name, question, expectedNumbers) => {
  const body = markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${groupedVerificationLink(48, "confirmed")}.`,
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44, "recorded")} and ${groupedVerificationLink(46, "recorded")}, but ${question}`,
  ).replace("working | wait", "working | inspect PR #44 and PR #46 and PR #48");
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])).toEqual(
      expectedNumbers.map((number) => [`pr-${number}`, groupedVerificationSource(number, number === 48 ? "confirmed" : "recorded"),
        number === 48 ? "2026-11-24T00:00:00.000Z" : "2026-11-25T00:00:00.000Z"]),
    );
    for (const number of [44, 46, 48]) {
      expect(result.references).toContainEqual({ kind: "pull-request", number, state: expectedNumbers.includes(number) ? "merged" : "unknown" });
    }
  }
});

test.each([
  ["one verb shared by the dated alternatives", "did the owner merge PR #44 on 2026-11-24 or PR #46 and PR #48 on 2026-11-25?", [44]],
  ["the verb repeated in the second alternative", "did the owner merge PR #44 on 2026-11-24 or merge PR #46 and PR #48 on 2026-11-25?", [44]],
  ["all subjects joined by and on the recorded day", "did the owner merge PR #44 and PR #46 and PR #48 on 2026-11-25?", []],
  ["the passive auxiliary omitted in the second alternative", "was PR #44 merged on 2026-11-24 or PR #46 and PR #48 merged on 2026-11-25?", [44]],
  ["the passive auxiliary repeated in the second alternative", "was PR #44 merged on 2026-11-24 or were PR #46 and PR #48 merged on 2026-11-25?", [44]],
] satisfies [string, string, number[]][])("Markdown Reports scope dated subject groups with %s", (_name, question, retained) => {
  const asserted = [44, 46, 48].map((number) => groupedVerificationLink(number, "recorded")).join(" and ");
  const body = markdownWithPendingReports(
    `- 2026-11-25: The owner merged ${asserted}, but ${question}`,
  ).replace("working | wait", "working | inspect PR #44 and PR #46 and PR #48");
  const expectedDeliveries = retained.map((number) => [
    `pr-${number}`, groupedVerificationSource(number, "recorded"), "2026-11-25T00:00:00.000Z",
  ]);
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])).toEqual(expectedDeliveries);
    for (const number of [44, 46, 48]) {
      expect(result.references).toContainEqual({ kind: "pull-request", number, state: retained.includes(number) ? "merged" : "unknown" });
    }
  }
});

test.each([
  ["the omitted predicate on the recorded day", "PR #46 and PR #47 on 2026-11-25", [44]],
  ["the repeated predicate on the recorded day", "PR #46 and PR #47 merged on 2026-11-25", [44]],
  ["the omitted predicate on a different day", "PR #46 and PR #47 on 2026-11-24", [44, 46, 47]],
] satisfies [string, string, number[]][])("Markdown Reports scope a second passive group with %s", (_name, alternative, retained) => {
  const asserted = [44, 46, 47].map((number) => groupedVerificationLink(number, "recorded")).join(" and ");
  const body = markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${groupedVerificationLink(48, "confirmed")}.`,
    `- 2026-11-25: The owner merged ${asserted}, but was PR #44 merged on 2026-11-24 or ${alternative}?`,
  ).replace("working | wait", "working | inspect PR #44, PR #46, PR #47 and PR #48");
  const expectedDeliveries = [
    ...retained.map((number) => [`pr-${number}`, groupedVerificationSource(number, "recorded"), "2026-11-25T00:00:00.000Z"]),
    ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24T00:00:00.000Z"],
  ];
  const observation = { kind: "pull-request", number: 46, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const reports = preparedInBothMarkdownModes(body);
  expect([...reports, checked].map((result) => result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])))
    .toEqual([expectedDeliveries, expectedDeliveries, expectedDeliveries]);
  for (const result of reports) {
    for (const number of [44, 46, 47, 48]) {
      expect(result.references).toContainEqual({ kind: "pull-request", number, state: number === 48 || retained.includes(number) ? "merged" : "unknown" });
    }
  }
});

test.each([
  ["the explicit same predicate", " (can you confirm it is open?)", "unknown"],
  ["the short referential form", " (can you confirm it?)", "unknown"],
  ["a different predicate", " (can you confirm it is closed?)", "open"],
] satisfies [string, string, "unknown" | "open"][])("Markdown State scopes a parenthetical verification of %s", (_name, ending, state) => {
  const body = markdown.replace("working | wait", `PR #46 is closed. PR #42 is open${ending}. | wait`);
  const observation = { kind: "pull-request", number: 42, state: "draft" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.references).toContainEqual({ kind: "pull-request", number: 42, state });
    expect(result.references).toContainEqual({ kind: "pull-request", number: 46, state: "closed" });
  }
});

test.each([
  ["pronouns", "are they both open?", "were they both merged?"],
  ["named items", "are PR #42 and PR #44 both open?", "were PR #44 and PR #46 both merged?"],
])("Markdown scopes plural verification of different predicates with %s", (_name, stateQuestion, reportQuestion) => {
  const stateBody = markdown.replace("working | wait", `PR #42 is open and PR #44 is draft, ${stateQuestion} | wait`);
  const reportBody = markdownWithPendingReports(
    `- 2026-11-25: ${groupedVerificationLink(44, "merge")} was merged and ${groupedVerificationLink(46, "delivery")} was delivered, ${reportQuestion}`,
  ).replace("working | wait", "working | inspect PR #44 and PR #46");
  const observation = { kind: "pull-request", number: 42, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: stateBody, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const state = preparedInBothMarkdownModes(stateBody).map((result) =>
    [42, 44].map((expected) => result.references?.find(({ number }) => number === expected)?.state));
  const reports = preparedInBothMarkdownModes(reportBody);
  const expectedDeliveries = [["pr-46", groupedVerificationSource(46, "delivery"), "2026-11-25T00:00:00.000Z"]];
  expect({
    state,
    mergeState: reports.map((result) => result.references?.find(({ number }) => number === 44)?.state),
    deliveries: reports.map((result) => result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])),
  }).toEqual({
    state: [["unknown", "draft"], ["unknown", "draft"]],
    mergeState: ["unknown", "unknown"],
    deliveries: [expectedDeliveries, expectedDeliveries],
  });
});

test.each([
  ["the direct parenthetical", " (was it merged?).", undefined],
  ["the same direct terminal question", ", but was it merged?", undefined],
  ["a confirmation with its own local evidence", " (can you confirm it was merged? [Check](https://github.com/example/work/pull/44#provisional)).", undefined],
  ["an abbreviated request with its own link", " (can you confirm? [Check](https://github.com/example/work/pull/44#provisional)).", undefined],
  ["a demonstrative request with its own link", " (can you confirm that? [Check](https://github.com/example/work/pull/44#provisional)).", undefined],
  ["a separate predicate with its own local evidence", " (can you confirm it was delivered? [Check](https://github.com/example/work/pull/44#provisional)).",
    "https://github.com/example/work/pull/44"],
  ["the direct parenthetical followed by prose", " (was it merged? See notes.)", undefined],
  ["the direct parenthetical followed by a check link", " (was it merged? See [check](https://github.com/example/work/pull/44#provisional).)", undefined],
  ["a separate predicate followed by a check link", " (was it delivered? See [check](https://github.com/example/work/pull/44#provisional).)",
    "https://github.com/example/work/pull/44"],
  ["the direct parenthetical followed by an independent question", " (was it merged? Was PR #45 delivered?)", undefined],
  ["the named parenthetical after an independent question", " (was PR #45 delivered? Was PR #44 merged?)", undefined],
] satisfies [string, string, string | undefined][])("Markdown keeps question evidence separate from a merge for %s", (_name, ending, source) => {
  const body = markdownWithPendingReports(
    `- 2026-11-24: ${groupedVerificationLink(46, "confirmed")} was delivered.`,
    `- 2026-11-25: PR #44 was merged${ending}`,
  ).replace("working | wait", "PR #44 is draft. | wait");
  const observation = { kind: "pull-request", number: 44, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const reports = preparedInBothMarkdownModes(body);
  const expectedDeliveries = [
    ...(source ? [["pr-44", source, "2026-11-25T00:00:00.000Z"]] : []),
    ["pr-46", groupedVerificationSource(46, "confirmed"), "2026-11-24T00:00:00.000Z"],
  ];
  expect({
    states: reports.map((result) => result.references?.find(({ number }) => number === 44)?.state),
    deliveries: [...reports, checked].map((result) => result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])),
  }).toEqual({
    states: source ? ["unknown", "unknown"] : ["draft", "draft"],
    deliveries: [expectedDeliveries, expectedDeliveries, expectedDeliveries],
  });
});

test.each([
  ["the nested named request", " (can you confirm PR #44 was merged?)."],
  ["the nested plural request", " (can you confirm they were both merged?)."],
  ["the terminal plural question", ", were they both merged?"],
])("Markdown scopes mixed completion predicates before %s", (_name, question) => {
  const body = markdownWithPendingReports(
    `- 2026-11-25: ${groupedVerificationLink(44, "merge")} was merged and ${groupedVerificationLink(46, "delivery")} was delivered${question}`,
  ).replace("working | wait", "working | inspect PR #44 and PR #46");
  const observation = { kind: "pull-request", number: 44, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  for (const result of [...preparedInBothMarkdownModes(body), checked]) {
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])).toEqual([
      ["pr-46", groupedVerificationSource(46, "delivery"), "2026-11-25T00:00:00.000Z"],
    ]);
  }
});

test.each([
  ["a parenthetical request", " (can you confirm?)", true, undefined],
  ["a parenthetical request with a demonstrative", " (can you confirm that?)", true, undefined],
  ["a parenthetical request with a pronoun", " (can you confirm it?)", true, undefined],
  ["a parenthetical request to confirm the same full predicate", " (can you confirm it was merged?)", true, " (can you confirm it was never merged?)"],
  ["a parenthetical request to confirm a different predicate", " (can you confirm it was delivered?)", false, undefined],
  ["a parenthetical request naming a different PR", " (can you confirm PR #45 was merged?)", false, undefined],
  ["a parenthetical request naming the same number in another repository",
    " (can you confirm [PR #44](https://github.com/example/other/pull/44#check) was merged?)", false,
    " (can you confirm [PR #44](https://github.com/example/other/pull/44#check) was never merged?)"],
  ["a plain assertion", "", false, undefined],
] satisfies [string, string, boolean, string | undefined][])("Markdown Reports scope %s to the claim or correction it follows", (_name, ending, provisional, correctionEnding = ending) => {
  const independent = `- 2026-11-24: ${groupedVerificationLink(46, "confirmed")} was merged.`;
  const subject = groupedVerificationLink(44, "z");
  const completion = markdownWithPendingReports(independent, `- 2026-11-25: ${subject} was merged${ending}.`)
    .replace("working | wait", "working | inspect PR #44");
  const correction = markdownWithPendingReports(
    independent,
    `- 2026-11-25: ${groupedVerificationLink(44, "a")} was merged.`,
    `- 2026-11-25: ${subject} was merged.`,
    `- 2026-11-28: Correction to 2026-11-25: ${subject} was never merged${correctionEnding}.`,
  );
  const independentReceipt = ["pr-46", groupedVerificationSource(46, "confirmed"), "2026-11-24T00:00:00.000Z"];
  const originalReceipt = ["pr-44", groupedVerificationSource(44, "z"), "2026-11-25T00:00:00.000Z"];
  const olderReceipt = ["pr-44", groupedVerificationSource(44, "a"), "2026-11-25T00:00:00.000Z"];
  const observation = { kind: "pull-request", number: 44, state: "closed" } as const;
  const receipts = ({ deliveries }: ReturnType<typeof prepareMarkdownReport>) =>
    deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt]);
  const complete = preparedInBothMarkdownModes(completion);
  const corrected = preparedInBothMarkdownModes(correction);
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: correction, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const expectedCompletion = provisional ? [independentReceipt] : [originalReceipt, independentReceipt];
  const expectedCorrection = [provisional ? originalReceipt : olderReceipt, independentReceipt];
  expect({
    completions: complete.map(receipts),
    states: complete.map((result) => result.references?.find(({ number }) => number === 44)?.state),
    corrections: [...corrected, checked].map(receipts),
  }).toEqual({
    completions: [expectedCompletion, expectedCompletion],
    states: provisional ? ["unknown", "unknown"] : ["merged", "merged"],
    corrections: [expectedCorrection, expectedCorrection, expectedCorrection],
  });
});

test("Markdown retains a joined Draft state when a Reports merge still needs confirmation", () => {
  const body = markdownWithPendingReports(
    `- 2026-11-25: ${groupedVerificationLink(44, "questioned")} was merged (can you confirm it was merged?).`,
  ).replace("working | wait", "PR #42 is open and PR #44 is draft. | wait");
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.references).toContainEqual({ kind: "pull-request", number: 42, state: "open" });
    expect(result.references).toContainEqual({ kind: "pull-request", number: 44, state: "draft" });
    expect(result.deliveries.some(({ id }) => id === "pr-44")).toBe(false);
  }
});

test.each([
  ["a question by itself", " (was it never merged?)", true],
  ["a question before separate prose", " (was it never merged? See notes.)", true],
  ["a question before another question", " (was it never merged? Was PR #45 delivered?)", true],
  ["a question about a different predicate", " (was it delivered? See notes.)", false],
  ["no question", "", false],
] satisfies [string, string, boolean][])("Markdown Reports scope a correction parenthetical with %s", (_name, ending, keepsMerge) => {
  const body = markdownWithPendingReports(
    `- 2026-11-24: ${groupedVerificationLink(46, "confirmed")} was delivered.`,
    `- 2026-11-25: ${groupedVerificationLink(44, "original")} was merged.`,
    `- 2026-11-28: Correction: PR #44 was never merged${ending}.`,
  ).replace("working | wait", "working | inspect PR #44 and PR #46");
  const observation = { kind: "pull-request", number: 44, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const expectedDeliveries = [
    ...(keepsMerge ? [["pr-44", groupedVerificationSource(44, "original"), "2026-11-25T00:00:00.000Z"]] : []),
    ["pr-46", groupedVerificationSource(46, "confirmed"), "2026-11-24T00:00:00.000Z"],
  ];
  expect([...preparedInBothMarkdownModes(body), checked].map((result) =>
    result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])))
    .toEqual([expectedDeliveries, expectedDeliveries, expectedDeliveries]);
});

test.each([
  ["the qualifier before an independent question", " (unverified; was PR #45 delivered?)", true],
  ["the qualifier after an independent question", " (was PR #45 delivered? Unverified.)", true],
  ["the qualifier by itself", " (unverified)", true],
  ["the bare disclaimer not verified yet", " (not verified yet)", true],
  ["the bare disclaimer not yet verified", " (not yet verified)", true],
  ["a trailing time qualifier after unverified", " (unverified so far)", true],
  ["a trailing time qualifier after a bare confirmation disclaimer", " (not confirmed to date)", true],
  ["independence and timing after a bare verification disclaimer", " (not independently verified yet)", true],
  ["timing after a bare validation disclaimer", " (not validated as yet)", true],
  ["a report with a pending verification disclaimer", " (reported, but not verified yet)", true],
  ["an unrelated item beside a bare disclaimer", " (not verified yet; PR #45 has been verified)", true],
  ["a quotation of a bare verification disclaimer", ' (the note quotes "not verified yet")', false],
  ["a verification already completed", " (verified to date)", false],
  ["the independent question by itself", " (was PR #45 delivered?)", false],
  ["the explicit unverified assertion before an independent question", " (this claim remains unverified. Was PR #45 delivered?)", true],
  ["the explicit unverified assertion by itself", " (this claim remains unverified)", true],
  ["the claim or state is still unverified", " (this claim is still unverified)", true],
  ["a named independent item is still unverified", " (PR #45 is still unverified)", false],
  ["the claim or state is still confirmed", " (this claim is still confirmed)", false],
  ["the claim or state has not been verified", " (this claim has not been verified)", true],
  ["the owner has yet to verify the claim", " (this claim has not been verified by the owner)", true],
  ["the owner has yet to verify the claim after a separate check", " (PR #45 has been verified, but this claim has not been verified by the owner)", true],
  ["the maintainer has yet to verify the claim as of a dated check", " (this claim has not been verified by the maintainer as of 2026-11-25)", true],
  ["the owner has not verified this claim", " (the owner has not verified this claim)", true],
  ["the owner has not verified this claim yet", " (the owner has not verified this claim yet)", true],
  ["this claim has not been verified yet", " (this claim has not been verified yet)", true],
  ["the maintainer hasn't independently checked the claim so far", " (the maintainer hasn’t independently checked this claim so far)", true],
  ["the verification tool ran and the claim has not been verified to date", " (we ran the verification script in a rehearsal, but this claim has not been verified to date)", true],
  ["a completed verification followed by a timing note", " (the owner has verified this claim so far)", false],
  ["a quoted verification disclaimer ending in yet", ' (the note quotes "the owner has not verified this claim yet")', false],
  ["the reviewer hasn't verified the claim after a separate check", " (PR #45 has been verified, but the reviewer hasn’t verified this claim)", true],
  ["the maintainer already verified this claim", " (the maintainer has verified this claim)", false],
  ["the owner still has not verified this claim", " (the owner still has not verified this claim)", true],
  ["the reviewer has not verified a different claim", " (the reviewer has not verified PR #45)", false],
  ["the reviewer has not verified this named PR", " (the reviewer has not verified {item})", true],
  ["the reviewer has not verified this named PR yet", " (the reviewer has not verified {item} yet)", true],
  ["the reviewer has not verified a different named PR yet", " (the reviewer has not verified PR #45 yet)", false],
  ["the reviewer has not verified a same-number foreign PR yet", " (the reviewer has not verified [{item}](https://github.com/example/other/pull/{number}) yet)", false],
  ["the reviewer hasn't verified this named PR beside a separate pending check", " (the reviewer hasn’t verified {item}, and the owner has not verified PR #45)", true],
  ["the reviewer has not verified a foreign PR with the same number", " (the reviewer has not verified [{item}](https://github.com/example/other/pull/{number}))", false],
  ["a quotation of a verification disclaimer", ' (the note quotes "the owner has not verified this claim")', false],
  ["an independent verification script ran in a rehearsal", " (the verification script ran in a rehearsal)", false],
  ["we ran an independent verification script in a rehearsal", " (we ran the verification script in a rehearsal)", false],
  ["the reviewer ran a script but has not verified the claim", " (the reviewer ran the verification script in a rehearsal, but the reviewer has not verified this claim)", true],
  ["an independent script ran and verification of the same PR is pending", " (the verification script ran in a rehearsal, and independent verification of {item} is pending)", true],
  ["an independent script ran and verification of another PR is pending", " (the verification script ran in a rehearsal, and independent verification of PR #45 is pending)", false],
  ["an independent script ran and verification of a foreign PR with the same number is pending", " (the verification script ran in a rehearsal; independent verification of [{item}](https://github.com/example/other/pull/{number}) is pending)", false],
  ["an independent verification script ran in a rehearsal but the claim is unverified", " (the verification script ran in a rehearsal, but this claim remains unverified)", true],
  ["a named independent item has not been verified", " (PR #45 has not been verified)", false],
  ["the named item of the assertion has not been verified", " ({item} has not been verified)", true],
  ["the named item of the assertion is still unverified", " ({item} is still unverified)", true],
  ["the named item is still unverified after a verified sibling", " (PR #45 has been verified; {item} is still unverified)", true],
  ["the named item has not been verified after a verified sibling", " (PR #45 has been verified. {item} has not been verified)", true],
  ["the named item is still unverified before a verified sibling", " ({item} is still unverified; PR #45 has been verified)", true],
  ["the named item stays verified when a sibling is unverified", " ({item} has been verified; PR #45 is still unverified)", false],
  ["the named item stays verified when a foreign item is unverified", " ({item} has been verified; [{item}](https://github.com/example/other/pull/{number}) is still unverified)", false],
  ["the named item is unverified after a contrasted verified sibling", " (PR #45 has been verified, but {item} remains unverified)", true],
  ["the claim remains unverified after a separately verified item", " (PR #45 has been verified; this claim remains unverified)", true],
  ["the claim remains unverified before a separately verified item", " (this claim remains unverified; PR #45 has been verified)", true],
  ["the correction remains unverified", " (this correction remains unverified)", true],
  ["the correction remains unverified after a verified item", " (PR #45 has been verified, but this correction remains unverified)", true],
  ["the completion remains unverified", " (this completion remains unverified)", true],
  ["the completion remains unverified after a verified item", " (PR #45 has been verified; this completion remains unverified)", true],
  ["a bare reference to a merge does not qualify the claim", " (the merge remains unverified)", false],
  ["a bare reference to a delivery does not qualify the claim", " (the delivery remains unverified)", false],
  ["the claim remains unverified after a comma", " (PR #45 has been verified, this claim remains unverified)", true],
  ["the claim remains unverified after a contrast", " (PR #45 has been verified, but this claim remains unverified)", true],
  ["the claim remains unverified after a while clause", " (PR #45 has been verified, while this claim remains unverified)", true],
  ["the claim remains unverified after yet", " (PR #45 has been verified, yet this claim remains unverified)", true],
  ["the claim remains unverified after a dash", " (PR #45 has been verified — this claim remains unverified)", true],
  ["the claim is reported but has not been verified", " (reported, but not verified)", true],
  ["the first linked item in an unverified group", " (Both [{item}](https://github.com/example/work/pull/{number}) and [PR #45](https://github.com/example/work/pull/45) are still unverified)", true],
  ["the second linked item in an unverified group", " (Both [PR #45](https://github.com/example/work/pull/45) and [{item}](https://github.com/example/work/pull/{number}) are still unverified)", true],
  ["the first item in a comma-separated unchecked group", " ({item}, PR #45, and PR #43 have not been verified)", true],
  ["the named item of the assertion has been verified", " ({item} has been verified)", false],
  ["the claim or state has been verified", " (this claim has been verified)", false],
  ["the surrounding assertion has an unnamed condition", " (only if approved)", true],
  ["the surrounding assertion names its own condition", " ({item} is open only if approved)", true],
  ["a State condition belongs to a different PR", " (PR #45 is open only if approved)", false],
  ["a delivery condition belongs to a different PR", " (PR #45 was delivered only if approved)", false],
  ["a State condition names the claim after a different check", " (PR #45 is still unverified, and {item} is open only if approved)", true],
  ["a merge condition names the claim after a different check", " (PR #45 is still unverified, and {item} was merged only if approved)", true],
  ["a State condition names the claim after a colon", " (PR #45 is still unverified: {item} is open only if approved)", true],
  ["a merge condition names the claim after a colon", " (PR #45 is still unverified: {item} was merged only if approved)", true],
  ["a condition after a colon still belongs to another item", " (PR #45 is still unverified: PR #43 was merged only if approved)", false],
  ["a rehearsal names the claim after a different check", " (PR #45 is still unverified, and {item} was opened in rehearsal)", true],
  ["a named claim was just a rehearsal after a verified sibling", " (PR #45 has been verified, and {item} was just a rehearsal)", true],
  ["a rehearsal after a colon still belongs to another item", " (PR #45 has been verified: PR #43 was just a rehearsal)", false],
  ["the claim was just a rehearsal after a separately verified item", " (PR #45 has been verified, but this claim was just a rehearsal)", true],
  ["the claim was just a rehearsal after a colon", " (PR #45 has been verified: this claim was just a rehearsal)", true],
  ["the definite claim was just a rehearsal after a verified item", " (PR #45 has been verified, but the claim was just a rehearsal)", true],
  ["the definite status was just a rehearsal after a colon", " (PR #45 has been verified: the status was just a rehearsal)", true],
  ["the claim was a rehearsal with trailing purpose", " (PR #45 has been verified, but this claim was just a rehearsal for the release)", true],
  ["the claim explicitly was not a rehearsal", " (PR #45 has been verified, but this claim was not a rehearsal for the release)", false],
  ["the rehearsal with a trailing purpose names a different PR", " (PR #45 has been verified, but PR #43 was just a rehearsal for the release)", false],
  ["a nominal rehearsal names the claim after even though", " (PR #45 has been verified even though {item} was just a rehearsal)", true],
  ["a nominal rehearsal names another item after even though", " (PR #45 has been verified even though PR #43 was just a rehearsal)", false],
  ["a condition follows a separately named rehearsal", " (PR #45 was opened in rehearsal, and {item} was delivered only if approved)", true],
  ["both a named rehearsal and a condition belong to other items", " (PR #45 was opened in rehearsal, and PR #43 is open only if approved)", false],
] satisfies [string, string, boolean][])("Markdown preserves fallback and history with %s", (_name, note, provisional) => {
  const noteFor = (number: number) => note.replaceAll("{item}", `PR #${number}`).replace("{number}", String(number));
  const body = markdownWithPendingReports(
    `- 2026-11-24: ${groupedVerificationLink(48, "confirmed")} was delivered.`,
    `- 2026-11-25: ${groupedVerificationLink(44, "original")} was merged.`,
    `- 2026-11-26: ${groupedVerificationLink(46, "new")} was merged${noteFor(46)}.`,
    `- 2026-11-28: Correction: PR #44 was never merged${noteFor(44)}.`,
  ).replace("working | wait", `PR #49 is closed. PR #47 is open${noteFor(47).replace("this claim", "this status")}. | wait`);
  const observation = { kind: "pull-request", number: 47, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const reports = preparedInBothMarkdownModes(body);
  const expectedStates: ("unknown" | "open" | "closed")[] = [provisional ? "unknown" : "open", "closed"];
  const expectedDeliveries = [
    provisional
      ? ["pr-44", groupedVerificationSource(44, "original"), "2026-11-25T00:00:00.000Z"]
      : ["pr-46", groupedVerificationSource(46, "new"), "2026-11-26T00:00:00.000Z"],
    ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24T00:00:00.000Z"],
  ];
  expect({
    states: reports.map((result) =>
      [47, 49].map((expected) => result.references?.find(({ number }) => number === expected)?.state)),
    deliveries: [...reports, checked].map((result) =>
      result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])),
  }).toEqual({
    states: [expectedStates, expectedStates],
    deliveries: [expectedDeliveries, expectedDeliveries, expectedDeliveries],
  });
});

test.each([
  ["the qualifiers by themselves", "after approval", "rehearsal"],
  ["the qualifiers beside a separate question", "after approval; was PR #45 delivered?", "rehearsal; the notes are ready. Was PR #45 delivered?"],
])("Markdown preserves prerequisites and rehearsals with %s", (_name, prerequisite, rehearsal) => {
  const body = markdownWithPendingReports(
    `- 2026-11-24: ${groupedVerificationLink(48, "confirmed")} was delivered.`,
    `- 2026-11-25: PR #46 was merged (${rehearsal}).`,
  ).replace("working | wait", `PR #49 is closed. PR #47 is open (${prerequisite}). | Inspect PR #46`);
  const observation = { kind: "pull-request", number: 47, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const reports = preparedInBothMarkdownModes(body);
  const expectedStates: ("unknown" | "closed")[] = ["unknown", "unknown", "closed"];
  const expectedDeliveries = [["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24T00:00:00.000Z"]];
  expect({
    states: reports.map((result) =>
      [46, 47, 49].map((expected) => result.references?.find(({ number }) => number === expected)?.state)),
    deliveries: [...reports, checked].map((result) =>
      result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])),
  }).toEqual({
    states: [expectedStates, expectedStates],
    deliveries: [expectedDeliveries, expectedDeliveries, expectedDeliveries],
  });
});

test.each([
  ["an evidence link by itself", "", "unmatched", true, "Source: "],
  ["a standalone Source link", "", "unmatched", true, ""],
  ["a Source link after an unrelated named verification separated by a comma", "", "unmatched", true, "PR #45 is still unverified, "],
  ["a Source link after an unrelated named verification separated by a contrast", "", "unmatched", true, "PR #45 is still unverified, but "],
  ["a Source link after an unrelated named verification separated by a dash", "", "unmatched", true, "PR #45 is still unverified — "],
  ["a separately labelled Source link after an unrelated named check", "", "unmatched", true, "PR #45 has not been verified, Source: "],
  ["a Source link after rehearsal for a different PR", "", "unmatched", true, "PR #45 was opened in rehearsal and "],
  ["an unmatched Source link after a condition on a different PR", "", "unmatched", true, "PR #45 is open only if approved, "],
  ["a Source link after an independent verification script ran in rehearsal", "", "unmatched", true, "the verification script ran in a rehearsal and "],
  ["a matching Source link after a condition on a different PR", "", "original", false, "PR #45 is open only if approved — "],
  ["a standalone Source link after an independent question", "", "unmatched", true, "Was PR #45 delivered? "],
  ["an evidence link before an independent question", "; was PR #45 delivered?", "unmatched", true, "Source: "],
  ["a matching selector before an independent question", "; was PR #45 delivered?", "original", false, "Source: "],
  ["an evidence link followed by a question and its check link",
    "; was PR #45 delivered? See [check](https://github.com/example/work/pull/46#question-check).", "unmatched", true, "Source: "],
] satisfies [string, string, string, boolean, string][])("Markdown preserves a separate Source with %s", (_name, suffix, selector, retainsRecorded, prefix) => {
  const base = "https://github.com/example/work/pull/46";
  const independent = `- 2026-11-24: ${groupedVerificationLink(48, "confirmed")} was delivered.`;
  const completion = markdownWithPendingReports(
    independent, `- 2026-11-25: PR #46 was merged (${prefix}[Source](${base}#exact-proof)${suffix}).`,
  );
  const correction = markdownWithPendingReports(
    independent,
    `- 2026-11-25: [PR #46](${base}#original) was merged.`,
    `- 2026-11-28: Correction to 2026-11-25: PR #46 was never merged (${prefix}[Source](${base}#${selector})${suffix}).`,
  );
  const independentReceipt = ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24T00:00:00.000Z"];
  const completionReceipt = ["pr-46", `${base}#exact-proof`, "2026-11-25T00:00:00.000Z"];
  const originalReceipt = ["pr-46", `${base}#original`, "2026-11-25T00:00:00.000Z"];
  const observation = { kind: "pull-request", number: 46, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: correction, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const receipts = ({ deliveries }: ReturnType<typeof prepareMarkdownReport>) =>
    deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt]);
  const expectedCompletion = [completionReceipt, independentReceipt];
  const expectedCorrection = retainsRecorded ? [originalReceipt, independentReceipt] : [independentReceipt];
  expect({
    completion: preparedInBothMarkdownModes(completion).map(receipts),
    correction: [...preparedInBothMarkdownModes(correction), checked].map(receipts),
  }).toEqual({
    completion: [expectedCompletion, expectedCompletion],
    correction: [expectedCorrection, expectedCorrection, expectedCorrection],
  });
});

test.each([
  ["an unmatched local link by itself", "[Merge evidence](https://github.com/example/work/pull/46#exact-proof)", "original", false],
  ["an unmatched local link after the question", "Was PR #45 delivered? [Merge evidence](https://github.com/example/work/pull/46#exact-proof)", "original", false],
  ["a foreign same-number link by itself", "[Source](https://github.com/example/other/pull/46#original)", "original", false],
  ["a foreign same-number link after the question", "Was PR #45 delivered? [Source](https://github.com/example/other/pull/46#original)", "original", false],
  ["a matching local link after the question", "Was PR #45 delivered? [Merge evidence](https://github.com/example/work/pull/46#original)", null, false],
  ["an unmatched selector after a question about delivery", "Was PR #46 delivered? [Merge evidence](https://github.com/example/work/pull/46#unmatched)", "original", false],
  ["an unmatched selector after a question about a different merge day", "Was PR #46 merged on 2026-11-24? [Merge evidence](https://github.com/example/work/pull/46#unmatched)", "original", false],
  ["the exact selector after a question about delivery", "Was PR #46 delivered? [Merge evidence](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["the exact selector after a question about a different merge day", "Was PR #46 merged on 2026-11-24? [Merge evidence](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["an unmatched selector sharing its URL with a different-event question",
    "Was [PR #46](https://github.com/example/work/pull/46#unmatched) delivered? [Merge evidence](https://github.com/example/work/pull/46#unmatched)", "original", false],
  ["the exact selector sharing its URL with a different-event question",
    "Was [PR #46](https://github.com/example/work/pull/46#original) delivered? [Merge evidence](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["delivery evidence sharing its URL with a delivery question",
    "Was [PR #46](https://github.com/example/work/pull/46#original) delivered? [Delivery evidence](https://github.com/example/work/pull/46#original)", "original", true],
  ["prefixed delivery evidence sharing its URL with a delivery question",
    "Was [PR #46](https://github.com/example/work/pull/46#original) delivered? Source: [Delivery evidence](https://github.com/example/work/pull/46#original)", "original", true],
  ["evidence of delivery sharing its URL with a delivery question",
    "Was [PR #46](https://github.com/example/work/pull/46#original) delivered? [Evidence of delivery](https://github.com/example/work/pull/46#original)", "original", true],
  ["prefixed merge evidence sharing its URL with a delivery question",
    "Was [PR #46](https://github.com/example/work/pull/46#original) delivered? Source: [Merge evidence](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["evidence of merge sharing its URL with a delivery question",
    "Was [PR #46](https://github.com/example/work/pull/46#original) delivered? [Evidence of merge](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["standalone delivery evidence", "[Delivery evidence](https://github.com/example/work/pull/46#original)", "original", true],
  ["standalone delivery evidence with a sole merge", "[Delivery evidence](https://github.com/example/work/pull/46#original)", "original", false],
  ["wrong-event evidence for a different PR", "[Delivery evidence](https://github.com/example/work/pull/45#original)", null, false],
  ["delivery question evidence with a sole merge",
    "Was [PR #46](https://github.com/example/work/pull/46#original) delivered? [Delivery evidence](https://github.com/example/work/pull/46#original)", "original", false],
  ["standalone merge evidence", "[Merge evidence](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["a standalone generic Source", "[Source](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["an exact Source joined to an unrelated named verification",
    "PR #45 is still unverified and Source: [PR #46](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["an unmatched Source joined to an unrelated named verification",
    "PR #45 is still unverified and Source: [PR #46](https://github.com/example/work/pull/46#unmatched)", "original", false],
  ["a foreign Source joined to an unrelated named verification",
    "PR #45 is still unverified and Source: [PR #46](https://github.com/example/other/pull/46#original)", "original", false],
  ["an exact Source with trailing context",
    "PR #45 is still unverified and Source: [PR #46](https://github.com/example/work/pull/46#original) per the release notes", "a-earlier", true],
  ["an unmatched Source with trailing context",
    "PR #45 is still unverified and Source: [PR #46](https://github.com/example/work/pull/46#unmatched) per the release notes", "original", false],
  ["a foreign Source with trailing context",
    "PR #45 is still unverified and Source: [PR #46](https://github.com/example/other/pull/46#original) per the release notes", "original", false],
  ["an independently labelled merge citation with trailing context",
    "PR #45 is still unverified and [Merge evidence](https://github.com/example/work/pull/46#unmatched) per the release notes", "original", false],
  ["both delivery and merge evidence",
    "[Delivery evidence](https://github.com/example/work/pull/46#a-earlier) and [Merge evidence](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["both delivery evidence and foreign merge evidence",
    "[Delivery evidence](https://github.com/example/work/pull/46#a-earlier) and [Merge evidence](https://github.com/example/other/pull/46#original)", "original", true],
  ["both delivery evidence and unmatched merge evidence",
    "[Delivery evidence](https://github.com/example/work/pull/46#original) and [Merge evidence](https://github.com/example/work/pull/46#unmatched)", "original", false],
] satisfies [string, string, "original" | "a-earlier" | null, boolean][])("Markdown preserves correction selector identity for %s", (_name, note, retainedAnchor, twoRecords) => {
  const body = markdownWithPendingReports(
    `- 2026-11-24: ${groupedVerificationLink(48, "confirmed")} was delivered.`,
    ...(twoRecords ? ["- 2026-11-25: [PR #46](https://github.com/example/work/pull/46#a-earlier) was merged."] : []),
    "- 2026-11-25: [PR #46](https://github.com/example/work/pull/46#original) was merged.",
    `- 2026-11-28: Correction to 2026-11-25: PR #46 was never merged (${note}).`,
  );
  const observation = { kind: "pull-request", number: 46, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const expectedDeliveries = [
    ...(retainedAnchor ? [["pr-46", `https://github.com/example/work/pull/46#${retainedAnchor}`, "2026-11-25T00:00:00.000Z"]]: []),
    ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24T00:00:00.000Z"],
  ];
  expect([...preparedInBothMarkdownModes(body), checked].map((result) =>
    result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])))
    .toEqual([expectedDeliveries, expectedDeliveries, expectedDeliveries]);
});

test.each([
  ["Merge evidence alone", "[Merge evidence](https://github.com/example/work/pull/46#original)", "original", false],
  ["Evidence of merge alone", "[Evidence of merge](https://github.com/example/work/pull/46#original)", "original", false],
  ["Delivery evidence alone", "[Delivery evidence](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["Merge and delivery evidence",
    "[Merge evidence](https://github.com/example/work/pull/46#a-earlier) and [Delivery evidence](https://github.com/example/work/pull/46#original)", "a-earlier", true],
  ["a generic Source", "[Source](https://github.com/example/work/pull/46#original)", "a-earlier", true],
] satisfies [string, string, string, boolean][])("Markdown scopes a dated delivery correction with %s", (_name, evidence, retained, twoRecords) => {
  const body = markdownWithPendingReports(
    `- 2026-11-24: ${groupedVerificationLink(48, "confirmed")} was merged.`,
    ...(twoRecords ? ["- 2026-11-25: [PR #46](https://github.com/example/work/pull/46#a-earlier) was delivered."] : []),
    "- 2026-11-25: [PR #46](https://github.com/example/work/pull/46#original) was delivered.",
    `- 2026-11-28: Correction to 2026-11-25: PR #46 was never delivered (${evidence}).`,
  );
  const expectedDeliveries = [
    ["pr-46", `https://github.com/example/work/pull/46#${retained}`, "2026-11-25T00:00:00.000Z"],
    ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24T00:00:00.000Z"],
  ];
  expect(preparedInBothMarkdownModes(body).map((result) =>
    result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])))
    .toEqual([expectedDeliveries, expectedDeliveries]);
});

test.each([
  ["the claim's PR without a question", "", true],
  ["the claim's PR beside a question", " Was PR #48 delivered?", true],
  ["a different PR without a question", "", false],
  ["a different PR beside a question", " Was PR #48 delivered?", false],
] satisfies [string, string, boolean][])("Markdown scopes a named rehearsal to %s", (_name, query, ownItem) => {
  const note = (subject: number) => `PR #${ownItem ? subject : 45} was opened in rehearsal.${query}`;
  const body = markdownWithPendingReports(
    `- 2026-11-24: ${groupedVerificationLink(48, "confirmed")} was delivered.`,
    `- 2026-11-25: PR #46 was merged (${note(46)}).`,
  ).replace("working | wait", `PR #49 is closed. PR #47 is open (${note(47)}). | Inspect PR #46`);
  const observation = { kind: "pull-request", number: 47, state: "draft" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const reports = preparedInBothMarkdownModes(body);
  const expectedStates: ("unknown" | "merged" | "open" | "closed")[] =
    ownItem ? ["unknown", "unknown", "closed"] : ["merged", "open", "closed"];
  const expectedDeliveries = [
    ...(ownItem ? [] : [["pr-46", "https://github.com/example/work/pull/46", "2026-11-25T00:00:00.000Z"]]),
    ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24T00:00:00.000Z"],
  ];
  expect({
    states: reports.map((result) =>
      [46, 47, 49].map((expected) => result.references?.find(({ number }) => number === expected)?.state)),
    deliveries: [...reports, checked].map((result) =>
      result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])),
  }).toEqual({
    states: [expectedStates, expectedStates],
    deliveries: [expectedDeliveries, expectedDeliveries, expectedDeliveries],
  });
});

test.each([
  ["the corrected date", "2026-11-25", true],
  ["the correction's note date", "2026-11-28", false],
  ["an unrelated date", "2026-11-24", false],
] satisfies [string, string, boolean][])("Markdown Reports scope a correction question naming %s", (_name, questionDate, retainsRecorded) => {
  const body = markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${groupedVerificationLink(48, "confirmed")}.`,
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44, "recorded")}.`,
    `- 2026-11-28: Correction to 2026-11-25: PR #44 was never merged, but was PR #44 merged on ${questionDate}?`,
  ).replace("working | wait", "working | inspect PR #44 and PR #48");
  const independent = ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24T00:00:00.000Z"];
  const recorded = ["pr-44", groupedVerificationSource(44, "recorded"), "2026-11-25T00:00:00.000Z"];
  const expectedDeliveries = retainsRecorded ? [recorded, independent] : [independent];
  const observed = { kind: "pull-request", number: 44, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observed],
  }, reportOptions);
  expect(checked.references).toContainEqual(observed);
  const results = [...preparedInBothMarkdownModes(body), checked];
  expect(results.map((result) => result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])))
    .toEqual([expectedDeliveries, expectedDeliveries, expectedDeliveries]);
});

test.each([
  ["the unique candidate's date", "2026-11-25", false, "recorded"],
  ["the correction's note date", "2026-11-28", false, null],
  ["a date shared by an independent delivery", "2026-11-24", false, null],
  ["a date of one of two possible candidates", "2026-11-25", true, "latest"],
] satisfies [string, string, boolean, string | null][])("Markdown Reports scope an undated correction question naming %s", (_name, questionDate, ambiguous, retained) => {
  const body = markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${groupedVerificationLink(48, "confirmed")}.`,
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44, "recorded")}.`,
    ...(ambiguous ? [`- 2026-11-26: The owner merged ${groupedVerificationLink(44, "latest")}.`] : []),
    `- 2026-11-28: Correction: PR #44 was never merged, but was PR #44 merged on ${questionDate}?`,
  );
  const expected = [
    ...(retained ? [["pr-44", groupedVerificationSource(44, retained),
      retained === "latest" ? "2026-11-26T00:00:00.000Z" : "2026-11-25T00:00:00.000Z"]] : []),
    ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24T00:00:00.000Z"],
  ];
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])).toEqual(expected);
  }
});

test.each([
  ["the corrected PR", "PR #44 remains open", "is PR #44 open?", [44, 46]],
  ["an unrelated PR", "PR #44 remains open", "is PR #46 open?", [46]],
  ["a unique pronoun antecedent", "PR #44 remains open", "is it still open?", [44, 46]],
  ["a bare confirmation tag", "PR #44 remains open", "is it not?", [44, 46]],
  ["a bare tag on a delivery denial", "PR #44 was never merged", "was it not?", [44, 46]],
  ["a unique pronoun in a confirmation request", "PR #44 remains open", "can we confirm whether it is still open?", [44, 46]],
  ["an ambiguous pronoun antecedent", "PR #44 and PR #46 remain open", "is it still open?", []],
  ["the correction's assertion day with as of", "PR #44 remains open", "is PR #44 open as of 2026-11-28?", [44, 46]],
  ["a different assertion day with as of", "PR #44 remains open", "is PR #44 open as of 2026-11-27?", [46]],
  ["outstanding confirmation of its assertion", "PR #44 remains open", "we have yet to confirm whether PR #44 is open.", [44, 46]],
  ["outstanding confirmation of another PR", "PR #44 remains open", "we have yet to confirm whether PR #46 is open.", [46]],
  ["a pending verification of its assertion", "PR #44 remains open", "verification of PR #44 is pending.", [44, 46]],
  ["a rehearsal of the correction following a verified sibling", "PR #44 remains open (PR #45 has been verified, but this correction was just a rehearsal)", "is PR #49 open?", [44, 46]],
  ["a rehearsal of the correction following a colon", "PR #44 remains open (PR #45 has been verified: this correction was just a rehearsal)", "is PR #49 open?", [44, 46]],
  ["the definite rehearsal of the correction with context", "PR #44 remains open (PR #45 has been verified, but the correction was just a rehearsal for the release)", "is PR #49 open?", [44, 46]],
  ["its own explicit unverified qualification", "PR #44 remains open (this correction remains unverified)", "is PR #49 open?", [44, 46]],
  ["its own unverified qualification following a verified sibling", "PR #44 remains open (PR #45 has been verified; this correction remains unverified)", "is PR #49 open?", [44, 46]],
  ["an explicit verification agent", "PR #44 was never merged (this correction has not been verified by the owner)", "is PR #49 open?", [44, 46]],
] satisfies [string, string, string, number[]][])("Markdown Reports scope an open-state correction with %s", (_name, correction, followUp, retained) => {
  const body = markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${groupedVerificationLink(48, "confirmed")}.`,
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44, "recorded")}.`,
    `- 2026-11-26: The owner merged ${groupedVerificationLink(46, "recorded")}.`,
    `- 2026-11-28: Correction: ${correction}, but ${followUp}`,
  ).replace("working | wait", "working | inspect PR #44 and PR #48");
  const independent = ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24T00:00:00.000Z"];
  const expectedDeliveries = [
    ...[46, 44].filter((number) => retained.includes(number)).map((number) => [
      `pr-${number}`, groupedVerificationSource(number, "recorded"),
      number === 44 ? "2026-11-25T00:00:00.000Z" : "2026-11-26T00:00:00.000Z",
    ]),
    independent,
  ];
  const observation = { kind: "pull-request", number: 44, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observation],
  }, reportOptions);
  expect(checked.references).toContainEqual(observation);
  const results = [...preparedInBothMarkdownModes(body), checked];
  expect(results.map((result) => result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt])))
    .toEqual([expectedDeliveries, expectedDeliveries, expectedDeliveries]);
});

test.each([
  ["direct assurance about the asserted PR", "open", "are we sure PR #44 is open?", "unknown"],
  ["direct assurance about a different PR", "open", "are we sure PR #45 is open?", "open"],
  ["embedded modal about the asserted PR", "open", "do we know whether PR #44 might still be open?", "unknown"],
  ["embedded modal about a different PR", "open", "do we know whether PR #45 might still be open?", "open"],
  ["direct modal about the current State", "open", "might PR #44 still be open?", "unknown"],
  ["question about future State", "open", "will PR #44 still be open?", "open"],
  ["verification with fronted whether-or-not", "closed", "can we confirm whether or not PR #44 is closed?", "unknown"],
  ["verification referring to right now", "open", "can we confirm that PR #44 is open right now?", "unknown"],
  ["verification referring to yesterday", "open", "can we confirm that PR #44 was open yesterday?", "open"],
  ["verification with an emphatic modifier", "open", "do we know if PR #44 is even open?", "unknown"],
  ["verification of a continuing State", "open", "do we know if PR #44 has remained open?", "unknown"],
  ["verification of a different PR's continuing State", "open", "do we know if PR #45 has remained open?", "open"],
  ["alternative subjects with the asserted PR", "open", "is PR #44 or PR #45 open?", "unknown"],
  ["alternative subjects with only other PRs", "open", "is PR #45 or PR #47 open?", "open"],
  ["verification on the report's observation day", "open", "can we confirm that PR #44 is open on 2026-11-28?", "unknown"],
  ["verification on a different day than the report", "open", "can we confirm that PR #44 is open on 2026-11-27?", "open"],
  ["verification as of the report's observation day", "open", "is PR #44 open as of 2026-11-28?", "unknown"],
  ["verification as of a different day", "open", "is PR #44 open as of 2026-11-27?", "open"],
] satisfies [string, "open" | "closed", string, "open" | "unknown"][])("Markdown State scopes %s", (_name, asserted, question, expected) => {
  const activity = `PR #46 is closed. PR #44 is ${asserted}, but ${question}`;
  const body = markdownWithPendingReports(
    `- 2026-11-24: The owner merged ${groupedVerificationLink(48, "confirmed")}.`,
  ).replace("working | wait", `${activity} | wait`);
  const options = { ...reportOptions, observedAt: "2026-11-28T09:30:00.000Z" };
  const observed = { kind: "pull-request", number: 44, state: "draft" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observed],
  }, options);
  expect(checked.references).toContainEqual(observed);
  for (const result of preparedInBothMarkdownModes(body, options)) {
    expect(result.references).toContainEqual({ kind: "pull-request", number: 44, state: expected });
    expect(result.references).toContainEqual({ kind: "pull-request", number: 46, state: "closed" });
    expect(result.references).toContainEqual({ kind: "pull-request", number: 48, state: "merged" });
    expect(result.deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)])).toEqual([
      ["pr-48", groupedVerificationSource(48, "confirmed"), "2026-11-24"],
    ]);
  }
});

test.each([
  ["alternative with omitted copula", "is PR #44 open or PR #46 closed?"],
  ["alternative with repeated copula", "is PR #44 open or is PR #46 closed?"],
  ["conjunction with shared copula", "is PR #44 open and PR #46 closed?"],
  ["conjunction with repeated copula", "is PR #44 open and is PR #46 closed?"],
  ["conjunction with do-support", "is PR #44 open and does PR #46 remain closed?"],
])("Markdown scopes both State predicates and keeps a checked observation for %s", (_name, question) => {
  const activity = `PR #44 is open and PR #46 is closed, but ${question}`;
  const body = markdown.replace("working | wait", `${activity} | wait`);
  const reports = preparedInBothMarkdownModes(body);
  const observed = { kind: "pull-request", number: 46, state: "merged" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [observed],
  }, reportOptions);
  const openClaim = { kind: "pull-request", number: 44, state: "unknown" } as const;
  const closedClaim = { kind: "pull-request", number: 46, state: "unknown" } as const;
  expect({
    fallback: reports.map((result) => result.references?.filter(({ number }) => number === 44 || number === 46)),
    activity: reports.map((result) => result.sessions[0].activity),
    checked: checked.references?.filter(({ number }) => number === 44 || number === 46),
  }).toEqual({
    fallback: [[openClaim, closedClaim], [openClaim, closedClaim]],
    activity: [activity, activity],
    checked: [openClaim, observed],
  });
});

test("Markdown preserves a confirmed sibling and observed State beside a question about a grouped claim", () => {
  const activity = "PR #44 and PR #46 are open, but can you confirm PR #44 is open?";
  const state = markdown.replace("working | wait", `${activity} | wait`);
  const subject = groupedVerificationLink(44, "grouped");
  const sibling = groupedVerificationLink(46, "grouped");
  const delivery = markdownWithPendingReports(
    `- 2026-11-25: The owner merged ${subject} and ${sibling}, but can you confirm PR #44 was merged?`,
  );
  const fallbackStates = [
    { kind: "pull-request", number: 44, state: "unknown" },
    { kind: "pull-request", number: 46, state: "open" },
  ] as const;
  const observedState = { kind: "pull-request", number: 44, state: "closed" } as const;
  const checked = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: state, references: [observedState],
  }, reportOptions);
  expect({
    state: preparedInBothMarkdownModes(state).map(({ references }) =>
      references?.filter(({ number }) => number === 44 || number === 46)),
    delivery: preparedInBothMarkdownModes(delivery).map(({ deliveries }) =>
      deliveries.map(({ id, source, recordedAt }) => [id, source, recordedAt.slice(0, 10)])),
    checked: checked.references?.filter(({ number }) => number === 44 || number === 46),
  }).toEqual({
    state: [[...fallbackStates], [...fallbackStates]],
    delivery: [
      [["pr-46", groupedVerificationSource(46, "grouped"), "2026-11-25"]],
      [["pr-46", groupedVerificationSource(46, "grouped"), "2026-11-25"]],
    ],
    checked: [observedState, fallbackStates[1]],
  });
});

const stateSubject = "[PR #51](https://github.com/example/work/pull/51#state)";
const stateSource = "[Source](https://github.com/example/work/pull/51#inline_(51):exact)";
const pendingBeforeSource = `${filedReportNotes}, and independent verification of PR #51 is pending ${stateSource}.`;

test.each([
  ["ordinary follow-up", 50, "PR #50", filedReportNotes +
    ", and independent verification of PR #50 is pending and the maintainer logged the follow-up.", "unknown"],
  ["inline Source", 51, "PR #51", pendingBeforeSource, "unknown"],
  ["question about another PR", 52, "PR #52", filedReportNotes +
    ", and independent verification of PR #52 is pending, but was PR #45 merged?", "unknown"],
  ["genuine pending question", 53, "PR #53", ", but is independent verification of PR #53 pending?", "open"],
  ["same-number foreign PR", 51, stateSubject, filedReportNotes +
    `, and independent verification of [PR #51](https://github.com/example/other/pull/51#foreign) is pending ${stateSource}.`, "open"],
  ["same-number issue", 51, stateSubject, filedReportNotes +
    `, and independent verification of issue #51 is pending ${stateSource}.`, "open"],
  ["when question about another PR", 52, "PR #52", filedReportNotes +
    ", and independent verification of PR #52 is pending, but when was PR #45 merged?", "unknown"],
  ["genuine declarative pending question", 53, "PR #53",
    ", but independent verification of PR #53 is pending?", "open"],
  ["a separate note subject and timing", 50, "PR #50", filedReportNotes +
    ", and independent verification of PR #50 is pending and QA logged the follow-up after the review.", "unknown"],
  ["unpunctuated contrast", 50, "PR #50", filedReportNotes +
    ", and independent verification of PR #50 is pending but the notes went out on time.", "unknown"],
  ["why question about another PR", 52, "PR #52", filedReportNotes +
    ", and independent verification of PR #52 is pending, but why was PR #45 merged?", "unknown"],
  ["issue State question", 53, "PR #53", ", and is issue #45 closed?", "open"],
  ["draft PR question", 53, "PR #53", ", and is PR #45 draft?", "open"],
] satisfies [string, number, string, string, "unknown" | "open"][])("Markdown State retains typed pending metadata before link projection for %s", (_name, number, subject, tail, state) => {
  const activity = `${subject} is open${tail}`;
  const body = markdown.replace("working | wait", `${activity} | wait`);
  for (const result of preparedInBothMarkdownModes(body)) {
    expect(result.references).toContainEqual({ kind: "pull-request", number, state });
    expect(result.sessions[0].activity).toBe(activity);
  }
});

test("Markdown State pending metadata preserves the checked state facet and a factual sibling", () => {
  const activity = `PR #51 and PR #45 are open${pendingBeforeSource}`;
  const body = markdown.replace("working | wait", `${activity} | wait`);
  const checkedReference = { kind: "pull-request", number: 51, state: "closed" } as const;
  const report = prepareObservedMarkdownReport({
    repository: descriptiveCompletionRepo, markdown: body, references: [checkedReference],
  }, reportOptions);
  expect(report.references).toContainEqual(checkedReference);
  expect(report.references).toContainEqual({ kind: "pull-request", number: 45, state: "open" });
  expect(report.sessions[0].activity).toBe(activity);
});

function assertVerificationTailScope(tail: string, confirmed: number[], connector = " and ") {
  const numbers = [44, 45, 46];
  const links = (anchor: string) => numbers.map((number) => groupedVerificationLink(number, anchor)).join(connector);
  const withReports = (rows: string[]) => markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    ["## Reports", ...rows, "", "## Owner decisions"].join("\n"));
  const checkedReference = { kind: "pull-request", number: 44, state: "closed" };
  const activity = `${links("state")} are open${tail}.`;
  const stateReport = prepareLinkedAssertion(markdown.replace("working | wait", `${activity} | wait`), [checkedReference]);
  const delivery = prepareLinkedAssertion(withReports([`- 2026-11-25: The owner merged ${links("z")}${tail}.`]), [checkedReference]);
  const correction = prepareLinkedAssertion(withReports([
    `- 2026-11-25: The owner merged ${links("a")}.`,
    `- 2026-11-25: The owner merged ${links("z")}.`,
    `- 2026-11-28: Correction to 2026-11-25: ${links("z")} were never merged${tail}.`,
  ]));
  for (const result of [stateReport.plain, stateReport.observed]) {
    for (const number of numbers) expect(result.references).toContainEqual({ kind: "pull-request", number,
      state: confirmed.includes(number) ? "open" : "unknown" });
    expect(result.sessions[0].activity).toBe(activity);
  }
  expect(stateReport.checked.references).toContainEqual(checkedReference);
  expect(delivery.checked.references).toContainEqual(checkedReference);
  for (const result of [delivery.plain, delivery.observed, delivery.checked]) {
    expect(result.deliveries.map(({ id, source }: { id: string; source?: string }) => [id, source]).sort()).toEqual(
      confirmed.map((number) => [`pr-${number}`, groupedVerificationSource(number, "z")]));
  }
  for (const result of [correction.plain, correction.observed]) {
    for (const number of numbers) expect(result.deliveries.find(({ id }: { id: string }) => id === `pr-${number}`)?.source)
      .toBe(groupedVerificationSource(number, confirmed.includes(number) ? "a" : "z"));
  }
}

test("Markdown code-span padding does not change exact replies in either reader", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    '  A: Run the tests. Reply in "Owner": ' + "\x60\x60 \x60go  test\x60 \x60\x60.",
    '  B: Park the work. Reply in "Owner": " park  it ".',
  ].join("\n"));
  const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  const legacyBody = body.replace(/^- \*\*Cookie wait [^\n]+\n/m, "");
  const legacy = readMarkdownLedger({ title: "Mac status", body: legacyBody, updatedAt: observedAt }, "mac", ledgerUrl);
  for (const question of [report.questions[2], legacy.asks?.find(({ title }) => title === "Which next step?")]) {
    expect(question).toMatchObject({ channel: "Owner", options: [{ reply: "\x60go  test\x60" }, { reply: " park  it " }] });
  }
});

test("qualified State assertions use their same-repository Markdown destination", () => {
  const args = ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const body = markdown.replace("working | wait",
    "[PR #163](https://github.com/example/work/pull/163) is open. PR #164 is open. " +
    "PR #165 is open. [PR #165](https://github.com/example/other/pull/165) is closed. | wait");
  const report = prepared(body, args);
  expect(report.references).toEqual(expect.arrayContaining([163, 164, 165].map((number) =>
    ({ kind: "pull-request", number, state: "open" }))));
});

test("invalid history bounds identify the field without echoing report contents", () => {
  const input = reportInput();
  for (const data of [
    { ...input, historyCoverage: "complete", historyRange: { start: "private-fixture-value" } },
    { ...input, historyRange: { start: observedAt, end: input.historyRange.end } },
  ]) {
    const result = run(data);
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({ reason: "invalid_report", field: "historyRange" });
    expect(result.stdout.toString() + result.stderr.toString()).not.toContain("private-fixture-value");
  }
});

test("descriptive PR subjects, dated denials, and staging-only state retain distinct evidence", () => {
  const body = markdown.replace("working | wait",
    "PR #41 is open. PR #43 is open only in the staging rehearsal. PR #44 is closed. | wait")
    .replace(/## Reports[\s\S]*?## Owner decisions/,
      "## Reports\n- 2026-11-26: The owner merged [Dashboard proof](https://github.com/example/work/pull/42).\n" +
      "- 2026-11-26: [Different repository](https://github.com/example/other/pull/45) was merged.\n" +
      "- 2026-11-27: PR #41 was merged.\n- 2026-11-28: PR #41 was delivered.\n" +
      "- 2026-11-29: Correction: PR #41 has not been merged.\n\n## Owner decisions");
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const report = prepared(body, ["--markdown", ...args]);
  expect(report.deliveries.map(({ title }: { title: string }) => title)).toEqual(["PR #41 delivered", "PR #42 merged"]);
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 41, state: "open" }, { kind: "pull-request", number: 42, state: "merged" },
    { kind: "pull-request", number: 43, state: "unknown" }, { kind: "pull-request", number: 44, state: "closed" },
  ]));
  const verified = { kind: "pull-request", number: 43, state: "draft" };
  const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [verified] },
    ["--markdown-observations", ...args]);
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toContainEqual(verified);
});

test("nested and bold lettered choices preserve authorization and quoted reply text", () => {
  for (const [first, second] of [["**A:**", "**B:**"], ["- A:", "- B:"]]) {
    const indent = "    ";
    const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
      "**Which next step?** Choose the next action.",
      `  ${first} Publish the note.`,
      `${indent}Authorization: Update docs.`,
      indent + String.raw`Reply in "Worker": "say \"ship\"  now".`,
      `  ${second} Park the work.`,
      `${indent}Authorization: Keep the branch.`,
      indent + 'Reply in "Orchestrator": ' + "`yes",
      indent + "later`.",
    ].join("\n"));
    const args = ["--workspace", "local", "--workstream", "mac",
      "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
    const report = prepared(body, ["--markdown", ...args]);
    const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [] },
      ["--markdown-observations", ...args]);
    expect(observed.questions).toEqual(report.questions);
    expect(report.questions[2].options).toMatchObject([
      { label: "A", authorization: "Update docs", reply: 'say "ship"  now', replyChannel: "Worker" },
      { label: "B", authorization: "Keep the branch", reply: "yes later", replyChannel: "Orchestrator" },
    ]);
  }
});

test("archive markers after a state are explicit and future archive plans remain visible", () => {
  const body = markdown.replace("working | wait", "stopped; archived on Saturday | wait")
    .replace("done | inspect history", "stopped; will be archived later | inspect history");
  const report = prepared(body, ["--markdown", "--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt]);
  expect(report.sessions[0]).toMatchObject({ archived: true, state: "done" });
  expect(report.sessions[1].archived).toBeUndefined();
});

test("conflicting ledger fallbacks stay unknown regardless of row order", () => {
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  for (const [first, second] of [["open", "closed"], ["closed", "open"]]) {
    const body = markdown.replace("working | wait", `PR #41 is ${first}. PR #24 is open. | wait`)
      .replace("done | inspect history", `PR #41 is ${second}. | inspect history`);
    const report = prepared(body, ["--markdown", ...args]);
    expect(report.references).toEqual(expect.arrayContaining([24, 41].map((number) =>
      ({ kind: "pull-request", number, state: "unknown" }))));
    expect(report.deliveries).toEqual(expect.arrayContaining([expect.objectContaining({ title: "PR #24 merged" })]));
    const checkedState = { kind: "pull-request", number: 41, state: "closed" };
    const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [checkedState] },
      ["--markdown-observations", ...args]);
    expect(observed.references).toContainEqual(checkedState);
  }
});

test("overlong Markdown choice effects and replies fail without truncating their meaning", () => {
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const cases = [
    ["detail", "  A: " + "Keep the branch. ".repeat(35) + "Do not merge."],
    ["reply", '  A: Keep the branch. Reply in "Worker": "' + "x".repeat(501) + '".'],
  ];
  for (const [field, option] of cases) {
    const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".',
      "**Which next step?** Choose the next action.\n" + option);
    for (const result of [run(body, ["--markdown", ...args]), run({
      repository: "https://github.com/example/work", markdown: body, references: [],
    }, ["--markdown-observations", ...args])]) {
      expect(result.exitCode).toBe(2);
      expect(JSON.parse(result.stdout.toString())).toMatchObject({
        status: "refused", reason: "invalid_report", field: "questions.2.options.0." + field,
      });
    }
  }
});

test("dated staging corrections and planned or rehearsal-only states remain scoped", () => {
  const body = markdown.replace("working | wait",
    "Draft PR #42 will open tomorrow. PR #43 is merged in yesterday’s staging rehearsal. PR #44 is open. | wait")
    .replace("PR #20 merged.", "PR #42 was merged. PR #42 was delivered.")
    .replace("PR #24 merged.", "Correction: PR #42 was only merged in a staging rehearsal.");
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const report = prepared(body, ["--markdown", ...args]);
  expect(report.deliveries).toMatchObject([{ title: "PR #42 delivered" }]);
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 42, state: "unknown" }, { kind: "pull-request", number: 43, state: "unknown" },
    { kind: "pull-request", number: 44, state: "open" },
  ]));
  const verified = { kind: "pull-request", number: 43, state: "closed" };
  const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [verified] },
    ["--markdown-observations", ...args]);
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toContainEqual(verified);
});

test("ambiguous forge kinds leave shorthand unresolved in either order", () => {
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  for (const [first, second] of [["PR", "Issue"], ["Issue", "PR"]]) {
    const body = markdown.replace("working | wait", `${first} #42 is open. ${second} #42 is open. | Inspect #42`);
    const report = prepared(body, ["--markdown", ...args]);
    expect(report.references.some(({ number }: { number: number }) => number === 42)).toBe(false);
    expect(report.sessions[0].next).toBe("Inspect #42");
    const verified = { kind: "pull-request", number: 42, state: "open" };
    const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [verified] },
      ["--markdown-observations", ...args]);
    expect(observed.references).toContainEqual(verified);
  }
});

test("aligned choice replies and distinct question-wide replies keep their destinations in order", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    "  A: Ship it.",
    '  Reply in "Worker": "ship  it".',
    "  B: Hold it.",
    '  Reply in "Orchestrator": "hold it".',
    "",
    '  Reply in "Worker": "ship  it".',
    '  Reply in "Owner": "ship  it".',
    '  Reply in "Owner": "ship  it".',
    '  Reply in "Owner": "notify owner".',
    '  Reply in "Worker": "notify worker".',
  ].join("\n"));
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [] },
    ["--markdown-observations", ...args]);
  expect(observed.questions).toEqual(report.questions);
  expect(report.questions[2]).toMatchObject({ channel: null, options: [
    { label: "A", reply: "ship  it", replyChannel: "Worker" },
    { label: "B", reply: "hold it", replyChannel: "Orchestrator" },
    { label: "Reply recorded in the ledger", reply: "ship  it", replyChannel: "Owner" },
    { label: "Reply recorded in the ledger", reply: "notify owner", replyChannel: "Owner" },
    { label: "Reply recorded in the ledger", reply: "notify worker", replyChannel: "Worker" },
  ] });
});

test("the first distinct question-wide reply fills a recommendation without hiding later replies", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    "  A: Ship it.",
    "  B: Hold it.",
    "  Recommendation: A.",
    '  Reply in "Worker": "ship  it".',
    '  Reply in "Worker": "ship  it".',
    '  Reply in "Owner": "ship  it".',
    '  Reply in "Owner": "notify owner".',
  ].join("\n"));
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [] },
    ["--markdown-observations", ...args]);
  expect(observed.questions).toEqual(report.questions);
  expect(report.questions[2]).toMatchObject({ channel: null, options: [
    { label: "A", recommended: true, reply: "ship  it", replyChannel: "Worker" },
    { label: "B" },
    { label: "Reply recorded in the ledger", reply: "ship  it", replyChannel: "Owner" },
    { label: "Reply recorded in the ledger", reply: "notify owner", replyChannel: "Owner" },
  ] });
  expect(report.questions[2].options[1].reply).toBeUndefined();
});

test("overlong Markdown destinations fail before choosing a common channel", () => {
  const body = markdown.replace('**Which next step?** Reply in "Worker": "continue".', [
    "**Which next step?** Choose the next action.",
    "  A: Ship it.",
    '  Reply in "' + "x".repeat(501) + '": "ship".',
    "  B: Hold it.",
    '  Reply in "Orchestrator": "hold".',
  ].join("\n"));
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  for (const result of [run(body, ["--markdown", ...args]), run({
    repository: "https://github.com/example/work", markdown: body, references: [],
  }, ["--markdown-observations", ...args])]) {
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({
      status: "refused", reason: "invalid_report", field: "questions.2.options.0.replyChannel",
    });
  }
});

test("typed preparation identifies a malformed reference repository", () => {
  const result = run({ ...reportInput(), referenceRepository: "https://github.com/example/work/issues/179" });
  expect(result.exitCode).toBe(2);
  expect(JSON.parse(result.stdout.toString())).toMatchObject({
    status: "refused", reason: "invalid_report", field: "referenceRepository",
  });
});

test("a trailing simulation clause, rehearsal state and nonexistent draft establish no completion", () => {
  const body = markdown.replace("working | wait",
    "PR #42 is merged during the staging rehearsal. Draft PR #43 does not exist yet. Draft PR #44. | wait")
    .replace("PR #20 merged.", "The owner merged PR #42, but the merge was only simulated.");
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [] },
    ["--markdown-observations", ...args]);
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
  expect(report.deliveries).toMatchObject([{ title: "PR #24 merged" }]);
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 42, state: "unknown" }, { kind: "pull-request", number: 43, state: "unknown" },
    { kind: "pull-request", number: 44, state: "draft" },
  ]));
});

test("an explicit local PR link keeps its kind and state despite conflicting shorthand", () => {
  const body = markdown.replace("| #163 Cookie wait", "| #42 Release")
    .replace("working | wait", "[Release](https://github.com/example/work/pull/42) is open. | Check whether issue #42 should be closed.");
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const report = prepared(body, ["--markdown", ...args]);
  const pr = { kind: "pull-request", number: 42, state: "open" };
  expect(report.references).toContainEqual(pr);
  expect(report.sessions[0].reference).toEqual(pr);
  expect(report.sessions[0].activity).toContain("https://github.com/example/work/pull/42");
  const checkedState = { kind: "pull-request", number: 42, state: "closed" };
  const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [checkedState] },
    ["--markdown-observations", ...args]);
  expect(observed.sessions[0].reference).toEqual(checkedState);
});

test("completed follow-up work preserves a merge and simulated delivery retracts its own event", () => {
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n- 2026-11-26: The owner merged PR #41 and ran smoke tests. " +
    "[Source](https://github.com/example/work/pull/41#verified).\n" +
    "- 2026-11-27: PR #42 was merged. PR #42 was delivered to the workstream, but the delivery was only simulated.\n" +
    "- 2026-11-28: The owner merged PR #43 and ran smoke tests if approved.\n" +
    "- 2026-11-29: PR #45 was merged. Did PR #46 merge? [Source](https://github.com/example/other/pull/46).\n\n## Owner decisions");
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [] },
    ["--markdown-observations", ...args]);
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(report.deliveries).toMatchObject([
    { title: "PR #45 merged", source: "https://github.com/example/work/pull/45" },
    { title: "PR #42 merged" },
    { title: "PR #41 merged", source: "https://github.com/example/work/pull/41#verified" },
  ]);
});

test("merge prerequisites and independent verification have separate scope in both Markdown inputs", () => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const conditions = ["if the upload succeeds", "unless the upload fails", "when the checks finish",
    "once review completes", "provided the upload succeeds", "only after the upload succeeds"];
  const reports = [
    "- 2026-11-30: The owner merged PR #40 and verified when the checks finished. " +
      `[Source](${repository}/pull/40#verified).`,
    "- 2026-11-30: The owner merged PR #41 after the checks passed.",
    "- 2026-11-30: After the checks passed, the owner merged PR #42.",
    ...conditions.flatMap((condition, index) => [
      `- 2026-11-30: The owner merged PR #${50 + index} ${condition}.`,
      `- 2026-11-30: ${condition}, the owner merged PR #${60 + index}.`,
    ]),
    "- 2026-11-30: The owner merged PR #66 (only after the upload succeeds) and verified when the checks finished.",
  ];
  const conditional = [...conditions.flatMap((_, index) => [50 + index, 60 + index]), 66];
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    "## Reports\n" + reports.join("\n") + "\n\n## Owner decisions")
    .replace("working | wait", "working | Inspect " + conditional.map((number) => `PR #${number}`).join(", "));
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
  expect(report.deliveries).toMatchObject([
    { title: "PR #40 merged", source: repository + "/pull/40#verified" },
    { title: "PR #41 merged" },
    { title: "PR #42 merged" },
  ]);
  expect(report.references).toEqual(expect.arrayContaining(conditional.map((number) =>
    ({ kind: "pull-request", number, state: "unknown" }))));
  expect(report.references).toContainEqual({ kind: "pull-request", number: 40, state: "merged" });
});

test.each([
  ["independent verification with no object", "The owner merged PR #42 and verified when the checks finished.", true],
  ["independent verification with an object", "The owner merged PR #42 and verified the result when the checks finished.", true],
  ["verification with a pronoun", "The owner merged PR #42 and verified it once the checks finished.", true],
  ["verification with a named object", "The owner merged PR #42 and verified CI only after checks passed.", true],
  ["independent verification after a comma", "The owner merged PR #42, and verified the resulting build when the checks finished.", true],
  ["completed merge prerequisite", "The owner merged PR #42 after checks passed.", true],
  ["named completed CI prerequisite", "The owner merged PR #42 after CI passed.", true],
  ["completed GitHub checks", "The owner merged PR #42 after GitHub checks passed.", true],
  ["completed comma-separated check list", "The owner merged PR #42 after CI, smoke tests, and type checks passed.", true],
  ["separate completed check results", "The owner merged PR #42 after CI passed and smoke tests succeeded.", true],
  ["comma-separated completed results", "The owner merged PR #42 after CI passed, smoke tests succeeded, and type checks passed.", true],
  ["mixed shared and separate predicates", "The owner merged PR #42 after CI passed and smoke tests and type checks succeeded.", true],
  ["completed leading results", "After CI passed, smoke tests succeeded, and type checks passed, the owner merged PR #42.", true],
  ["past-perfect completed check", "After CI had passed, the owner merged PR #42.", true],
  ["past-perfect completed checks", "The owner merged PR #42 after CI had passed and smoke tests had succeeded.", true],
  ["past-perfect checklist with a pending check", "The owner merged PR #42 after CI had passed and smoke tests had yet to pass.", false],
  ["past-perfect negative check", "After CI had not passed, the owner merged PR #42.", false],
  ["mixed trailing results", "The owner merged PR #42 after CI passed and smoke tests are pending.", false],
  ["mixed leading results", "After CI passed, smoke tests are pending, the owner merged PR #42.", false],
  ["completed unpunctuated final conjunction", "PR #42 was merged after CI, smoke tests and GitHub Actions succeeded.", true],
  ["completed leading check list", "After CI, smoke tests, and GitHub status checks passed, the owner merged PR #42.", true],
  ["named completed build prerequisite", "The owner merged PR #42 after the macOS build succeeded.", true],
  ["coordinated completed checks", "The owner merged PR #42 after CI and smoke tests passed.", true],
  ["pending CI prerequisite", "The owner merged PR #42 after CI passes.", false],
  ["pending leading check list", "After CI, smoke tests and type checks pass, the owner merged PR #42.", false],
  ["pending trailing check list", "The owner merged PR #42 after CI, smoke tests and type checks pass.", false],
  ["conditional despite completed check list", "After CI, smoke tests and type checks passed, the owner merged PR #42 if approved.", false],
  ["conditional completed checks", "The owner merged PR #42 after CI passed if approved.", false],
  ["unchecked reported merge", "The owner merged PR #42 (reported, not checked).", false],
  ["merge with timed uncertainty", "The owner merged PR #42 (unverified as of this morning).", false],
  ["merge with uncertainty at a clock time", "The owner merged PR #42 (PR #42: unverified at 09:00).", false],
  ["merge with shared uncertainty listing its subject second", "PR #42 merged (PR #43 and PR #42: unverified).", false],
  ["merge with shared uncertainty listing its subject first", "PR #42 merged (PR #42 and PR #43: unverified).", false],
  ["merge with note evidence uncertainty", "The owner merged PR #42 (unconfirmed from the owner’s note).", false],
  ["merge with uncertainty and a reason", "The owner merged PR #42 (unverified because the check failed).", false],
  ["merge with uncertainty until a check finishes", "The owner merged PR #42 (unverified until the check finishes).", false],
  ["merge with uncertainty due to a failed check", "The owner merged PR #42 (unverified due to the failed check).", false],
  ["merge with an as long as prerequisite", "As long as approval is pending, the owner merged PR #42.", false],
  ["merge with uncertainty explicitly scoped to another PR", "The owner merged PR #42 (PR #43: unverified).", true],
  ["merge with a foreign same-number uncertainty note", "The owner merged PR #42 ([PR #42](https://github.com/example/other/pull/42): unverified).", true],
  ["merge with a comma-delimited foreign uncertainty note", "The owner merged PR #42 ([PR #42](https://github.com/example/other/pull/42), unverified).", true],
  ["merge with a foreign primary citation", "The owner merged [PR #42](https://github.com/example/other/pull/42) (PR #43: unverified).", false],
  ["merge with uncertainty explicitly scoped to its own PR", "The owner merged PR #42 (PR #42: unverified as of yesterday).", false],
  ["named approval attached to merge", "The owner merged PR #42 (pending owner confirmation).", false],
  ["named approval before merge", "Pending owner confirmation, the owner merged PR #42.", false],
  ["coordinated verification objects", "The owner merged PR #42 and verified the build and smoke test when CI finished.", true],
  ["verification object list", "The owner merged PR #42 and verified the build, integration tests, and CI when checks finished.", true],
  ["verification coordinates separate verbs", "The owner merged PR #42 and verified the build and ran smoke tests when CI finished.", false],
  ["verification adds a separate assertion", "The owner merged PR #42 and verified the result but the smoke test passed when CI finished.", false],
  ["assumed merge followed by verification", "The owner merged PR #42 (assuming the upload succeeds) and verified the build and smoke test when CI finished.", false],
  ["leading shared condition", "If review approves, the owner merged PR #42 and verified the result when checks finished.", false],
  ["condition before verification", "The owner merged PR #42 if review approves and verified the result when checks finished.", false],
  ["merge annotation condition", "The owner merged PR #42 (if review approves) and verified the result when checks finished.", false],
  ["ambiguous trailing condition", "The owner merged PR #42 and verified the result if review approves.", false],
  ["coordinated follow-up condition", "The owner merged PR #42 and verified the result and ran smoke tests when checks finish.", false],
])("Markdown merge qualification: %s", (_name, wording, isMerge) => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const url = `${repository}/pull/42#verified`;
  const cited = /\band verified\b/.test(wording);
  const body = markdown.replace("PR #20 merged.", cited ? `${wording} [Source](${url}).` : wording)
    .replace("working | wait", "working | Inspect PR #42");
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  expect(report.deliveries.filter(({ id }: { id: string }) => id === "pr-42")).toMatchObject(isMerge
    ? [{ title: "PR #42 merged", source: cited ? url : `${repository}/pull/42` }] : []);
  expect(report.references).toContainEqual({ kind: "pull-request", number: 42, state: isMerge ? "merged" : "unknown" });
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
});

const verificationMergeSource = "https://github.com/example/work/pull/44#proof_(44):exact";
const verificationSiblingSource = "https://github.com/example/work/pull/46#proof_(46):exact";
const mergeLinkUnderVerification = `[PR #44](${verificationMergeSource})`;
const verificationSiblingLink = `[PR #46](${verificationSiblingSource})`;

test.each([
  ["a separate check after a comma", `The owner merged ${mergeLinkUnderVerification}, and independent verification of PR #45 is pending.`, true],
  ["a separate check after a semicolon", `The owner merged ${mergeLinkUnderVerification}; independent verification of PR #45 is pending.`, true],
  ["an independent check without a comma", `The owner merged ${mergeLinkUnderVerification} and independent verification for PR #45 is pending.`, true],
  ["a separate check with its own evidence", `The owner merged ${mergeLinkUnderVerification}, and independent verification of [PR #45](https://github.com/example/work/pull/45#different) is pending.`, true],
  ["a separate check after a grouped merge", `The owner merged ${mergeLinkUnderVerification} and ${verificationSiblingLink}, and independent verification of PR #45 is pending.`, true],
  ["a pending check names the merged PR", `The owner merged ${mergeLinkUnderVerification}, and independent verification of PR #44 is pending.`, false],
  ["a shared check has no independent target", `The owner merged ${mergeLinkUnderVerification}, and independent verification is pending.`, false],
  ["the merge itself is conditional", `The owner merged ${mergeLinkUnderVerification} if approved, and independent verification of PR #45 is pending.`, false],
  ["the check is a prerequisite of the merge", `The owner merged ${mergeLinkUnderVerification} only after independent verification of PR #45 is complete.`, false],
])("Markdown dated merge keeps pending verification scoped for %s", (_name, text, merged) => {
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-27: The owner merged ${verificationSiblingLink}.`,
    `- 2026-11-29: ${text}`, "", "## Owner decisions",
  ].join("\n"));
  const checkedReference = { kind: "pull-request", number: 44, state: "closed" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed, checked]) {
    expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-44")?.source)
      .toBe(merged ? verificationMergeSource : undefined);
    expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-46")?.source).toBe(verificationSiblingSource);
  }
  for (const result of [plain, observed]) {
    expect(result.references.find(({ number }: { number: number }) => number === 44)?.state).toBe(merged ? "merged" : undefined);
    expect(result.references.some(({ number, state }: { number: number; state: string }) => number === 45 && state !== "unknown")).toBe(false);
  }
  expect(checked.references).toContainEqual(checkedReference);
});

const groupedVerificationSource = (number: number, anchor = "proof") =>
  `https://github.com/example/work/pull/${number}#${anchor}_(${number}):exact`;
const groupedVerificationLink = (number: number, anchor?: string) => `[PR #${number}](${groupedVerificationSource(number, anchor)})`;

test.each([
  ["pending second item", "of PR #45 is pending", [44]],
  ["pending first item", "of PR #44 is pending", [45]],
  ["pending both items", "of both PR #44 and PR #45 is pending", []],
  ["pending separate item", "of PR #46 is pending", [44, 45]],
  ["unnamed pending verification", "is pending", []],
])("Markdown grouped verification keeps only affirmed merge items for %s", (_name, pending, confirmed) => {
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44)} and ${groupedVerificationLink(45)}, and independent verification ${pending}.`,
    "", "## Owner decisions",
  ].join("\n"));
  const checkedReference = { kind: "pull-request", number: 44, state: "closed" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed, checked]) {
    expect(result.deliveries.map(({ id, source }: { id: string; source?: string }) => [id, source]).sort()).toEqual(
      confirmed.map((number) => [`pr-${number}`, groupedVerificationSource(number)]));
  }
  for (const result of [plain, observed]) {
    expect(result.references.filter(({ state }: { state: string }) => state === "merged").map(({ number }: { number: number }) => number).sort())
      .toEqual(confirmed);
  }
  expect(checked.references).toContainEqual(checkedReference);
});

test.each([
  ["pending first correction", "PR #44", "", ["z", "a"]],
  ["pending second correction", "PR #45", "", ["a", "z"]],
  ["pending separate item", "PR #46", "", ["a", "a"]],
  ["pending item remains scoped across a follow-up", "PR #44", "; PR #44 is still open", ["z", "a"]],
  ["pending item remains scoped across a coordinated follow-up", "PR #44", ", and PR #44 is still open", ["z", "a"]],
])("Markdown grouped verification keeps dated selectors exact for %s", (_name, pending, followUp, anchors) => {
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44, "a")} and ${groupedVerificationLink(45, "a")}.`,
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44, "z")} and ${groupedVerificationLink(45, "z")}.`,
    `- 2026-11-28: Correction to 2026-11-25: ${groupedVerificationLink(44, "z")} and ${groupedVerificationLink(45, "z")} were never merged, and independent verification of ${pending} is pending${followUp}.`,
    "", "## Owner decisions",
  ].join("\n"));
  const checkedReference = { kind: "pull-request", number: 44, state: "closed" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed, checked]) {
    for (const [index, number] of [44, 45].entries()) {
      expect(result.deliveries.find(({ id }: { id: string }) => id === `pr-${number}`)?.source)
        .toBe(groupedVerificationSource(number, anchors[index]));
    }
  }
  expect(checked.references).toContainEqual(checkedReference);
});

test.each([
  ["the owner delivered one PR", `The owner delivered ${groupedVerificationLink(44)}`, "PR #45", [44]],
  ["the owner delivered multiple PRs", `The owner delivered ${groupedVerificationLink(44)} and ${groupedVerificationLink(45)}`, "PR #45", [44]],
  ["a PR was delivered", `${groupedVerificationLink(44)} was delivered`, "PR #45", [44]],
  ["two PRs were delivered", `${groupedVerificationLink(44)} and ${groupedVerificationLink(45)} were delivered`, "PR #44", [45]],
  ["the delivered PR is still pending", `${groupedVerificationLink(44)} was delivered`, "PR #44", []],
  ["the delivery itself is conditional", `${groupedVerificationLink(44)} was delivered if verified`, "PR #45", []],
])("Markdown scopes pending verification of recorded deliveries when %s", (_name, text, pending, confirmed) => {
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-25: ${text}, and independent verification of ${pending} is pending.`, "", "## Owner decisions",
  ].join("\n"));
  const checkedReference = { kind: "pull-request", number: 44, state: "closed" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed, checked]) {
    expect(result.deliveries).toMatchObject(confirmed.map((number) => ({
      id: `pr-${number}`, title: `PR #${number} delivered`, source: groupedVerificationSource(number),
      recordedAt: "2026-11-25T00:00:00.000Z", recordedPrecision: "day",
    })));
  }
  expect(checked.references).toContainEqual(checkedReference);
});

test.each([
  ["the same PR number belongs to another repository",
    "[PR #44](https://github.com/example/other/pull/44#foreign)", [44, 45]],
  ["a foreign PR label misstates its number",
    "[PR #44](https://github.com/example/other/pull/42#foreign)", [44, 45]],
  ["the same number belongs to a local issue",
    "[PR #44](https://github.com/example/work/issues/44#issue)", [44, 45]],
  ["a local PR link omits the number from its label",
    "[check the exact PR](https://github.com/example/work/pull/44#pending)", [45]],
  ["only the local member of the verification list is pending",
    "[PR #44](https://github.com/example/other/pull/44#foreign) and [PR #45](https://github.com/example/work/pull/45#pending)", [44]],
])("Markdown scopes report verification to the exact forge target when %s", (_name, pending, confirmed) => {
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44)} and ${groupedVerificationLink(45)}, and independent verification of ${pending} is pending.`,
    "", "## Owner decisions",
  ].join("\n"));
  const checkedReference = { kind: "pull-request", number: 44, state: "closed" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed, checked]) {
    expect(result.deliveries.map(({ id, source }: { id: string; source?: string }) => [id, source]).sort()).toEqual(
      confirmed.map((number) => [`pr-${number}`, groupedVerificationSource(number)]));
  }
  for (const result of [plain, observed]) {
    expect(result.references.filter(({ state }: { state: string }) => state === "merged").map(({ number }: { number: number }) => number).sort())
      .toEqual(confirmed);
  }
  expect(checked.references).toContainEqual(checkedReference);
});

test.each([
  ["the delivery itself is still being verified", "PR #44", "z"],
  ["a correction names unrelated pending work", "PR #45", "a"],
  ["a correction names the same number in another repository",
    "[PR #44](https://github.com/example/other/pull/44#foreign)", "a"],
])("Markdown scopes a dated delivery correction when %s", (_name, pending, selected) => {
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-25: The owner delivered ${groupedVerificationLink(44, "a")}.`,
    `- 2026-11-25: The owner delivered ${groupedVerificationLink(44, "z")}.`,
    `- 2026-11-28: Correction to 2026-11-25: ${groupedVerificationLink(44, "z")} was never delivered, and independent verification of ${pending} is pending.`,
    "", "## Owner decisions",
  ].join("\n"));
  const checkedReference = { kind: "pull-request", number: 44, state: "closed" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed, checked]) {
    expect(result.deliveries).toMatchObject([{
      id: "pr-44", title: "PR #44 delivered", source: groupedVerificationSource(44, selected),
      recordedAt: "2026-11-25T00:00:00.000Z", recordedPrecision: "day",
    }]);
  }
  expect(checked.references).toContainEqual(checkedReference);
});

test.each([
  ["same-item check after but", ", but independent verification of PR #44 is pending", "unknown", false, false],
  ["same-item check after while", ", while owner confirmation of PR #44 is pending", "unknown", false, false],
  ["same linked item's check after while", `, while independent verification of ${groupedVerificationLink(44, "check")} is pending`, "unknown", false, false],
  ["other item's check after but", ", but independent verification of PR #45 is pending", "open", true, true],
  ["other item's check after while", ", while owner confirmation of PR #45 is pending", "open", true, true],
  ["generic prose after but", ", but the ledger still needs editing", "open", true, true],
  ["unvalidated contrast target preserves generic splitting", ", but independent verification of [the setup](https://example.invalid/no-forge-target) is pending", "open", true, true],
  ["foreign same-number contrast target leaves the local item factual", ", while independent verification of [PR #44](https://github.com/example/other/pull/44#foreign) is pending", "open", true, true],
  ["generic prose after while", ", while the owner updated the release notes", "open", true, true],
  ["conditional side check keeps the existing boundary", ", but independent verification of PR #45 is pending if approved", "unknown", true, true],
])("Markdown verification scope respects adversative conjunctions for %s", (_name, tail, state, merged, retracted) => {
  const selected = groupedVerificationLink(44, "z");
  const sibling = groupedVerificationLink(46);
  const withReports = (rows: string[]) => markdown.replace(/## Reports[\s\S]*?## Owner decisions/,
    ["## Reports", ...rows, "", "## Owner decisions"].join("\n"));
  const checkedReference = { kind: "pull-request", number: 44, state: "closed" };
  const activity = `PR #44 is open${tail}.`;
  const stateReport = prepareLinkedAssertion(markdown.replace("working | wait", `${activity} | wait`), [checkedReference]);
  const delivery = prepareLinkedAssertion(withReports([
    `- 2026-11-25: The owner merged ${sibling}.`,
    `- 2026-11-27: The owner merged ${selected}${tail}.`,
  ]));
  const correction = prepareLinkedAssertion(withReports([
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44, "a")} and ${sibling}.`,
    `- 2026-11-25: The owner merged ${selected}.`,
    `- 2026-11-28: Correction to 2026-11-25: ${selected} was never merged${tail}.`,
  ]));
  for (const result of [stateReport.plain, stateReport.observed]) {
    expect(result.references).toContainEqual({ ...checkedReference, state });
    expect(result.sessions[0].activity).toBe(activity);
  }
  expect(stateReport.checked.references).toContainEqual(checkedReference);
  for (const result of [delivery.plain, delivery.observed]) {
    expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-44")?.source)
      .toBe(merged ? groupedVerificationSource(44, "z") : undefined);
    expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-46")?.source).toBe(groupedVerificationSource(46));
  }
  for (const result of [correction.plain, correction.observed]) {
    expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-44")?.source)
      .toBe(groupedVerificationSource(44, retracted ? "a" : "z"));
    expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-46")?.source).toBe(groupedVerificationSource(46));
  }
});

test.each([
  ["the correction still awaits a check", "PR #44", false, "a"],
  ["the pending check is unrelated to the correction", "PR #45", false, null],
  ["an undated correction still has multiple possible events", "PR #45", true, "z"],
])("Markdown scopes an undated correction when %s", (_name, pending, multiple, retained) => {
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-25: The owner merged ${groupedVerificationLink(44, "a")}.`,
    ...(multiple ? [`- 2026-11-26: The owner merged ${groupedVerificationLink(44, "z")}.`] : []),
    `- 2026-11-28: Correction: PR #44 was never merged, and independent verification of ${pending} is pending.`,
    "", "## Owner decisions",
  ].join("\n"));
  const checkedReference = { kind: "pull-request", number: 44, state: "closed" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed, checked]) {
    expect(result.deliveries).toMatchObject(retained ? [{
      id: "pr-44", title: "PR #44 merged", source: groupedVerificationSource(44, retained),
      recordedAt: retained === "a" ? "2026-11-25T00:00:00.000Z" : "2026-11-26T00:00:00.000Z",
      recordedPrecision: "day",
    }] : []);
  }
  expect(checked.references).toContainEqual(checkedReference);
});

test("provisional Markdown completions keep reported text and leave independent facts intact", () => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const activity = "PR #42 is merged (reported, not checked).";
  const body = markdown.replace("working | wait", `${activity} | Inspect PR #45`)
    .replace("PR #20 merged.", "The owner merged PR #42 (reported, not checked) and PR #43; " +
      "PR #44 was merged; Correction: PR #44 was never merged (reported, not checked); " +
      "PR #45 was delivered (pending the owner’s confirmation). " +
      'The training note quotes "PR #44 was merged (reported, not checked)."');
  const report = prepared(body, ["--markdown", ...args]);
  const source = { repository, markdown: body, references: [] };
  const observed = prepared(source, ["--markdown-observations", ...args]);
  expect(report.sessions[0].activity).toBe(activity);
  expect(observed.sessions).toEqual(report.sessions);
  const deliveries = report.deliveries.filter(({ id }: { id: string }) => ["pr-42", "pr-43", "pr-44", "pr-45"].includes(id));
  expect(deliveries.map(({ title }: { title: string }) => title)).toEqual(["PR #43 merged", "PR #44 merged"]);
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
  expect(report.references).toEqual(expect.arrayContaining([42, 45].map((number) => ({ kind: "pull-request", number, state: "unknown" }))));
  const checked = [{ kind: "pull-request", number: 42, state: "closed" }, { kind: "pull-request", number: 44, state: "open" }];
  const withChecked = prepared({ ...source, references: checked }, ["--markdown-observations", ...args]);
  expect(withChecked.references).toEqual(expect.arrayContaining(checked));
  expect(withChecked.deliveries).toEqual(report.deliveries);
});

test.each([
  ["unchecked pronoun correction", "Correction: it was never merged (reported, not checked).", true],
  ["unchecked correction before semicolon", "Correction: it was never merged (reported, not checked); PR #42 is open.", true],
  ["unchecked correction before conjunction", "Correction: it was never merged (reported, not checked) and PR #42 is open.", true],
  ...["unchecked", "unverified", "unconfirmed", "unsubstantiated", "not yet verified", "not confirmed"].flatMap<[string, string, boolean, boolean?]>((marker) => [
    [`same-entry ${marker} correction`, `Correction: it was never merged (${marker}).`, true],
    [`later ${marker} correction`, `Correction: PR #42 was never merged (${marker}).`, true, true],
  ]),
  ["unverified correction before semicolon", "Correction: it was never merged (unverified); PR #42 is open.", true],
  ["unconfirmed correction before conjunction", "Correction: it was never merged (unconfirmed) and PR #42 is open.", true],
  ...["unverified, see notes", "see notes, unconfirmed", "not yet verified; see notes", "status: unchecked", "unverified. See notes.",
    "unverified because the check failed", "unverified due to the failed check", "unverified until the check finishes",
    "unverified as of this morning", "unchecked at the last check", "unconfirmed from the owner’s note",
    "unsubstantiated — see notes", "see notes – not confirmed", "unverified - see notes"].flatMap<[string, string, boolean, boolean?]>((annotation) => [
    [`same-entry annotated correction: ${annotation}`, `Correction: it was never merged (${annotation}).`, true],
    [`later annotated correction: ${annotation}`, `Correction: PR #42 was never merged (${annotation}).`, true, true],
  ]),
  ["negated uncertainty with notes", "Correction: PR #42 was never merged (not an unverified claim, see notes).", false, true],
  ["unrelated uncertainty with notes", "Correction: PR #42 was never merged (see the unverified report for PR #43).", false, true],
  ["uncertainty scoped to different PR", "Correction: PR #42 was never merged (PR #43: unverified).", false, true],
  ["uncertainty scoped to different PR after a pronoun", "Correction: it was never merged (PR #43: unverified).", false],
  ["uncertainty scoped to a different linked PR", "Correction: PR #42 was never merged ([PR #43](https://github.com/example/work/pull/43): unverified).", false, true],
  ["nested uncertainty scoped to different PR", "Correction: PR #42 was never merged (PR #43 is closed (unverified)).", false, true],
  ["timed uncertainty scoped to its own PR", "Correction: PR #42 was never merged (PR #42: unverified as of yesterday).", true, true],
  ["clock uncertainty scoped to its own PR", "Correction: PR #42 was never merged (PR #42: unverified at 09:00).", true, true],
  ["clock uncertainty scoped to the previous PR", "Correction: it was never merged (PR #42: unverified at 09:00).", true],
  ["uncertainty applied to its own PR after another", "Correction: PR #42 was never merged (PR #43 and PR #42: unverified).", true, true],
  ["nested uncertainty scoped to its own PR", "Correction: PR #42 was never merged (PR #42 is closed (unverified)).", true, true],
  ["negated timed uncertainty", "Correction: PR #42 was never merged (not unverified as of yesterday).", false, true],
  ["quoted uncertainty with notes", 'Correction: PR #42 was never merged (the notes said "unverified", now checked).', false, true],
  ["unrelated uncertainty after the correction", "Correction: it was never merged; PR #43 was merged (unverified, see notes).", false],
  ["completion wording within a note", "Correction: it was never merged (unverified, PR #43 was merged).", true],
  ["confirmed annotation", "Correction: PR #42 was never merged (verified, see notes).", false, true],
  ["unsubstantiated correction label", "Unsubstantiated claim, PR #42 was never merged.", true, true],
  ["unchecked correction annotation", "(unchecked), PR #42 was never merged.", true, true],
  ["quoted correction", 'The note quotes "Correction: it was never merged (reported, not checked)."', true],
  ["confirmed pronoun correction", "Correction: it was never merged.", false],
  ["confirmed named correction", "Correction: PR #42 was never merged.", false],
  ["later confirmed correction", "Correction: PR #42 was never merged.", false, true],
  ["same-entry rehearsal follow-up", "Correction: it was merged only in the dry run.", false],
  ["later rehearsal follow-up", "Correction: PR #42 was merged only in a staging rehearsal.", false, true],
])("Markdown completion follow-up: %s", (_name, followUp, keepsMerge, later = false) => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const url = `${repository}/pull/42#merged`;
  const correction = later
    ? "\n- 2026-11-29: " + followUp.replace("PR #42", `[PR #42](${repository}/pull/42#later-note)`)
    : " " + followUp;
  const body = markdown.replace("PR #20 merged.", `[PR #42](${url}) was merged.${correction}`)
    .replace("working | wait", "working | Inspect PR #42");
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  expect(report.deliveries.filter(({ id }: { id: string }) => id === "pr-42")).toMatchObject(keepsMerge
    ? [{ title: "PR #42 merged", source: url }] : []);
  expect(report.deliveries.some(({ id }: { id: string }) => id === "pr-43")).toBe(false);
  expect(report.references).toContainEqual({ kind: "pull-request", number: 42, state: keepsMerge ? "merged" : "unknown" });
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
});

test.each([
  ["confirmed leading check", "After CI passed, ", true],
  ["pending leading check", "After CI passes, ", false],
  ["no timing clause", "", true],
])("Markdown annotated merge group: %s", (_name, timing, keepsMerges) => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const firstUrl = `${repository}/pull/42#owner-approved`;
  const secondUrl = `${repository}/pull/43#reviewed`;
  const body = markdown.replace("PR #20 merged.",
    `${timing}[PR #42](${firstUrl}) (owner approved) and [PR #43](${secondUrl}) were merged.`)
    .replace("working | wait", "working | Inspect PR #42 and PR #43");
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  expect(report.deliveries.filter(({ id }: { id: string }) => id === "pr-42" || id === "pr-43")).toMatchObject(keepsMerges ? [
    { title: "PR #42 merged", source: firstUrl }, { title: "PR #43 merged", source: secondUrl },
  ] : []);
  expect(report.references).toEqual(expect.arrayContaining([42, 43].map((number) =>
    ({ kind: "pull-request", number, state: keepsMerges ? "merged" : "unknown" }))));
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
});

test.each([
  ["the note qualifies the second target", "PR #43", "PR #45", ["open", "unknown"], ["pr-44"], "unverified"],
  ["the note qualifies the second target until a check", "PR #43", "PR #45", ["open", "unknown"], ["pr-44"], "unverified until the check finishes"],
  ["the note qualifies the first target", "PR #42", "PR #44", ["unknown", "open"], ["pr-45"], "unverified"],
  ["the note qualifies both targets", "PR #42 and PR #43", "PR #44 and PR #45", ["unknown", "unknown"], [], "unverified"],
  ["the note qualifies both targets in reverse order", "PR #43 and PR #42", "PR #45 and PR #44", ["unknown", "unknown"], [], "unverified"],
])("Markdown grouped subject uncertainty: %s", (_name, stateNote, deliveryNote, expectedStates, expectedDeliveries, qualifier) => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const body = markdown.replace("working | wait", `PR #42 and PR #43 are open (${stateNote}: ${qualifier}). | Inspect PR #44 and PR #45`)
    .replace("PR #20 merged.", `[PR #44](${repository}/pull/44#first) and [PR #45](${repository}/pull/45#second) were merged (${deliveryNote}: ${qualifier}).`);
  const report = prepared(body, ["--markdown", ...args]);
  const source = { repository, markdown: body, references: [] };
  const observed = prepared(source, ["--markdown-observations", ...args]);
  const deliveries = report.deliveries.filter(({ id }: { id: string }) => id === "pr-44" || id === "pr-45");
  expect(deliveries.map(({ id }: { id: string }) => id)).toEqual(expectedDeliveries);
  for (const delivery of deliveries) {
    expect(delivery.source).toBe(delivery.id === "pr-44" ? `${repository}/pull/44#first` : `${repository}/pull/45#second`);
  }
  expect(report.references).toEqual(expect.arrayContaining(expectedStates.map((state: string, index: number) =>
    ({ kind: "pull-request", number: 42 + index, state }))));
  expect(report.references).toEqual(expect.arrayContaining([44, 45].map((number) =>
    ({ kind: "pull-request", number, state: expectedDeliveries.includes(`pr-${number}`) ? "merged" : "unknown" }))));
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
  const checked = { kind: "pull-request", number: 43, state: "closed" };
  expect(prepared({ ...source, references: [checked] }, ["--markdown-observations", ...args]).references).toContainEqual(checked);
});

test.each([
  ["a grouped correction", "Correction: PR #44 and PR #45 were never merged (PR #45: unverified).", 45],
  ["an independent semicolon clause", "Correction: PR #44 was never merged (PR #44: unverified); PR #45 remains open.", 44],
  ["an independent joined clause", "Correction: PR #44 was never merged (PR #44: unverified) and PR #45 remains open.", 44],
  ["a rehearsal-only open assertion", "Correction: PR #44 was never merged (PR #44: unverified) and PR #45 remains open (rehearsal only).", null],
  ["an open assertion restricted to a rehearsal", "Correction: PR #44 was never merged (PR #44: unverified) and PR #45 remains open in a rehearsal.", null],
  ["a confirmed open assertion explaining a rehearsal", "Correction: PR #44 was never merged (PR #44: unverified) and PR #45 remains open because the apparent merge was only in a rehearsal.", 44],
  ["an explicit correction of a rehearsal-only merge", "Correction: PR #44 was never merged (PR #44: unverified); Correction: PR #45 was merged only in a rehearsal.", 44],
  ["a grouped joined clause", "Correction: PR #44 was never merged (PR #44: unverified) and PR #44 and PR #45 remain open.", 44],
  ["a same-item joined clause", "Correction: PR #44 was never merged (PR #44: unverified) and PR #44 remains open.", null],
  ["a grouped semicolon clause", "Correction: PR #44 was never merged (PR #44: unverified); PR #44 and PR #45 remain open.", 44],
  ["an explicitly confirmed second correction", "Correction: PR #44 was never merged (PR #44: unverified); Correction: PR #45 remains open.", 44],
  ["a same-item semicolon clause", "Correction: PR #44 was never merged (PR #44: unverified); PR #44 remains open.", null],
])("Markdown grouped correction keeps an uncertain claim across %s", (_name, correction, retained) => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const body = markdown.replace("working | wait", "working | Inspect PR #44 and PR #45").replace("PR #20 merged.",
    `[PR #44](${repository}/pull/44#first) and [PR #45](${repository}/pull/45#second) were merged.\n` +
    `- 2026-11-29: ${correction}`);
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  const kept = retained === null ? [44, 45] : [retained];
  expect(report.deliveries.filter(({ id }: { id: string }) => id === "pr-44" || id === "pr-45")).toMatchObject(kept.map((number) =>
    ({ title: `PR #${number} merged`, source: `${repository}/pull/${number}#${number === 44 ? "first" : "second"}` })));
  expect(report.references).toEqual(expect.arrayContaining([44, 45].map((number) =>
    ({ kind: "pull-request", number, state: kept.includes(number) ? "merged" : "unknown" }))));
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
});

test.each([
  ["independent local evidence", "PR #44: unverified; [PR #45](https://github.com/example/work/pull/45#merge-proof)", "https://github.com/example/work/pull/45#merge-proof"],
  ["independent local evidence after a reason", "PR #44: unverified because the check failed; [PR #45](https://github.com/example/work/pull/45#merge-proof)", "https://github.com/example/work/pull/45#merge-proof"],
  ["independent foreign evidence", "PR #44: unverified; [PR #45](https://github.com/example/other/pull/45#merge-proof)", null],
  ["independent hostile origin", "PR #44: unverified; [PR #45](https://bad.example/pull/45#merge-proof)", null],
  ["foreign link within uncertainty reason", "PR #44: unverified because [PR #45](https://github.com/example/other/pull/45#comparison) was used as a control", "https://github.com/example/work/pull/45"],
])("Markdown scoped evidence preserves the distinction for %s", (_name, annotation, source) => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const body = markdown.replace("working | wait", "working | Inspect PR #44 and PR #45")
    .replace("PR #20 merged.", `PR #44 and PR #45 were merged (${annotation}).`);
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  expect(report.deliveries.filter(({ id }: { id: string }) => id === "pr-44" || id === "pr-45")).toMatchObject(source
    ? [{ title: "PR #45 merged", source }] : []);
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 44, state: "unknown" },
    { kind: "pull-request", number: 45, state: source ? "merged" : "unknown" },
  ]));
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
});

test.each([
  ["two anchors joined by and", "https://github.com/example/work/pull/45#proof45", " and ", true, false],
  ["foreign first anchor in the coordinated list", "https://github.com/example/other/pull/45#proof45", " and ", false, false],
  ["non-GitHub first anchor in the coordinated list", "https://bad.example/pull/45#proof45", " and ", false, false],
  ["two anchors joined by a comma", "https://github.com/example/work/pull/45#proof45", ", ", true, false],
  ["two anchors joined by a serial comma", "https://github.com/example/work/pull/45#proof45", ", and ", true, false],
  ["separately labelled anchors joined by and", "https://github.com/example/work/pull/45#proof45", " and proof: ", true, false],
  ["separately labelled anchors with a foreign destination", "https://github.com/example/other/pull/45#proof45", " and proof: ", false, false],
  ["separately labelled anchors with a non-GitHub destination", "https://bad.example/pull/45#proof45", " and source: ", false, false],
  ["separately labelled anchors joined using an Oxford comma", "https://github.com/example/work/pull/45#proof45", ", and evidence: ", true, false],
  ["links internal to a pending check", "https://github.com/example/other/pull/45#proof45", " and ", true, true],
  ["separately labelled links internal to a pending check", "https://github.com/example/other/pull/45#proof45", " and proof: ", true, true],
])("Markdown coordinated evidence: %s", (_name, first, separator, keepsFirst, withinReason) => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const second = `${repository}/pull/46#proof46`;
  const links = `[PR #45](${first})${separator}[PR #46](${second})`;
  const annotation = withinReason ? `PR #44: unverified until we compare ${links}` : `PR #44: unverified; evidence: ${links}`;
  const body = markdown.replace("working | wait", "working | Inspect PR #44, PR #45 and PR #46")
    .replace("PR #20 merged.", `The owner merged PR #44, PR #45 and PR #46 (${annotation}).`);
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  const expected = [
    ...(keepsFirst ? [{ title: "PR #45 merged", source: withinReason ? `${repository}/pull/45` : first }] : []),
    { title: "PR #46 merged", source: withinReason ? `${repository}/pull/46` : second },
  ];
  expect(report.deliveries.filter(({ id }: { id: string }) => ["pr-44", "pr-45", "pr-46"].includes(id))).toMatchObject(expected);
  expect(report.references).toEqual(expect.arrayContaining([44, 45, 46].map((number) =>
    ({ kind: "pull-request", number, state: number === 46 || (number === 45 && keepsFirst) ? "merged" : "unknown" }))));
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
});

test.each([
  ["foreign same-number issue", " ([Issue #46](https://github.com/example/other/issues/46): unverified)", "closed"],
  ["same-repository issue", " ([Issue #46](https://github.com/example/work/issues/46): unverified)", "unknown"],
  ["no uncertainty", "", "closed"],
])("Markdown issue uncertainty scope: %s", (_name, note, state) => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const body = markdown.replace("working | wait", `Issue #46 is closed${note}. | wait`);
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  expect(report.references).toContainEqual({ kind: "issue", number: 46, state });
  expect(observed.references).toEqual(report.references);
});

test.each(["--markdown", "--markdown-observations"])("joined questions and prerequisites leave independent deliveries intact in %s", (mode) => {
  const body = markdown.replace("PR #20 merged.",
    "On condition that approval arrives, the owner merged PR #42. PR #43 was merged if approved. " +
    "The owner merged PR #44, and was PR #45 merged?")
    .replace("working | wait", "PR #42 is open on condition that approval arrives. | wait");
  const references = [{ kind: "pull-request", number: 42, state: "closed" }];
  const report = prepared(mode === "--markdown" ? body
    : { repository: "https://github.com/example/work", markdown: body, references }, [
    mode, "--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt,
  ]);
  expect(report.deliveries.filter(({ id }: { id: string }) => /^pr-4[2-5]$/.test(id))).toEqual([
    expect.objectContaining({ id: "pr-44", source: "https://github.com/example/work/pull/44" }),
  ]);
  expect(report.references).toContainEqual({ kind: "pull-request", number: 42, state: mode === "--markdown" ? "unknown" : "closed" });
});

test.each(["--markdown", "--markdown-observations"])("a correction following a completed sibling keeps its own scope in %s", (mode) => {
  const body = markdown.replace(/## Reports\n[\s\S]*?(?=## Owner decisions)/, [
    "## Reports",
    "- 2026-11-27: The owner merged PR #44 and PR #45.",
    "- 2026-11-28: The owner merged PR #46, and Correction: PR #44 was never merged (PR #44: unverified) and PR #45 remains open.",
    "",
  ].join("\n"));
  const report = prepared(mode === "--markdown" ? body : {
    repository: "https://github.com/example/work", markdown: body, references: [],
  }, [mode, "--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt]);
  expect(report.deliveries).toMatchObject([
    { id: "pr-46", source: "https://github.com/example/work/pull/46" },
    { id: "pr-44", source: "https://github.com/example/work/pull/44" },
  ]);
});

test.each([
  ["an independent question after an exact merge citation", "The owner merged [PR #46](https://github.com/example/work/pull/46#merge-proof), and was PR #45 merged?", true],
  ["a perfect-tense independent question", "The owner merged PR #46 and has PR #45 already been merged?", true],
  ["two coordinated questions", "Was PR #46 merged, and was PR #45 merged?", false],
  ["a question about coordinated PRs", "The owner merged PR #46 and PR #45?", false],
  ["a conditional statement before a question", "The owner merged PR #46 if approved, and was PR #45 merged?", false],
  ["a rehearsal statement before a question", "The owner merged PR #46 only in the rehearsal, and was PR #45 merged?", false],
])("Markdown independent follow-up question keeps the evidence boundary for %s", (_name, text, keepsMerge) => {
  const repository = "https://github.com/example/work";
  const body = markdown.replace("working | wait", "working | Inspect PR #45 and PR #46").replace("PR #20 merged.", text);
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  const report = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  const source = `${repository}/pull/46` + (text.includes("#merge-proof") ? "#merge-proof" : "");
  const delivers = report.deliveries.filter(({ id }: { id: string }) => id === "pr-45" || id === "pr-46");
  expect(delivers).toMatchObject(keepsMerge ? [{ id: "pr-46", source }] : []);
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 45, state: "unknown" },
    { kind: "pull-request", number: 46, state: keepsMerge ? "merged" : "unknown" },
  ]));
  expect(observed.deliveries).toEqual(report.deliveries);
  expect(observed.references).toEqual(report.references);
});

const correctionAnchor = (anchor: string) => `https://github.com/example/work/pull/46#${anchor}`;
const completionAt = (day: string, anchor: string) => `- ${day}: The owner merged [PR #46](${correctionAnchor(anchor)}).`;
const earlierCompletion = completionAt("2026-11-25", "a-proof");
const sameDayCompletion = completionAt("2026-11-27", "a-proof");
const laterCompletion = completionAt("2026-11-27", "z-proof");
const correctionAt = (selector: string) => `- 2026-11-28: ${selector} was never delivered.`;
const mergeCorrectionAt = (selector: string) => `- 2026-11-28: ${selector} was never merged.`;
const exactAnchorCorrection = (anchor: string) => mergeCorrectionAt(
  `Correction to 2026-11-27: [PR #46](${correctionAnchor(anchor)})`);

test.each([
  ["a unique recorded day", [earlierCompletion, laterCompletion, mergeCorrectionAt("Correction to 2026-11-27: PR #46")],
    "2026-11-25", "a-proof"],
  ["an unqualified ambiguous correction", [earlierCompletion, laterCompletion, mergeCorrectionAt("Correction: PR #46")],
    "2026-11-27", "z-proof"],
  ["a same-day exact evidence selector", [sameDayCompletion, laterCompletion, exactAnchorCorrection("z-proof")],
    "2026-11-27", "a-proof"],
  ["a same-day unmatched evidence selector", [sameDayCompletion, laterCompletion, exactAnchorCorrection("absent")],
    "2026-11-27", "z-proof"],
  ["an unmatched selector followed by a matching selector",
    [sameDayCompletion, laterCompletion, exactAnchorCorrection("absent"), exactAnchorCorrection("z-proof").replace("2026-11-28", "2026-11-29")],
    "2026-11-27", "a-proof"],
  ["a foreign evidence selector", [sameDayCompletion, laterCompletion, exactAnchorCorrection("z-proof").replace("/example/work/", "/example/foreign/")],
    "2026-11-27", "z-proof"],
  ["distinct evidence in the same report entry",
    [sameDayCompletion.slice(0, -1) + "; " + laterCompletion.replace(/^- [^:]+: /, ""), exactAnchorCorrection("z-proof")],
    "2026-11-27", "a-proof"],
  ["the wrong event kind", [earlierCompletion, laterCompletion, correctionAt("Correction to 2026-11-27: PR #46")],
    "2026-11-27", "z-proof"],
  ["a date without a matching event", [earlierCompletion, laterCompletion, mergeCorrectionAt("Correction to 2026-11-26: PR #46")],
    "2026-11-27", "z-proof"],
  ["a date alone still ambiguous among same-day anchors",
    [sameDayCompletion, laterCompletion, mergeCorrectionAt("Correction to 2026-11-27: PR #46")], "2026-11-27", "z-proof"],
])("Markdown correction selectors preserve the exact latest event for %s", (_name, reports, day, anchor) => {
  const repository = "https://github.com/example/work";
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  for (const entries of [reports, reports.toReversed()]) {
    const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, "## Reports\n" + entries.join("\n") + "\n\n## Owner decisions")
      .replace("working | wait", "working | Inspect PR #46");
    const explicit = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
    const standard = prepared(body, ["--markdown", ...args]);
    expect(explicit.deliveries).toEqual(standard.deliveries);
    expect(explicit.references).toEqual(standard.references);
    expect(standard.deliveries).toMatchObject([{ id: "pr-46", recordedAt: day + "T00:00:00.000Z", source: correctionAnchor(anchor) }]);
    expect(standard.references).toContainEqual({ kind: "pull-request", number: 46, state: "merged" });
  }
});

const fenceCases = [
  ["backtick text suffix", "```text", ["```still-inside-the-fence"], "```"],
  ["tilde text suffix", "~~~text `info`", ["~~~ still inside"], "~~~ \t"],
  ["shorter and different markers", "````text", ["```", "~~~~~"], "````` \t"],
] as const;

for (const [name, opener, literalMarkers, closer] of fenceCases) {
  test.each(["questions", "sessions"] as const)(`fenced Markdown keeps the next question and archived row after ${name} in %s`, (location) => {
    const repository = "https://github.com/example/work";
    const block = [opener, ...literalMarkers,
      '- **Hidden example.** Reply in "": "never send".', '| Hidden row | local | local | local | archived | hidden |', closer, ""].join("\n");
    const body = markdown.replace('- **Cookie wait (#163).** Narrow: reduce scope. Others: replace, park. Recommendation: narrow. Reply: "cookie: narrow".\n', "")
      .replace("| #239 Worker | codex exec | done | inspect history |",
      "| #239 Worker | codex exec | done, archived | inspect history |")
      .replace(location === "questions" ? "## Open decisions\n" : "## Sub-sessions\n",
        (heading) => heading + "\n" + block);
    const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status",
      "--ledger-url", ledgerUrl, "--observed-at", observedAt];
    const standard = prepared(body, ["--markdown", ...args]);
    const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
    for (const report of [standard, observed]) {
      expect(report.sessions.map(({ name }: { name: string }) => name)).toEqual(["#163 Cookie wait", "#239 Worker"]);
      expect(report.sessions[1]).toMatchObject({ archived: true, state: "done" });
      expect(report.questions.map(({ title }: { title: string }) => title)).toEqual([
        "Cookie wait (#163).", "Which next step?",
      ]);
      expect(report.questions[1].options).toMatchObject([{ reply: "continue" }]);
    }
    const legacy = readMarkdownLedgerView({ title: "Mac workstream", body, updatedAt: observedAt }, "mac", ledgerUrl);
    expect(legacy.replyProblems).toEqual({});
    expect(legacy.snapshot.asks?.map(({ title }) => title)).toEqual(["Cookie wait (#163).", "Which next step?"]);
    expect(legacy.snapshot.asks?.[1].options).toMatchObject([{ reply: "continue" }]);
    expect(legacy.snapshot.sessions.map(({ name }) => name)).toEqual(["#163 Cookie wait", "#239 Worker"]);
    expect(legacy.snapshot.sessions[1]).toMatchObject({ state: "done", activity: "done, archived" });
  });
}

test("choice parsing ignores malformed reply examples inside a fence before an exact reply", () => {
  const result = decisionChoices([
    "~~~example", "~~~ not a close", 'B: Hidden. Reply in "": "never send".', "~~~~ \t", "",
    'A: Real choice. Reply in "Worker": "keep  now".',
  ].join("\n"));
  expect(result).toEqual({ context: "", choices: [{ label: "A", detail: "Real choice.", replyChannel: "Worker", reply: "keep  now" }] });
});

test.each(["## Sub-sessions\n", "## Reports\n", "- **Which next step?"])(
  "standalone inline code does not consume workstream content before %s", (marker) => {
    const repository = "https://github.com/example/work";
    const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status",
      "--ledger-url", ledgerUrl, "--observed-at", observedAt];
    const source = markdown.replace('- **Cookie wait (#163).** Narrow: reduce scope. Others: replace, park. Recommendation: narrow. Reply: "cookie: narrow".\n', "")
      .replace("| #239 Worker | codex exec | done | inspect history |", "| #239 Worker | codex exec | done, archived | inspect history |");
    expect(source).toContain(marker);
    const inline = '```Reply in "": "an example"```';
    const body = source.replace(marker, inline + "\n" + marker);
    const control = prepared(source, ["--markdown", ...args]);
    const standard = prepared(body, ["--markdown", ...args]);
    const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
    for (const report of [standard, observed]) {
      expect(report.sessions).toEqual(control.sessions);
      expect(report.deliveries).toEqual(control.deliveries);
      expect(report.references).toEqual(control.references);
      expect(report.questions.map(({ title, options }: { title: string; options: unknown[] }) => ({ title, options })))
        .toEqual(control.questions.map(({ title, options }: { title: string; options: unknown[] }) => ({ title, options })));
    }
    const legacy = readMarkdownLedgerView({ title: "Mac workstream", body, updatedAt: observedAt }, "mac", ledgerUrl);
    expect(legacy.replyProblems).toEqual({});
    expect(legacy.snapshot.asks?.map(({ title }) => title))
      .toEqual(control.questions.map(({ title }: { title: string }) => title));
  },
);

test("standalone inline code cannot consume the next exact reply in a choice block", () => {
  const parsed = decisionChoices(['```Reply in "": "an example"```',
    'A: Real choice. Reply in "Worker": "keep  now".'].join("\n"));
  expect(parsed.replyProblem).toBeUndefined();
  expect(parsed.choices).toEqual([{ label: "A", detail: "Real choice.", replyChannel: "Worker", reply: "keep  now" }]);
});

test.each([
  ["plain control", "#event-42", false, ""],
  ["angle-bracketed destination", "#event-42", true, ""],
  ["balanced fragment", "#event_(42):details", false, ""],
  ["angle-bracketed balanced destination and link title", "#event_(42_(review)):details", true, ' "Recorded evidence"'],
])("Markdown forge facts retain the full link span for %s", (_name, fragment, angle, title) => {
  const repository = "https://github.com/example/work";
  const evidence = `${repository}/pull/42${fragment}`;
  const declared = (label: string, href: string) => `[${label}](${angle ? `<${href}>` : href}${title})`;
  const body = markdown.replace("working | wait", `${declared("Reference", repository + "/issues/163" + fragment)} is closed. | wait`)
    .replace("PR #20 merged.", `The owner merged ${declared("Completion", evidence)}.`)
    .replace('Reply in "Worker": "continue".', `Reply in "Worker": "continue". ${declared("Source", evidence)}`);
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  const report = prepared(body, ["--markdown", ...args]);
  const checked = { kind: "issue", number: 163, state: "open" };
  const observed = prepared({ repository, markdown: body, references: [checked] }, ["--markdown-observations", ...args]);
  for (const result of [report, observed]) {
    expect(result.deliveries).toContainEqual(expect.objectContaining({ id: "pr-42", title: "PR #42 merged", source: evidence }));
    expect(result.questions[2]).toMatchObject({ title: "Which next step?", source: evidence, options: [{ reply: "continue" }] });
    expect(result.references).toContainEqual({ kind: "pull-request", number: 42, state: "merged" });
  }
  expect(report.sessions[0].reference).toEqual({ kind: "issue", number: 163, state: "closed" });
  expect(observed.sessions[0].reference).toEqual(checked);
  const legacy = readMarkdownLedger({ title: "Fixture", body: body.replace(/^- \*\*Cookie wait[^\n]*\n/m, ""),
    updatedAt: observedAt }, "mac", ledgerUrl);
  expect(legacy.asks?.[1].source).toBe(evidence);
});

const descriptiveCompletionRepo = "https://github.com/example/work";
const descriptiveCompletionSource = descriptiveCompletionRepo + "/pull/43#event_(43):details";

test.each([
  ["active subject", `The owner merged [PR #43: CI proof](${descriptiveCompletionSource}).`, true],
  ["passive subject", `[PR #43: CI proof](${descriptiveCompletionSource}) was merged.`, true],
  ["bold active subject", `The owner merged **[PR #43: CI proof](${descriptiveCompletionSource})**.`, true],
  ["bold passive subject", `**[PR #43: CI proof](${descriptiveCompletionSource})** was merged.`, true],
  ["subject in a group", `The owner merged PR #41 and [PR #43: CI proof](${descriptiveCompletionSource}).`, true],
  ["descriptive subject after a completed check", `After CI passed, the owner merged [PR #43: CI proof](${descriptiveCompletionSource}).`, true],
  ["different linked PR", `The owner merged [PR #43: CI proof](${descriptiveCompletionRepo}/pull/42#checked).`, false],
  ["foreign linked PR", "The owner merged [PR #43: CI proof](https://github.com/example/other/pull/43#checked).", false],
  ["conflicting issue label", `The owner merged [Issue #43: CI proof](${descriptiveCompletionSource}).`, false],
  ["multiple numbered references in the label", `The owner merged [PR #43 and PR #42: CI proof](${descriptiveCompletionSource}).`, false],
  ["prerequisite before a linked subject", `If CI passes, the owner merged [PR #43: CI proof](${descriptiveCompletionSource}).`, false],
  ["non-subject evidence in a plan", `Schedule a merge review of [PR #43: CI proof](${descriptiveCompletionSource}).`, false],
])("Markdown completion resolves a descriptive linked PR for %s", (_name, text, merged) => {
  const body = markdown.replace("PR #20 merged.", text).replace("working | wait", "working | Inspect PR #43 and PR #42");
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  const plain = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository: descriptiveCompletionRepo, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  const matching = plain.deliveries.filter(({ id }: { id: string }) => id === "pr-43" || id === "pr-42");
  expect(matching).toMatchObject(merged ? [{ id: "pr-43", title: "PR #43 merged", source: descriptiveCompletionSource }] : []);
  expect(plain.references).toContainEqual({ kind: "pull-request", number: 43, state: merged ? "merged" : "unknown" });
  expect(observed.deliveries).toEqual(plain.deliveries);
  expect(observed.references).toEqual(plain.references);
});

const linkedUnchecked = `[PR #43 (reported, not checked)](${descriptiveCompletionSource})`;
const linkedPending = `[PR #43: release proof pending owner verification](${descriptiveCompletionSource})`;
const linkedConfirmed = `[PR #43 (not unverified)](${descriptiveCompletionSource})`;

function prepareLinkedAssertion(body: string, references: unknown[] = []) {
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  return {
    plain: prepared(body, ["--markdown", ...args]),
    observed: prepared({ repository: descriptiveCompletionRepo, markdown: body, references: [] }, ["--markdown-observations", ...args]),
    checked: prepared({ repository: descriptiveCompletionRepo, markdown: body, references }, ["--markdown-observations", ...args]),
  };
}

test.each([
  ["sole active subject", `The owner merged ${linkedUnchecked}.`, false, false],
  ["sole passive subject", `${linkedUnchecked} was merged.`, false, false],
  ["first subject in an active group", `The owner merged ${linkedUnchecked} and PR #41.`, false, true],
  ["last subject in a passive group", `PR #41 and ${linkedUnchecked} were merged.`, false, true],
  ["plain pending qualifier", `The owner merged ${linkedPending}.`, false, false],
  ["negated uncertainty", `The owner merged ${linkedConfirmed}.`, true, false],
])("Markdown completion keeps linked-label qualifications local for %s", (_name, text, merged, sibling) => {
  const body = markdown.replace("PR #20 merged.", text).replace("working | wait", "working | Inspect PR #43 and PR #41");
  const checkedReference = { kind: "pull-request", number: 43, state: "closed" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed]) {
    expect(result.references).toContainEqual({ ...checkedReference, state: merged ? "merged" : "unknown" });
    expect(result.deliveries.some(({ id }: { id: string }) => id === "pr-41")).toBe(sibling);
    expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-43")?.source)
      .toBe(merged ? descriptiveCompletionSource : undefined);
  }
  expect(checked.references).toContainEqual(checkedReference);
  expect(checked.deliveries).toEqual(plain.deliveries);
});

test.each([
  ["unchecked correction", `Correction to 2026-11-27: ${linkedUnchecked} was never merged.`, true, true],
  ["unchecked correction with a confirmed subject in the same list",
    `Correction to 2026-11-27: PR #41 and ${linkedUnchecked} were never merged.`, true, false],
  ["checked correction", `Correction to 2026-11-27: ${linkedConfirmed} was never merged.`, false, true],
])("Markdown linked correction retains only confirmed facts for %s", (_name, correction, remains, otherRemains) => {
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-27: The owner merged PR #41 and [PR #43](${descriptiveCompletionSource}).`,
    `- 2026-11-29: ${correction}`,
    "", "## Owner decisions",
  ].join("\n")).replace("working | wait", "working | Inspect PR #43 and PR #41");
  const { plain, observed } = prepareLinkedAssertion(body);
  for (const result of [plain, observed]) {
    expect(result.deliveries.some(({ id }: { id: string }) => id === "pr-41")).toBe(otherRemains);
    expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-43")?.source)
      .toBe(remains ? descriptiveCompletionSource : undefined);
    expect(result.references).toContainEqual({ kind: "pull-request", number: 43, state: remains ? "merged" : "unknown" });
  }
});

test.each([
  ["sole subject", `${linkedUnchecked} is open.`, "unknown", "unknown"],
  ["first group subject", `${linkedUnchecked} and PR #41 are open.`, "unknown", "open"],
  ["last group subject", `PR #41 and ${linkedUnchecked} are open.`, "unknown", "open"],
  ["second independent clause", `PR #41 is open and ${linkedUnchecked} is closed.`, "unknown", "open"],
  ["negated uncertainty", `${linkedConfirmed} is open.`, "open", "unknown"],
])("Markdown State keeps linked-label qualifications local for %s", (_name, state, expected, sibling) => {
  const body = markdown.replace("working | wait", `${state} | Inspect PR #41`);
  const checkedReference = { kind: "pull-request", number: 43, state: "merged" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed]) {
    expect(result.references).toEqual(expect.arrayContaining([
      { ...checkedReference, state: expected }, { kind: "pull-request", number: 41, state: sibling },
    ]));
  }
  expect(checked.references).toContainEqual(checkedReference);
});

test.each([
  ["rehearsal only", "PR #43 (rehearsal only)", false],
  ["conditional approval", "PR #43 (if approved)", false],
  ["generic unchecked label", "CI proof (not checked)", false],
  ["quoted conditional", 'PR #43 (the notes said "if approved")', true],
  ["negated rehearsal", "PR #43 (not a rehearsal)", true],
])("Markdown linked subject keeps existing qualifier scope for %s", (_name, label, confirmed) => {
  const link = `[${label}](${descriptiveCompletionSource})`;
  for (const [state, report, verb, grouped] of [
    ["working", `The owner merged ${link}.`, "merged", false],
    ["working", `The owner merged PR #41 and ${link}.`, "merged", true],
    [`${link} is open.`, "No delivery.", "open", false],
    [`PR #41 and ${link} are open.`, "No delivery.", "open", true],
  ] as const) {
    const body = markdown.replace("PR #20 merged.", report).replace("working | wait", `${state} | Inspect PR #43 and PR #41`);
    const { plain, observed } = prepareLinkedAssertion(body);
    for (const result of [plain, observed]) {
      expect(result.references).toEqual(expect.arrayContaining([
        { kind: "pull-request", number: 43, state: confirmed ? verb : "unknown" },
        { kind: "pull-request", number: 41, state: grouped ? verb : "unknown" },
      ]));
      expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-43")?.source)
        .toBe(confirmed && verb === "merged" ? descriptiveCompletionSource : undefined);
    }
  }
});

test.each(["locally", "in a local check", "after approval"])("Markdown State keeps %s separate from Reports when linked", (qualifier) => {
  const label = `PR #43 (${qualifier})`;
  const link = `[${label}](${descriptiveCompletionSource})`;
  const expected = { kind: "pull-request", number: 43, state: "unknown" };
  const checkedReference = { ...expected, state: "closed" };
  for (const [subject, source] of [[label, descriptiveCompletionRepo + "/pull/43"], [link, descriptiveCompletionSource]]) {
    const assertion = subject === label ? `${subject} is open. PR #41 is open.` : `PR #41 and ${subject} are open.`;
    const stateBody = markdown.replace("working | wait", `${assertion} | wait`);
    const state = prepareLinkedAssertion(stateBody, [checkedReference]);
    const reportBody = markdown.replace("PR #20 merged.", `The owner merged ${subject}.`);
    const report = prepareLinkedAssertion(reportBody);
    for (const result of [report.plain, report.observed]) {
      expect(result.deliveries).toContainEqual(expect.objectContaining({ id: "pr-43", source }));
      expect(result.references).toContainEqual({ ...expected, state: "merged" });
    }
    for (const result of [state.plain, state.observed]) {
      expect(result.references).toEqual(expect.arrayContaining([
        expected, { kind: "pull-request", number: 41, state: "open" },
      ]));
    }
    expect(state.checked.references).toContainEqual(checkedReference);
  }
});

test.each([
  ["explicit approval condition", "PR #43 if approved", false],
  ["approval condition on a generic label", "Dashboard proof only if approved", false],
  ["condition on a named PR depends on another PR", "PR #43 only if PR #44 merges", false],
  ["condition on a generic label depends on another PR", "Dashboard proof only if PR #44 merges", false],
  ["condition on a generic label references its factual sibling after onset", "Dashboard proof only if PR #41 merges", false],
  ["different PR has its own semicolon clause", "PR #43; PR #44 is eligible only if approved", true],
  ["factual sibling has a separately named clause in the link label", "PR #43; PR #41 is eligible only if approved", true],
  ["another item owns the annotation in its own clause", "PR #43; PR #44 (only if approved)", true],
  ["same item owns the annotation in its own clause", "PR #43; PR #43 (only if approved)", false],
  ["the last separately named annotation is explicitly unverified", "PR #43 (release notes; PR #41 is unverified; PR #43 is unverified)", false],
  ["only the other named annotation is unverified", "PR #43 (release notes; PR #41 is unverified)", true],
  ["the linked item is explicitly unchecked", "PR #43 (release notes; PR #43 is unchecked)", false],
  ["pending verification names a different item", "PR #43 (release notes; pending owner verification for PR #41)", true],
  ["pending verification names the linked item", "PR #43 (release notes; pending owner verification on PR #43)", false],
  ["only the second separately scoped qualifier names the linked item", "PR #43 (pending owner verification for PR #41; pending owner verification regarding PR #43)", false],
  ["pending verification names a list that includes the linked item", "PR #43 (release notes; pending owner verification regarding PR #41 and PR #43)", false],
  ["an independent unverified clause follows a conjunction", "PR #43: release proof and PR #42 is unverified", true],
  ["an independent unverified clause names the linked item", "PR #43: release proof but PR #43 is unverified", false],
  ["different PR has its own comma clause", "PR #43 release candidate, and PR #44 is eligible only if approved", true],
  ["generic label has a separate named item's clause", "Dashboard proof; Issue #44 stays open only if approved", true],
  ["same PR has a later explicitly named condition", "Dashboard proof; PR #43 is eligible only if approved", false],
  ["an independent clause is not a dependency before a later PR condition", "Dashboard proof only if PR #44 merges; PR #41 is open", false],
  ["quoted condition on a generic label", 'Dashboard proof "only if approved"', true],
  ["condition on a separate note instruction", "PR #43 (release candidate, after CI passed; see notes if needed)", true],
  ["independent instruction followed by a PR condition", "PR #43 (after CI passed; see notes if needed; only if approved)", false],
  ["negative approval condition", "PR #43 release candidate, not if approved", false],
  ["approval condition after a description", "PR #43 release candidate if approved", false],
  ["comma-delimited condition after a description", "PR #43 release candidate, if approved", false],
  ["dash-delimited condition after a description", "PR #43 release candidate — only if approved", false],
  ["comma before an approval condition", "PR #43, if approved", false],
  ["dash and an exclusive approval condition", "PR #43 — only if approved", false],
  ["parenthetical condition after a description", "PR #43 (release candidate, only if approved)", false],
  ["parenthetical condition without a separator", "PR #43 (release candidate only if approved)", false],
  ["verification explicitly lacks independence", "PR #43 (PR #43 is not independently verified)", false],
  ["verification is pending for the linked PR", "PR #43 (verification is pending for PR #43)", false],
  ["owner verification is still pending for the linked PR", "PR #43 (owner verification is still pending for PR #43)", false],
  ["no pending verification for the linked PR", "PR #43 (no pending owner verification for PR #43)", true],
  ["no unverified report for the linked PR", "PR #43 (no unverified report for PR #43)", true],
  ["no pending verification without a named PR", "PR #43 (no pending owner verification)", true],
  ["verification is no longer pending", "PR #43 (no longer pending owner verification for PR #43)", true],
  ["verification is not currently pending", "PR #43 (not currently pending owner verification for PR #43)", true],
  ["verification is not presently awaited", "PR #43 (not presently awaiting owner verification for PR #43)", true],
  ["verification is currently pending", "PR #43 (currently pending owner verification for PR #43)", false],
  ["approved after historical wait", "PR #43 did await owner approval but the owner has approved it", true],
  ["approved after earlier awaiting", "PR #43 was awaiting owner approval but the owner has approved it", true],
  ["historical wait without a completed approval", "PR #43 was awaiting owner approval", false],
  ["approval of another PR leaves the wait in place", "PR #43 was awaiting owner approval but the owner has approved another PR", false],
  ["completed approval with another verification pending",
    "PR #43 (was awaiting owner approval but the owner has approved it; still awaits owner verification)", false],
  ["earlier wait explicitly denied", "PR #43 didn't await owner approval, because approval was already recorded", true],
  ["Unicode contraction denies the earlier wait", "PR #43 didn’t await owner approval, because approval was already recorded", true],
  ["signed off after historical wait", "PR #43 (used to await owner approval; the owner has signed off)", true],
  ["current approval still awaited after historical wait", "PR #43 (did await owner approval; still awaits owner approval)", false],
  ["unverified claim is explicitly denied", "PR #43 (not an unverified claim for PR #43)", true],
  ["not any longer an unchecked report", "PR #43 (no longer an unchecked report for PR #43)", true],
  ["later pending verification survives a negated earlier note",
    "PR #43 (not an unverified claim for PR #43; pending owner verification for PR #43)", false],
  ["positive prerequisite after a negated addressed qualifier", "PR #43 (no pending owner verification for PR #43; verification is pending for PR #43)", false],
  ["parenthetical unless clause without a separator", "PR #43 (release candidate unless permission changes)", false],
  ["positive rehearsal phrase", "PR #43 (in a rehearsal)", false],
  ["negated rehearsal phrase", "PR #43 (not in a rehearsal)", true],
  ["denied past rehearsal phrase", "PR #43 (never in a staging rehearsal)", true],
  ["negated rehearsal with a real condition", "PR #43 (not in a rehearsal; only if approved)", false],
  ["quoted direct condition inside a parenthetical", 'PR #43 (release candidate "only if approved")', true],
  ["quoted approval condition", 'PR #43 "if approved"', true],
  ["explicitly unconditional label", "PR #43 with no approval condition", true],
])("Markdown direct conditions on linked subjects remain local for %s", (_name, label, confirmed) => {
  const link = `[${label}](${descriptiveCompletionSource})`;
  const checkedReference = { kind: "pull-request", number: 43, state: "closed" };
  const sibling = { kind: "pull-request", number: 41, state: "open" };
  const siblingSource = descriptiveCompletionRepo + "/pull/41#sibling_(41):proof";
  const siblingLink = `[PR #41](${siblingSource})`;
  const state = prepareLinkedAssertion(markdown.replace("working | wait", `PR #41 and ${link} are open. | wait`), [checkedReference]);
  const promoted = prepareLinkedAssertion(markdown.replace("PR #20 merged.", `The owner merged ${siblingLink} and ${link}.`)
    .replace("working | wait", "working | Inspect PR #43 and PR #41"), [checkedReference]);
  const retracted = prepareLinkedAssertion(markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-27: The owner merged ${siblingLink} and [PR #43](${descriptiveCompletionSource}).`,
    `- 2026-11-29: Correction to 2026-11-27: ${siblingLink} and ${link} were never merged.`,
    "", "## Owner decisions",
  ].join("\n")).replace("working | wait", "working | Inspect PR #43 and PR #41"), [checkedReference]);
  for (const result of [state.plain, state.observed]) {
    expect(result.references).toEqual(expect.arrayContaining([
      sibling, { ...checkedReference, state: confirmed ? "open" : "unknown" },
    ]));
  }
  for (const [phase, deliveryExpected] of [[promoted, confirmed], [retracted, !confirmed]] as const) {
    for (const result of [phase.plain, phase.observed, phase.checked]) {
      expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-41")?.source)
        .toBe(phase === promoted ? siblingSource : undefined);
      expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-43")?.source)
        .toBe(deliveryExpected ? descriptiveCompletionSource : undefined);
    }
    expect(phase.plain.references).toContainEqual({ ...checkedReference, state: deliveryExpected ? "merged" : "unknown" });
    expect(phase.observed.references).toEqual(phase.plain.references);
  }
  for (const phase of [state, promoted, retracted]) expect(phase.checked.references).toContainEqual(checkedReference);
});

test.each([
  ["PR #43 (locally, smoke test)", "unknown"],
  ["PR #43 (locally after smoke tests)", "unknown"],
  ["PR #43 (release candidate locally after smoke tests)", "unknown"],
  ["PR #43 (not locally after CI passed; see notes)", "open"],
  ["PR #43 (not locally after smoke tests)", "open"],
  ["PR #43 (not locally only if approved)", "unknown"],
  ["PR #43 not locally and only if approved", "unknown"],
  ["PR #43 (for PR #41, locally after smoke tests)", "open"],
  ["PR #43 (for PR #43, locally after smoke tests)", "unknown"],
  ["PR #43 (release candidate, locally)", "unknown"],
  ["PR #43 release candidate — locally", "unknown"],
  ["PR #43 release candidate locally", "unknown"],
  ["PR #43 release candidate, not locally", "open"],
  ['PR #43 release candidate "if approved"', "open"],
  ["PR #43 (release candidate, not locally)", "open"],
  ["PR #43 locally after smoke tests", "unknown"],
  ['PR #43 (the notes said "locally, smoke test")', "open"],
  ["PR #43 (not locally, checked on GitHub)", "open"],
])("Markdown State keeps a linked local annotation scoped for %s", (label, expected) => {
  const link = `[${label}](${descriptiveCompletionSource})`;
  const checkedReference = { kind: "pull-request", number: 43, state: "closed" };
  const body = markdown.replace("working | wait", `PR #41 and ${link} are open. | wait`);
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed]) {
    expect(result.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 41, state: "open" }, { ...checkedReference, state: expected },
    ]));
  }
  expect(checked.references).toContainEqual(checkedReference);
});

test.each([
  ["after the tests passed", "open"],
  ["after the tests pass", "unknown"],
  ["release candidate after the tests passed", "open"],
  ["release candidate after the tests pass", "unknown"],
  ["release candidate, after CI passed and smoke tests succeeded", "open"],
  ["release candidate, after CI passed and smoke tests are pending", "unknown"],
  ["(release candidate, after the tests passed)", "open"],
  ["(release candidate, after the tests pass)", "unknown"],
  ["release candidate after CI passed; see notes", "open"],
  ["(release candidate, after CI passed; see notes)", "open"],
  ["(release candidate, after CI passed - see notes)", "open"],
  ["(release candidate, after CI passes - see notes)", "unknown"],
  ["(release candidate, after CI passed, see notes)", "open"],
  ["(release candidate, after CI passed, tests are listed in the notes)", "open"],
  ["(release candidate, after CI passed, CI checks are recorded in the notes)", "open"],
  ["(release candidate, after CI passed, CI checks have not run)", "unknown"],
  ["(release candidate, after CI passed, see notes if needed)", "open"],
  ["(release candidate, after CI passed, smoke tests are pending)", "unknown"],
  ["(after CI passed, and the maintainer still has to sign off)", "unknown"],
  ["(after CI passed; the maintainer must still sign off)", "unknown"],
  ["(after CI passed; the reviewer has to still confirm)", "unknown"],
  ["(after CI passed; the reviewer has yet to confirm)", "unknown"],
  ["(after CI passed; the owner's sign-off is still pending)", "unknown"],
  ["(after CI passed, and the maintainer has signed off)", "open"],
  ["(after CI passed; the maintainer does not need to sign off)", "open"],
  ["(release candidate, after CI passes; see notes)", "unknown"],
  ["(release candidate, after CI passed; only if approved)", "unknown"],
  ["only after the tests passed", "unknown"],
])("Markdown linked State distinguishes completed from pending checks for %s", (description, expected) => {
  const link = `[PR #43 ${description}](${descriptiveCompletionSource})`;
  const body = markdown.replace("working | wait", `PR #41 and ${link} are open. | wait`);
  const checkedReference = { kind: "pull-request", number: 43, state: "closed" };
  const { plain, observed, checked } = prepareLinkedAssertion(body, [checkedReference]);
  for (const result of [plain, observed]) {
    expect(result.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 41, state: "open" }, { ...checkedReference, state: expected },
    ]));
    expect(result.deliveries.some(({ id }: { id: string }) => id === "pr-43")).toBe(false);
  }
  expect(checked.references).toContainEqual(checkedReference);
});

test("Markdown linked target scopes preserve a coordinated shared subject list", () => {
  const link = `[PR #43 (PR #41 and PR #43 are unverified)](${descriptiveCompletionSource})`;
  const body = markdown.replace("working | wait", `PR #41 and ${link} are open. | wait`);
  const { plain, observed } = prepareLinkedAssertion(body);
  for (const result of [plain, observed]) {
    expect(result.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 41, state: "open" }, { kind: "pull-request", number: 43, state: "unknown" },
    ]));
  }
});

test("Markdown State does not apply a generic link label's conflicting item qualifier to its destination", () => {
  const link = `[Dashboard proof for PR #41 only if approved](${descriptiveCompletionSource})`;
  const body = markdown.replace("working | wait", `PR #41 and ${link} are open. | wait`);
  const { plain, observed } = prepareLinkedAssertion(body);
  for (const result of [plain, observed]) {
    expect(result.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 41, state: "open" }, { kind: "pull-request", number: 43, state: "open" },
    ]));
  }
});

test.each([
  ["comma between independently addressed qualifiers", "pending owner verification for PR #41, pending owner verification for PR #43", false],
  ["conjunction between independently addressed qualifiers", "pending owner verification for PR #41 and pending owner verification for PR #43", false],
  ["comma and conjunction between different verification terms", "awaiting owner approval about PR #41, and pending owner verification for PR #43", false],
  ["independent qualifiers address only other items", "pending owner verification for PR #41, pending owner verification for PR #44", true],
  ["one qualifier addresses a shared list with the linked item", "pending owner verification for PR #41, PR #42 and PR #43", false],
  ["one qualifier addresses a shared list without the linked item", "pending owner verification for PR #41 and PR #42", true],
  ["pending predicate follows the named verification target", "owner verification for PR #43 is pending", false],
  ["pending predicate follows another verification target", "owner verification for PR #41 is still pending", true],
  ["possessive verification subject", "the owner’s review for PR #43 is still pending", false],
  ["verification has yet to happen", "PR #43 has not been independently verified", false],
  ["independent verification has yet to occur", "PR #43 has yet to be independently checked", false],
  ["independent verification is awaited", "PR #43 is awaiting independent verification", false],
  ["a different item's verification is awaited", "PR #41 is awaiting independent verification", true],
  ["completed independent verification", "PR #43 has been independently verified", true],
  ["explicitly non-pending verification", "owner verification for PR #43 is not pending", true],
  ["only another item is pending verification", "owner verification is pending only for PR #41", true],
  ["only the linked item is pending verification", "owner verification is pending specifically for PR #43", false],
  ["only after the scope preposition names another item", "owner verification is pending for only PR #41", true],
  ["target repeats its preposition", "pending owner verification for PR #41 and for PR #43", false],
  ["target repeats its preposition after also", "pending owner verification for PR #41 and also for PR #43", false],
  ["the linked item is first in a repeated-preposition list", "pending owner verification for PR #43 and also for PR #41", false],
  ["verification predicate follows a repeated-preposition list", "owner verification for PR #41 and for PR #43 is pending", false],
  ["verification predicate follows an ordinary shared list", "owner verification for PR #41 and PR #43 is pending", false],
  ["unfinished verification without an adverb", "PR #43 has not yet been verified", false],
  ["verification yet to occur without an adverb", "PR #43 has yet to be verified", false],
  ["unfinished verification of a different item", "PR #41 has not yet been verified", true],
  ["completed verification without an adverb", "PR #43 has been verified", true],
  ["verification remains outstanding", "owner verification for PR #43 is still outstanding", false],
  ["verification is currently outstanding", "owner verification for PR #43 is currently outstanding", false],
  ["another item's verification remains outstanding", "owner verification for PR #41 is still outstanding", true],
  ["the linked item awaits approval", "PR #43 still awaits owner approval", false],
  ["another item awaits approval", "PR #41 still awaits owner approval", true],
  ["the linked item's approval is complete", "owner approval for PR #43 is complete", true],
  ["both quantified targets include the linked item", "verification for both PR #41 and PR #43 is pending", false],
  ["all quantified targets exclude the linked item", "verification for all PR #41 and PR #42 is pending", true],
  ["the verification predicate follows the final list comma", "verification for PR #41, and PR #43, is pending", false],
  ["the verification predicate after a list comma names only other items", "verification for PR #41, and PR #42, is pending", true],
  ["the verification predicate after a list comma is complete", "verification for PR #41, and PR #43, is complete", true],
  ["the linked item still needs verification", "PR #43 still needs verification", false],
  ["the linked item requires independent confirmation", "PR #43 still requires independent confirmation", false],
  ["a different item still needs verification", "PR #41 still needs verification", true],
  ["the linked item has never been verified", "PR #43 has never been verified", false],
  ["the linked item has never been independently checked", "PR #43 has never been independently checked", false],
  ["the linked item has been verified already", "PR #43 has already been verified", true],
  ["as-well-as targets include the linked item", "verification for PR #41 as well as PR #43 is pending", false],
  ["as-well-as targets include the linked item first", "verification for PR #43 as well as PR #41 is pending", false],
  ["as-well-as targets name only other items", "verification for PR #41 as well as PR #42 is pending", true],
  ["quantified named subjects include the linked item", "both PR #41 and PR #43 still await owner approval", false],
  ["three quantified named subjects include the linked item", "all PR #41, PR #42 and PR #43 still await owner approval", false],
  ["quantified named subjects name only other items", "all PR #41 and PR #42 still await owner approval", true],
  ["independent awaiting predicate belongs to another item", "release proof and PR #42 still awaits owner approval", true],
  ["plural present targets need approval", "both PR #41 and PR #43 need owner approval", false],
  ["plural present targets currently require verification", "both PR #41 and PR #43 currently require verification", false],
  ["plural approval targets omit the linked item", "both PR #41 and PR #42 need owner approval", true],
  ["past verification requirement has been satisfied", "PR #43 did need verification but verification is complete", true],
  ["along-with verification targets include the link", "verification for PR #41 along with PR #43 is pending", false],
  ["together-with targets use commas", "verification for PR #41, together with PR #43, is pending", false],
  ["together-with targets omit the linked item", "verification for PR #41, together with PR #42, is pending", true],
  ["contracted unfinished verification", "PR #43 hasn't yet been verified", false],
  ["curly contraction marks actor verification unfinished", "PR #43 hasn’t yet been independently verified", false],
  ["the linked item still needs further verification", "PR #43 still needs further verification", false],
  ["the linked item still needs to be verified", "PR #43 still needs to be verified", false],
  ["multiple linked targets need to be independently confirmed", "both PR #41 and PR #43 need to be independently confirmed", false],
  ["the linked item needs to receive approval", "PR #43 still needs to receive owner approval", false],
  ["another item still needs to be verified", "PR #41 still needs to be verified", true],
  ["the linked item no longer needs to be verified", "PR #43 no longer needs to be verified", true],
  ["the prior need to be verified was satisfied", "PR #43 did need to be verified but verification is complete", true],
  ["verification obligation with still before must", "PR #43 still must be verified", false],
  ["verification obligation with still after must", "PR #43 must still be independently confirmed", false],
  ["verification obligation expressed as has to", "PR #43 has to be verified", false],
  ["verification obligation for a shared plural subject", "both PR #41 and PR #43 have to receive owner approval", false],
  ["verification obligation in an actively required predicate", "PR #43 is required to be verified", false],
  ["verification obligation in a named addressed predicate", "is required to be verified for PR #43", false],
  ["verification obligation names only an independent target", "PR #41 must be verified", true],
  ["verification obligation's shared list excludes the link", "both PR #41 and PR #42 have to receive owner approval", true],
  ["verification obligation is no longer active", "PR #43 no longer has to be verified", true],
  ["verification obligation in a past tense was completed", "PR #43 previously had to be verified but verification is complete", true],
  ["verification obligation in an emphatic past tense was completed", "PR #43 did have to be verified but verification is complete", true],
  ["verification obligation is explicitly negated", "PR #43 was not required to be verified", true],
  ["the linked item has not yet received approval", "PR #43 has not yet received owner approval", false],
  ["contracted missing approval", "PR #43 hasn't yet received owner approval", false],
  ["approval has now been received", "PR #43 has now received owner approval", true],
  ["missing approval qualifies another actor", "PR #41 has not yet received owner approval", true],
  ["the repeated-preposition list names only other items", "pending owner verification for PR #41 and for PR #42", true],
  ["the differently addressed second qualifier is quoted", 'pending owner verification for PR #41, "pending owner verification for PR #43"', true],
])("Markdown linked uncertainty preserves independently addressed clauses and lists for %s", (_name, text, confirmed) => {
  const link = `[PR #43 (${text})](${descriptiveCompletionSource})`;
  const siblingSource = descriptiveCompletionRepo + "/pull/41#sibling_(41):proof";
  const precedingSource = descriptiveCompletionRepo + "/pull/41#a-sibling_(41):proof";
  const sibling = `[PR #41](${siblingSource})`;
  const checkedReference = { kind: "pull-request", number: 43, state: "closed" };
  const state = prepareLinkedAssertion(markdown.replace("working | wait", `PR #41 and ${link} are open. | wait`), [checkedReference]);
  const delivery = prepareLinkedAssertion(markdown.replace("PR #20 merged.", `The owner merged ${sibling} and ${link}.`), [checkedReference]);
  const correction = prepareLinkedAssertion(markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-27: The owner merged ${sibling} and [PR #43](${descriptiveCompletionSource}).`,
    `- 2026-11-27: The owner merged [PR #41](${precedingSource}).`,
    `- 2026-11-29: Correction to 2026-11-27: ${sibling} and ${link} were never merged.`,
    "", "## Owner decisions",
  ].join("\n")), [checkedReference]);
  for (const result of [state.plain, state.observed]) {
    expect(result.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 41, state: "open" }, { ...checkedReference, state: confirmed ? "open" : "unknown" },
    ]));
  }
  for (const [phase, record, expectedSiblingSource] of [[delivery, confirmed, siblingSource], [correction, !confirmed, precedingSource]] as const) {
    for (const result of [phase.plain, phase.observed, phase.checked]) {
      expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-41")?.source).toBe(expectedSiblingSource);
      expect(result.deliveries.find(({ id }: { id: string }) => id === "pr-43")?.source).toBe(record ? descriptiveCompletionSource : undefined);
    }
  }
  for (const phase of [state, delivery, correction]) expect(phase.checked.references).toContainEqual(checkedReference);
});

test("balanced linked evidence preserves correction and comparison scope in both Markdown inputs", () => {
  const repository = "https://github.com/example/work";
  const a = `${repository}/pull/46#a-proof_(A):details`;
  const z = `${repository}/pull/46#z-proof_(Z):details`;
  const foreign = "https://github.com/example/other/pull/46#foreign_(46):details";
  const body = markdown.replace(/## Reports[\s\S]*?## Owner decisions/, ["## Reports",
    `- 2026-11-27: The owner merged [PR #46](<${a}>); compare with [PR #46](<${foreign}>).`,
    `- 2026-11-27: The owner merged [PR #46](<${z}>).`,
    `- 2026-11-29: Correction to 2026-11-27: [PR #46](<${z}>) was never merged.`,
    "", "## Owner decisions",
  ].join("\n"));
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  const plain = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  expect(plain.deliveries).toMatchObject([{ id: "pr-46", source: a }]);
  expect(observed.deliveries).toEqual(plain.deliveries);
  expect(observed.references).toEqual(plain.references);
});

test("a linked CI badge supplies the outer PR identity and complete evidence in both Markdown inputs", () => {
  const repository = "https://github.com/example/work";
  const stateUrl = repository + "/pull/42";
  const deliveryUrl = repository + "/pull/43#event_(43):details";
  const badge = (destination: string) => `[![CI passed](https://img.shields.io/badge/ci-pass-green)](${destination})`;
  const body = markdown.replace("working | wait", `${badge(stateUrl)} is open. | wait`)
    .replace("PR #20 merged.", `The owner merged ${badge(deliveryUrl)}.`);
  const args = ["--workspace", "local", "--workstream", "mac", "--source", "Mac status", "--ledger-url", ledgerUrl,
    "--observed-at", observedAt];
  const plain = prepared(body, ["--markdown", ...args]);
  const observed = prepared({ repository, markdown: body, references: [] }, ["--markdown-observations", ...args]);
  for (const result of [plain, observed]) {
    expect(result.references).toEqual(expect.arrayContaining([
      { kind: "pull-request", number: 42, state: "open" }, { kind: "pull-request", number: 43, state: "merged" },
    ]));
    expect(result.deliveries).toContainEqual(expect.objectContaining({ id: "pr-43", title: "PR #43 merged", source: deliveryUrl }));
  }
});

test("links inside code and negated draft creation do not establish forge facts", () => {
  const body = markdown.replace("| #163 Cookie wait", "| #42 Release")
    .replace("working | wait", "Issue #42 is closed. Draft PR #43 was never actually created. Draft PR #44. | " +
      "\x60Use [the PR](https://github.com/example/work/pull/42)\x60");
  const args = ["--workspace", "local", "--workstream", "mac",
    "--source", "Mac status", "--ledger-url", ledgerUrl, "--observed-at", observedAt];
  const report = prepared(body, ["--markdown", ...args]);
  expect(report.sessions[0].reference).toEqual({ kind: "issue", number: 42, state: "closed" });
  expect(report.references).toEqual(expect.arrayContaining([
    { kind: "pull-request", number: 43, state: "unknown" }, { kind: "pull-request", number: 44, state: "draft" },
  ]));
  const checkedState = { kind: "pull-request", number: 43, state: "open" };
  const observed = prepared({ repository: "https://github.com/example/work", markdown: body, references: [checkedState] },
    ["--markdown-observations", ...args]);
  expect(observed.references).toContainEqual(checkedState);
  expect(observed.sessions[0].reference).toEqual(report.sessions[0].reference);
});
