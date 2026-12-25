// Workstream reports for the design lab. Each one is published through Factory's
// own private API (validation, store, canvas projection, decision evidence), so
// the designs read exactly the PrivateView the product serves.
export const scenarios = {
  busy: "Busy: 12 work items, 3 decisions, chains, a conflict and a fan-out",
  fixture: "Factory's browser fixture: #318 with 94 dependencies and a cycle",
  quiet: "Quiet: nothing needs the owner",
  empty: "Empty: no report published yet",
  stale: "Stale: the report is older than its allowed age",
  loading: "Loading: the first read takes six seconds",
  error: "Error: the view cannot be read",
} as const;
export type Scenario = keyof typeof scenarios;

const repository = "https://github.com/example/platform";
const issue = (number: number) => `${repository}/issues/${number}`;
const pull = (number: number) => `${repository}/pull/${number}`;

export function busy(workstream: string, now: number) {
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const session = (id: string, name: string, state: string, activity: string, next: string, extra: Record<string, unknown> = {}) => ({
    id, name, state, activity, next, owner: "None", blockers: [], host: "fedora-43", harness: "Claude Code", checkedAt: at(4), ...extra });
  const open = (number: number) => ({ kind: "issue", number, state: "open" });
  const report = {
    schemaVersion: 1, workspaceId: "lab", workstreamId: workstream, source: "Platform release 0.9", observedAt: at(3), historyCoverage: "complete",
    referenceRepository: repository,
    sessions: [
      session("guide", "Trim the upgrade guide", "attention", "Draft is ready except for the list of supported upgrade paths.",
        "Finish the guide once the scope is chosen.", { owner: "Choose which upgrade paths to cover.", reference: open(431), host: "Mac", harness: "Codex" }),
      session("reload", "Fix the config reload race", "active", "Second review round: one finding left on the lock ordering.",
        "Address the finding and request the re-check.", { reference: open(444) }),
      session("nightly", "Move the nightly job to the new runner", "active", "Rehearsing the cutover on a copy of the schedule.",
        "Switch the schedule after the rehearsal passes.", { owner: "Confirm the one-night pause.", reference: open(455), checkedAt: at(9) }),
      session("licences", "Audit third-party licences", "active",
        "Comparing the dependency tree of every shipped image with the approved licence list, including transitive modules pulled in by the build tooling.",
        "Report anything outside the approved list.", { reference: open(461), checkedAt: at(47) }),
      session("suite", "Speed up the integration suite", "active", "Splitting the slowest package into parallel groups.", "Measure the suite on a quiet host.", { reference: open(463) }),
      session("arm", "Fix the flaky upload test on the ARM runner", "failed", "The third rerun failed with the same timeout.",
        "Capture a network trace on the ARM runner.", { reference: open(449), checkedAt: at(26) }),
      session("mirror", "Mirror images to the second registry", "blocked", "Mirror script works against the test registry.",
        "Run the full mirror when the quota is raised.", { reference: open(447), blockers: [{ id: "vendor-quota", label: "Registry quota from the vendor" }], host: "Mac", harness: "Codex" }),
      session("bench", "Benchmark the cold start", "unknown", "No report since the host restarted.", "Check that the session is still alive.", { checkedAt: null }),
      session("images", "Pin the base images", "done", "All images build from pinned digests.", "Nothing further.", { reference: { kind: "pull-request", number: 401, state: "merged" } }),
      session("health", "Add the health endpoint", "done", "Endpoint is merged and documented.", "Nothing further.", { reference: { kind: "pull-request", number: 405, state: "merged" } }),
      session("contributor", "Refresh the contributor guide", "done", "Guide matches the current setup steps.", "Nothing further.", { archived: true }),
    ],
    queue: [
      { number: 412, title: "Rotate the signing key before release", next: "Reviewed draft 4be19c07 awaits acceptance.", sessionId: null },
      { number: 431, title: "Trim the upgrade guide", next: "Finish the guide once the scope is chosen.", sessionId: "guide" },
      { number: 420, title: "Publish the 0.9 release notes", next: "Publish with the release candidate.", sessionId: null },
      { number: 438, title: "Cut the release candidate", next: "Tag the candidate when both dependencies land.", sessionId: null },
      { number: 447, title: "Mirror images to the second registry", next: "Run the full mirror when the quota is raised.", sessionId: "mirror" },
      { number: 444, title: "Fix the config reload race", next: "Address the finding and request the re-check.", sessionId: "reload" },
      { number: 455, title: "Move the nightly job to the new runner", next: "Switch the schedule after the rehearsal passes.", sessionId: "nightly" },
      { number: 461, title: "Audit third-party licences", sessionId: "licences" },
      { number: 463, title: "Speed up the integration suite", sessionId: "suite" },
      { number: 449, title: "Fix the flaky upload test on the ARM runner", next: "Capture a network trace on the ARM runner.", sessionId: "arm" },
      { number: 470, title: "Refresh the sample configuration files", next: "Pick up after the release candidate.", sessionId: null },
      { number: 471, title: "Add a dark theme to the documentation site", sessionId: null },
    ],
    questions: [
      { id: "guide-scope", sessionId: "guide", title: "Which upgrade paths should the guide cover?",
        reason: "Covering every 0.x release doubles the guide and its test matrix.", target: issue(431), channel: "Workstream chat",
        recommendation: "Cover upgrades from 0.8 only.", options: [
          { id: "narrow", label: "From 0.8 only", detail: "One tested path. Older installs upgrade to 0.8 first.", reply: "431 from-0.8", recommended: true },
          { id: "wide", label: "From 0.6 and newer", detail: "Three tested paths and a longer guide.", reply: "431 from-0.6" }] },
      { id: "nightly-pause", sessionId: "nightly", title: "May the nightly job pause for one night?",
        reason: "The cutover needs the old runner drained, so one nightly run is skipped.", target: issue(455), channel: "Workstream chat", options: [
          { id: "yes", label: "Yes, pause tonight", detail: "Cut over tonight and resume tomorrow.", reply: "455 pause-ok" },
          { id: "no", label: "No, wait for the weekend", detail: "Keep the nightly run and cut over on Saturday.", reply: "455 weekend" }] },
    ],
    deliveries: [
      { id: "health-merged", title: "PR #405 merged", recordedAt: at(55), source: pull(405), detail: "The API answers on the health path and the chart probes it." },
      { id: "flag-removed", title: "PR #409 merged", recordedAt: at(330), source: pull(409), detail: "The legacy scheduler flag and its documentation are gone." },
      { id: "images-pinned", title: "PR #401 merged", recordedAt: at(400), source: pull(401), detail: "Every image builds from a pinned digest." },
      { id: "guide-refreshed", title: "Contributor guide refreshed", recordedAt: at(1700), source: pull(398), detail: "Setup steps match the current tooling." },
    ],
    decisions: [
      { id: "reload-round-2", title: "Review the reload fix a second time", recordedAt: at(140), detail: "The first fix changed the lock order, so the reviewer re-checks the whole path.", source: issue(444) },
      { id: "digest-policy", title: "Pin base images by digest", recordedAt: at(420), detail: "A bot moves the digests. Tags stay in the documentation only." },
      { id: "notes-cite-guide", title: "Release notes link the upgrade guide", recordedAt: at(1500), detail: "The notes carry no upgrade steps of their own.", source: issue(420) },
      { id: "rc-gate", title: "The candidate needs notes and the reload fix", recordedAt: at(3000), detail: "Nothing else gates the tag." },
    ],
    recordedRuns: [
      { id: "ci-444", title: "CI for the reload fix, round 2", state: "active", time: at(12), device: "fedora-43", evidence: `${repository}/actions/runs/9044`, workItem: issue(444) },
      { id: "arm-rerun-3", title: "ARM upload test, rerun 3", state: "failed", time: at(26), device: "arm-runner", evidence: `${repository}/actions/runs/9031`, workItem: issue(449), detail: "Timed out after 600 seconds." },
      { id: "nightly-rehearsal", title: "Nightly rehearsal on the new runner", state: "done", time: at(95), device: "fedora-43", workItem: issue(455) },
      { id: "rc-build", title: "Release candidate build", state: "done", time: at(610), device: "fedora-43", evidence: `${repository}/actions/runs/8990`, workItem: issue(438) },
    ],
  };
  const source = (excerpt: string, url: string, minutesAgo = 20) => ({ kind: "issue", url, scope: [workstream], digest: "c".repeat(64),
    checkedAt: at(minutesAgo), expiresAt: new Date(now + 6 * 3600_000).toISOString(), excerpt });
  const context = { dependencies: [
    { from: issue(438), to: issue(420), title: "Publish the 0.9 release notes", state: "blocked", source: source("The tag waits for the published notes.", issue(438) + "#issuecomment-11") },
    { from: issue(438), to: issue(444), title: "Fix the config reload race", state: "blocked", source: source("Do not tag before the reload fix is merged.", issue(438) + "#issuecomment-12") },
    { from: issue(420), to: issue(431), title: "Trim the upgrade guide", state: "blocked", source: source("The notes link the guide, so the guide lands first.", issue(420) + "#issuecomment-4") },
    { from: issue(420), to: issue(412), title: "Rotate the signing key before release", state: "blocked", source: source("The notes name the new key fingerprint.", issue(420) + "#issuecomment-5") },
    { from: issue(444), to: pull(436), title: "Lock helper refactor", state: "base-available", source: source("Rebased on the lock helper from PR 436.", issue(444) + "#issuecomment-9", 70) },
    { from: issue(447), to: pull(390), title: "Registry client upgrade", state: "satisfied", source: source("Merged. The mirror script uses the new client.", issue(447) + "#issuecomment-2", 300) },
    { from: issue(463), to: issue(444), title: "Fix the config reload race", state: "blocked", source: source("The suite split touches the same test helpers.", issue(463) + "#issuecomment-3") },
    { from: issue(463), to: issue(444), title: "Fix the config reload race", state: "unverified", source: source("Probably independent after the helper refactor.", issue(463) + "#issuecomment-6", 15) },
    ...Array.from({ length: 12 }, (_, index) => ({ from: issue(438), to: pull(500 + index), title: `Changelog entry ${index + 1}`, state: "unverified",
      source: source("Listed in the release checklist.", issue(438) + "#issuecomment-20", 240) })),
  ], rulings: [] };
  return { report, context, repository };
}

