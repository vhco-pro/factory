import { createHash } from "node:crypto";
import { acceptanceDraft, holdAcceptanceDraft } from "./decision-draft";
import { referenceAt, referenceUrl } from "./forge";
import type { HubReport } from "./ledger";

type Target = { subject: string; key: string; revision: string };
export type SourceEvidence = { kind: "issue" | "spec" | "ledger"; url: string; excerpt: string;
  digest: string; checkedAt: string; expiresAt: string };
type ScopedSource = SourceEvidence & { scope: string[] };
type Ruling = Target & { id: string; title: string; source: ScopedSource; replaces?: string; relatedTo?: Target };
type Binding = Target & { questionId: string; questionDigest: string; source: ScopedSource };
type HoldBinding = Target & { issueNumber: number; holdDigest: string; source: ScopedSource };
export type ContextDependency = { from: string; to: string; title: string;
  state: "blocked" | "base-available" | "satisfied" | "unverified"; source: ScopedSource; proposalRevision?: string };
export type ContextInventory = { rulings: Ruling[]; bindings: Binding[]; holdBindings: HoldBinding[]; dependencies: ContextDependency[] };
export type EvidenceRow = { title: string; revision: string; subject: string; key: string;
  state: "current" | "superseded" | "conflict" | "unverified" | "related"; source: SourceEvidence; replacement?: string; stale?: true };
export type DecisionEvidence = { rows: EvidenceRow[]; coverage: HubReport["historyCoverage"] };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a context record");
  return value as Record<string, unknown>;
}

function line(value: unknown, limit: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit || /[\u0000-\u001f]/u.test(value)) {
    throw new Error("Invalid context text");
  }
  return value;
}

function checked(value: unknown, pattern: RegExp): string {
  const result = line(value, 120);
  if (!pattern.test(result)) throw new Error("Invalid context identity");
  return result;
}

const id = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/u;
const hex = /^[a-f0-9]{64}$/u;
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;

export function evidenceUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2000 || /[\s\u0000-\u001f]/u.test(value)) return;
  const url = URL.parse(value);
  return url?.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
}

function address(value: unknown) {
  const url = evidenceUrl(value);
  if (!url) throw new Error("Context evidence needs an HTTPS source");
  return url;
}

function source(value: unknown): ScopedSource {
  const entry = object(value);
  const { kind } = entry;
  if (kind !== "issue" && kind !== "spec" && kind !== "ledger") throw new Error("Unknown context source");
  const scope = Array.isArray(entry.scope) && entry.scope.length && entry.scope.length <= 25 ? entry.scope.map((part) => checked(part, id)) : [];
  if (!scope.length || new Set(scope).size !== scope.length) throw new Error("Context evidence needs a disclosure scope");
  const checkedAt = checked(entry.checkedAt, instant);
  const expiresAt = checked(entry.expiresAt, instant);
  if (!(Date.parse(expiresAt) > Date.parse(checkedAt))) throw new Error("Invalid context observation period");
  return { kind, url: address(entry.url), scope, checkedAt, expiresAt,
    digest: checked(entry.digest, hex), excerpt: line(entry.excerpt, 1000) };
}

function workItem(value: unknown) {
  const url = address(value);
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/([1-9]\d*)$/u.exec(url);
  if (!match) throw new Error("Expected a fully qualified work item");
  return `https://github.com/${match[1].toLowerCase()}/${match[2]}/${match[3]}`;
}

function target(value: Record<string, unknown>): Target {
  const url = address(value.subject);
  const spec = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/blob\/[a-f0-9]{40}\/.+\.md#[\w.-]+$/u.test(url);
  return { subject: spec ? url : workItem(url), key: checked(value.key, id),
    revision: checked(value.revision, /^(?:standing|[a-f0-9]{7,40})$/u) };
}

function rows<T>(value: unknown, parse: (row: Record<string, unknown>) => T) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 2000) throw new Error("Invalid context record collection");
  return value.map((row) => parse(object(row)));
}

