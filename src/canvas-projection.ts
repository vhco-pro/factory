import { evidenceUrl, localEvidence, observationCurrent, type ContextInventory } from "./context";
import { referenceAt, referenceUrl } from "./forge";
import { archivedActivity } from "./ledger";
import { ownerHolds } from "./history";
import { reportDevice, type FilterRow } from "./filters";
import type { FactoryReport } from "./view";
import type { CanvasNode, CanvasEdge, CanvasGraph } from "./canvas-model";
import { acceptanceDraft, holdAcceptanceDraft } from "./decision-draft";

export function projectCanvas(report: FactoryReport, context: ContextInventory, now: number, ledgerUrl?: string,
    membership = new Set([report.workstreamId])): CanvasGraph {
  const { workstreamId: workstream, referenceRepository: repository } = report;
  const root = `workstream:${workstream}`;
  const nodes = new Map<string, CanvasNode>();
  const edges = new Map<string, CanvasEdge>();
  const issueNodes = new Map<string, string>();
  const sessions = new Map(report.sessions.map((session) => [session.id, session]));
  const holds = new Set(ownerHolds(report.queue ?? []).map(({ number }) => number));
  function node(id: string, title: string, status: string, kind: string, options: Partial<CanvasNode> = {}, info?: Partial<FilterRow>) {
    const ref = options.target && /\/([1-9]\d*)$/u.exec(options.target)?.[1];
    const qualified = ref && options.target?.replace(/^https:\/\/github\.com\//u, "").replace(/\/(?:pull|issues)\//u, "#");
    nodes.set(id, { id, title, status, ...options, row: { kind, status, workstream, device: "No device", finished: false,
      archived: false, search: [title, options.note ?? "", qualified ?? "", options.target ?? "", ref ? `#${ref}` : ""], ...info } });
  }
  function edge(from: string, to: string, kind: CanvasEdge["kind"], options: Pick<CanvasEdge, "state" | "source"> = {}) {
    if (from === to || !nodes.has(from) || !nodes.has(to)) return;
    const id = `${kind}:${from}>${to}`;
    const previous = edges.get(id);
    if (previous?.source && options.source && (previous.state !== options.state || previous.state === "conflict")) {
      edges.set(id, { ...previous, state: "conflict", otherSources: [...(previous.otherSources ?? []), options.source] });
    } else if (!previous || options.source) edges.set(id, { id, from, to, kind, ...options });
  }
  const sameRepository = (input: string | undefined) => {
    const ref = input && referenceAt(repository, input);
    return ref && repository ? referenceUrl(repository.toLowerCase(), ref.kind, ref.number) : undefined;
  };
  node(root, report.source, "workstream", "workstream", { source: evidenceUrl(ledgerUrl) });
  for (const ticket of report.queue ?? []) {
    const target = repository && referenceUrl(repository.toLowerCase(), "issue", ticket.number);
    const hold = holds.has(ticket.number);
    const key = `ticket:${ticket.number}`;
    node(key, ticket.title, hold ? "awaiting-owner" : "queued", "ticket", { note: ticket.next, source: target,
      target, hold: hold ? ticket.number : undefined }, { status: "queued", device: reportDevice(sessions.get(ticket.sessionId ?? "")?.host) });
    if (target) issueNodes.set(target, key);
    edge(key, root, "belongs-to");
  }
  for (const session of report.sessions) {
    const target = repository && session.reference && referenceUrl(repository.toLowerCase(), session.reference.kind, session.reference.number);
    const key = `session:${session.id}`;
    node(key, session.name, session.state, "session", { note: session.activity, next: session.next, owner: session.owner, source: target ?? evidenceUrl(ledgerUrl), target,
      blockers: session.blockers.filter(({ id }) => !sessions.has(id) || /^\d+$/u.test(id)).map(({ label }) => label) },
    { device: reportDevice(session.host), archived: session.archived ?? archivedActivity(session.activity), finished: session.state === "done" });
    const ticket = target && issueNodes.get(target);
    if (ticket?.startsWith("ticket:")) edge(key, ticket, "session-for");
    if (target && !issueNodes.has(target)) issueNodes.set(target, key);
    edge(key, root, "belongs-to");
  }
  for (const session of report.sessions) {
    for (const blocker of session.blockers) {
      if (!/^\d+$/u.test(blocker.id)) edge(`session:${session.id}`, `session:${blocker.id}`, "depends-on",
        { state: session.state === "blocked" ? "blocked" : "unverified" });
    }
  }
  for (const question of report.questions) {
    const target = sameRepository(question.target ?? undefined) ?? sameRepository(question.source);
    const key = `question:${question.id}`;
    node(key, question.title, "open", "question", { note: question.reason, questionId: question.id,
      source: evidenceUrl(question.source), target }, { device: reportDevice(sessions.get(question.sessionId ?? "")?.host) });
    const item = (target && issueNodes.get(target)) || (question.sessionId && `session:${question.sessionId}`);
    edge(key, item || root, item ? "decision-for" : "belongs-to");
  }
  for (const decision of report.decisions) {
    const key = `decision:${decision.id}`;
    node(key, decision.title, "recorded", "question", { source: sameRepository(decision.source) ? evidenceUrl(decision.source) : undefined }, { finished: true });
    edge(key, root, "belongs-to");
  }
  for (const run of report.recordedRuns ?? []) {
    const key = `run:${run.id}`;
    const target = sameRepository(run.workItem);
    node(key, run.title, run.state, "run", { source: evidenceUrl(run.evidence), note: run.detail, target },
      { device: reportDevice(run.device), finished: run.state === "done" || run.state === "cancelled" });
    const item = target && issueNodes.get(target);
    edge(key, item || root, item ? "run-for" : "belongs-to");
  }
  const proposals = new Map<string, Set<string>>();
  function recordProposal(target: string, revision?: string) {
    const versions = proposals.get(target) ?? new Set<string>();
    if (revision) versions.add(revision.toLowerCase());
    proposals.set(target, versions);
  }
  for (const hold of report.queue ?? []) {
    if (repository && hold.next?.match(/\bawaits (?:owner )?acceptance\b/iu)) {
      recordProposal(referenceUrl(repository.toLowerCase(), "issue", hold.number), holdAcceptanceDraft(hold, repository)?.revision);
    }
  }
  for (const question of report.questions) {
    const target = sameRepository(question.target ?? undefined) ?? sameRepository(question.source);
    const revision = acceptanceDraft(question, repository)?.revision ?? question.targetRevision;
    if (target && revision && /^[a-f0-9]{7,40}$/iu.test(revision)) recordProposal(target, revision);
  }
  for (const dependency of context.dependencies) {
    const source = localEvidence(dependency.source, workstream, membership);
    const from = issueNodes.get(dependency.from);
    if (!source || !from) continue;
    const proposal = proposals.get(dependency.from);
    const exactProposal = !proposal && dependency.proposalRevision === undefined ||
      proposal?.size === 1 && dependency.proposalRevision !== undefined && proposal.has(dependency.proposalRevision);
    const state = observationCurrent(source, now) && (dependency.state !== "satisfied" || exactProposal) ? dependency.state : "unverified";
    const to = issueNodes.get(dependency.to) ?? `reference:${dependency.to}`;
    if (!nodes.has(to)) node(to, dependency.title, "reference", "ticket", { source: dependency.to, target: dependency.to }, { status: "queued" });
    edge(from, to, "depends-on", { source, state });
  }
  return { root, nodes: [...nodes.values()], edges: [...edges.values()] };
}