export function quiet(workstream: string, now: number) {
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const base = { owner: "None", blockers: [], host: "fedora-43", harness: "Claude Code", checkedAt: at(2) };
  return { repository, context: { dependencies: [], rulings: [] }, report: {
    schemaVersion: 1, workspaceId: "lab", workstreamId: workstream, source: "Documentation refresh", observedAt: at(2), historyCoverage: "complete", referenceRepository: repository,
    sessions: [
      { ...base, id: "guides", name: "Rewrite the install guides", state: "active", activity: "Checking each command on a clean machine.", next: "Open the pull request.", reference: { kind: "issue", number: 601, state: "open" } },
      { ...base, id: "reference", name: "Regenerate the API reference", state: "active", activity: "Fixing two schema descriptions.", next: "Regenerate and compare." },
      { ...base, id: "links", name: "Fix broken links", state: "done", activity: "All links resolve.", next: "Nothing further." },
    ],
    queue: [{ number: 601, title: "Rewrite the install guides", sessionId: "guides" }, { number: 602, title: "Retake the screenshots", next: "Start after the install guides.", sessionId: null }],
    questions: [], decisions: [],
    deliveries: [{ id: "links-fixed", title: "Broken links fixed", recordedAt: at(90), source: pull(598), detail: "Forty-one links updated." }],
  } };
}