// Only operator-selected input enters this inventory. Workstream reports cannot publish rulings or bindings.
export function readContext(input: unknown, scope: string): ContextInventory {
  const inventory = input === undefined ? {} : object(input);
  const ownScope = (value: unknown) => {
    const observed = source(value);
    if (!observed.scope.includes(scope)) throw new Error("Context source belongs to a different workstream");
    return observed;
  };
  const rulings = rows(inventory.rulings, (entry) => ({ ...target(entry), id: checked(entry.id, id), title: line(entry.title, 450),
    source: ownScope(entry.source), replaces: entry.replaces === undefined ? undefined : checked(entry.replaces, id),
    relatedTo: entry.relatedTo === undefined ? undefined : target(object(entry.relatedTo)) }));
  if (new Set(rulings.map(({ id }) => id)).size !== rulings.length) throw new Error("Duplicate context ruling");
  const bindings = rows(inventory.bindings, (entry) => ({ ...target(entry), questionId: checked(entry.questionId, id),
    questionDigest: checked(entry.questionDigest, hex), source: ownScope(entry.source) }));
  if (new Set(bindings.map(({ questionId, questionDigest }) => `${questionId}/${questionDigest}`)).size !== bindings.length) {
    throw new Error("Duplicate context binding");
  }
  const holdBindings = rows(inventory.holdBindings, (entry) => {
    const binding = target(entry);
    const issueNumber = entry.issueNumber;
    if (typeof issueNumber !== "number" || !Number.isSafeInteger(issueNumber) || issueNumber <= 0 || !binding.subject.endsWith(`/issues/${issueNumber}`)) {
      throw new Error("Context hold binding must name the exact issue");
    }
    return { ...binding, issueNumber, holdDigest: checked(entry.holdDigest, hex), source: ownScope(entry.source) };
  });
  if (new Set(holdBindings.map(({ issueNumber, holdDigest }) => `${issueNumber}/${holdDigest}`)).size !== holdBindings.length) {
    throw new Error("Duplicate context hold binding");
  }
  const dependencies = rows(inventory.dependencies, (entry): ContextDependency => {
    const { state } = entry;
    if (state !== "blocked" && state !== "base-available" && state !== "satisfied" && state !== "unverified") {
      throw new Error("Invalid dependency state");
    }
    return { from: workItem(entry.from), to: workItem(entry.to), title: line(entry.title, 450), state, source: ownScope(entry.source),
      ...(entry.proposalRevision === undefined ? {} : { proposalRevision: checked(entry.proposalRevision, /^[a-f0-9]{7,40}$/iu).toLowerCase() }) };
  });
  return { rulings, bindings, holdBindings, dependencies };
}

export function localEvidence(source: ScopedSource, workstream: string, membership = new Set([workstream])): SourceEvidence | undefined {
  if (!source.scope.includes(workstream) || !source.scope.every((scope) => membership.has(scope))) return;
  const { scope: _scope, ...evidence } = source;
  return evidence;
}

export function observationCurrent(source: SourceEvidence, time: number) {
  return Date.parse(source.checkedAt) <= time && time < Date.parse(source.expiresAt);
}

function applies(ruling: Target, open: Target) {
  return ruling.subject === open.subject && ruling.key === open.key && (ruling.revision === "standing" || ruling.revision === open.revision);
}

function uniqueRulings(inventory: ContextInventory, report: HubReport, membership: Set<string>) {
  const allowed = inventory.rulings.flatMap((ruling) => {
    const source = localEvidence(ruling.source, report.workstreamId, membership);
    return source ? [{ ...ruling, source, scope: ruling.source.scope.toSorted() }] : [];
  });
  const targetKey = (target: Target | undefined) => target && [target.subject, target.key, target.revision];
  const observations = new Map(allowed.map((row) => [row.id, JSON.stringify([targetKey(row), targetKey(row.relatedTo),
    row.source.kind, row.source.url, row.source.digest, row.scope])]));
  const records = new Map<string, typeof allowed[number]>();
  const aliases = new Map<string, string>();
  for (const row of allowed) {
    const key = JSON.stringify([observations.get(row.id), row.replaces && (observations.get(row.replaces) ?? row.replaces)]);
    const previous = records.get(key);
    aliases.set(row.id, previous?.id ?? row.id);
    if (!previous) { records.set(key, row); continue; }
    const checkedAt = Date.parse(row.source.checkedAt);
    const previousCheck = Date.parse(previous.source.checkedAt);
    const latest = checkedAt >= previousCheck ? row : previous;
    const excerpt = row.source.excerpt.length >= previous.source.excerpt.length ? row.source.excerpt : previous.source.excerpt;
    const expiresAt = checkedAt === previousCheck && Date.parse(previous.source.expiresAt) < Date.parse(latest.source.expiresAt) ? previous.source.expiresAt : latest.source.expiresAt;
    records.set(key, { ...latest, id: previous.id, source: { ...latest.source, excerpt, expiresAt } });
  }
  return [...records.values()].map(({ replaces, ...row }) => ({ ...row, replaces: replaces && (aliases.get(replaces) ?? replaces) }));
}

function rowsFor(open: Target | undefined, inventory: ContextInventory, report: HubReport, now: number, membership: Set<string>, bindingCurrent = true): DecisionEvidence {
  const result: DecisionEvidence = { rows: [], coverage: report.historyCoverage };
  if (!open) return result;
  const known = uniqueRulings(inventory, report, membership);
  const matching = known.filter((ruling) => applies(ruling, open));
  const byId = new Map(matching.map((ruling) => [ruling.id, ruling]));
  const replacedBy = new Map<string, string[]>();
  let incomplete = false;
  for (const ruling of matching) {
    if (!ruling.replaces) continue;
    if (!byId.has(ruling.replaces)) { incomplete = true; continue; }
    const next = replacedBy.get(ruling.replaces) ?? [];
    replacedBy.set(ruling.replaces, [...next, ruling.id]);
  }
  const latest = matching.filter(({ id }) => !replacedBy.has(id));
  const fork = [...replacedBy.values()].some((replacements) => replacements.length > 1);
  const visited = new Set<string>();
  let cycle = false;
  for (const ruling of matching) {
    const chain = new Set<string>();
    let node: typeof ruling | undefined = ruling;
    while (node && !visited.has(node.id)) {
      if (chain.has(node.id)) { cycle = true; break; }
      chain.add(node.id);
      node = node.replaces ? byId.get(node.replaces) : undefined;
    }
    for (const id of chain) visited.add(id);
  }
  const conflict = fork || cycle || latest.length > 1;
  const stale = !bindingCurrent || matching.some(({ source }) => !observationCurrent(source, now));
  const view = (row: typeof known[number], state: EvidenceRow["state"], replacement?: string): EvidenceRow =>
    ({ title: row.title, subject: row.subject, key: row.key, revision: row.revision, source: row.source, state, replacement,
      ...(!bindingCurrent || !observationCurrent(row.source, now) || state === "unverified" && stale ? { stale: true as const } : {}) });
  for (const row of [...latest, ...matching.filter(({ id }) => replacedBy.has(id))]) {
    const replacement = replacedBy.get(row.id)?.[0];
    result.rows.push(view(row, conflict ? "conflict" : incomplete || stale ? "unverified" : replacement ? "superseded" : "current",
      replacement && !conflict && !incomplete && !stale ? byId.get(replacement)?.source.url : undefined));
  }
  for (const row of known.filter((row) => row.relatedTo && applies(row.relatedTo, open) && !byId.has(row.id))) {
    result.rows.push(view(row, "related"));
  }
  return result;
}

type ContextReport = HubReport & { coordinatorSourceText?: Record<string, string> };
export function questionEvidenceDigest(report: ContextReport, question: HubReport["questions"][number]) {
  const raw = report.coordinatorSourceText?.[question.id];
  return createHash("sha256").update(JSON.stringify(raw === undefined ? question : [question, raw])).digest("hex");
}
export function holdEvidenceDigest(report: ContextReport, hold: NonNullable<HubReport["queue"]>[number]) {
  const raw = report.coordinatorSourceText?.[`hold-${hold.number}`];
  return createHash("sha256").update(JSON.stringify(raw === undefined ? [hold.title, hold.next] : [hold.title, hold.next, raw])).digest("hex");
}

export function decisionEvidence(report: ContextReport, inventory: ContextInventory, now: number, membership = new Set([report.workstreamId])) {
  const repository = report.referenceRepository;
  const lookup = (subject: string, revision: string): Target => ({ subject: workItem(subject), key: "revision-acceptance", revision });
  const questions = Object.fromEntries(report.questions.map((question) => {
    const digest = questionEvidenceDigest(report, question);
    const bindings = inventory.bindings.filter((binding) => binding.questionId === question.id && localEvidence(binding.source, report.workstreamId, membership));
    const binding = bindings.find((entry) => entry.questionDigest === digest);
    const draft = acceptanceDraft(question, repository);
    const reference = draft && referenceAt(repository, draft.address);
    const inferred = draft && reference && repository ? lookup(referenceUrl(repository, "issue", reference.number), draft.revision) : undefined;
    return [question.id, rowsFor(binding ?? inferred, inventory, report, now, membership,
      binding ? observationCurrent(binding.source, now) : bindings.length === 0)];
  }));
  const holds = Object.fromEntries((report.queue ?? []).flatMap((hold) => {
    if (!repository || !hold.next) return [];
    const subject = referenceUrl(repository, "issue", hold.number);
    const draft = holdAcceptanceDraft(hold, repository) ?? acceptanceDraft({ id: String(hold.number), sessionId: hold.sessionId, title: hold.title, reason: hold.next,
      source: subject, target: null, channel: null, options: [] }, repository);
    const digest = holdEvidenceDigest(report, hold);
    const bindings = inventory.holdBindings.filter((entry) => entry.issueNumber === hold.number && entry.subject === workItem(subject) &&
      localEvidence(entry.source, report.workstreamId, membership));
    const binding = bindings.find((entry) => entry.holdDigest === digest);
    const open = binding ?? (draft && lookup(subject, draft.revision));
    return open ? [[hold.number, rowsFor(open, inventory, report, now, membership,
      binding ? observationCurrent(binding.source, now) : bindings.length === 0)]] : [];
  }));
  return { questions, holds };
}