// The same shape as the triage fixture in tests/browser-server.ts, which the Canvas interface document names as its verification case.
export function fixture(workstream: string, now: number) {
  const observedAt = new Date(now - 60_000).toISOString();
  const work = "https://github.com/example/work";
  const subject = work + "/issues/318";
  const source = { kind: "issue", url: subject + "#issuecomment-99", scope: [workstream], digest: "b".repeat(64),
    checkedAt: observedAt, expiresAt: new Date(now + 3600_000).toISOString(), excerpt: "Use PR 340 as the integration base." };
  const session = { activity: "Reported status", blockers: [], next: "Inspect the dashboard", owner: "None", host: "Fedora", harness: "Codex", checkedAt: observedAt };
  return { repository: work, context: {
    dependencies: [{ from: subject, to: work + "/pull/340", title: "Cleanup integration base", state: "base-available", source },
      { from: subject, to: work + "/issues/319", title: "Cycle partner", state: "blocked", source },
      { from: work + "/issues/319", to: subject, title: "Scratch placement", state: "blocked", source },
      ...Array.from({ length: 92 }, (_, index) => ({ from: subject, to: `${work}/pull/${5100 + index}`, title: `Fixture dependency ${index + 1}`, state: "unverified", source }))],
    rulings: [{ id: "earlier", title: "Use direct command recovery", subject, key: "recovery", revision: "standing", source,
      relatedTo: { subject, key: "revision-acceptance", revision: "90e3aa78" } }] },
  report: {
    schemaVersion: 1, workspaceId: "lab", workstreamId: workstream, source: "Fixture workstream", observedAt, historyCoverage: "unknown", referenceRepository: work,
    sessions: [{ ...session, id: "scratch-worker", name: "Scratch worker", state: "active", reference: { kind: "issue", number: 318, state: "open" } }],
    queue: [{ number: 318, title: "Scratch placement", next: "Reviewed scope awaits acceptance at local `90e3aa78`.", sessionId: null },
      { number: 319, title: "Cycle partner", next: "Review reciprocal links", sessionId: null },
      { number: 168, title: "Search measurement", next: "Reviewed draft 89e772f6 awaits acceptance.", sessionId: null },
      { number: 320, title: "Check assigned placement", sessionId: "scratch-worker" }],
    questions: [{ id: "question-1", sessionId: null, title: "Scratch placement awaits acceptance at local `90e3aa78`.",
      reason: "Reviewed scope awaits acceptance at local `90e3aa78`.", source: subject, options: [] }],
    deliveries: [{ id: "delivery", title: "PR #44 merged", recordedAt: observedAt, source: work + "/pull/44", detail: "Published the exact build" }],
    decisions: [],
    recordedRuns: [{ id: "run", title: "CI run #44", state: "done", time: observedAt, device: "Fedora", evidence: work + "/actions/runs/44", workItem: work + "/issues/318" }],
  } };
}
