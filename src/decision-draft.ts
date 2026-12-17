import { markdownLinks, referenceAt } from "./forge";
import type { HubReport } from "./ledger";

type Question = HubReport["questions"][number];

export const acceptanceChoices = [
  { id: "accept", label: "Accept this revision", detail: "Draft acceptance for the revision named in the ledger." },
  { id: "revise", label: "Request changes", detail: "Draft a request to revise the proposal before acceptance." },
  { id: "defer", label: "Defer", detail: "Draft a decision to leave this review open." },
] as const;

export type DraftChoice = (typeof acceptanceChoices)[number]["id"];

export function acceptanceDraft(question: Question, repository: string | undefined) {
  if (question.options.length || !question.source) return;
  const source = referenceAt(repository, question.source);
  if (source?.kind !== "issue") return;
  const revisions = new Set<string>();
  const acceptance = /\bawaits (?:owner )?acceptance\b/iu;
  for (const statement of new Set([question.title, question.reason])) {
    const leading = markdownLinks(statement).next().value;
    if (leading?.index === 0 && leading.label === `#${source.number}` && leading.href === question.source) {
      const request = statement.slice(leading.end).match(/^\s+accept [^.`\n]{1,140}? at (?:local )?`([a-f0-9]{7,40})`(?=\s|[.,]|$)/iu);
      if (request) revisions.add(request[1].toLowerCase());
    }
    if (!acceptance.test(statement)) continue;
    for (const pattern of [
      /\bawaits (?:owner )?acceptance at (?:local )?`([a-f0-9]{7,40})`/giu,
      /\bat (?:local )?`([a-f0-9]{7,40})` awaits (?:owner )?acceptance\b/giu,
    ]) {
      for (const [, revision] of statement.matchAll(pattern)) revisions.add(revision.toLowerCase());
    }
    if (question.targetRevision && /^[a-f0-9]{7,40}$/iu.test(question.targetRevision)) revisions.add(question.targetRevision.toLowerCase());
  }
  if (revisions.size && question.targetRevision && /^[a-f0-9]{7,40}$/iu.test(question.targetRevision)) revisions.add(question.targetRevision.toLowerCase());
  if (revisions.size !== 1) return;
  const [revision] = revisions;
  return { revision, address: question.source, key: JSON.stringify([question.source, revision, question.title, question.reason]) };
}

export function holdAcceptanceDraft(hold: NonNullable<HubReport["queue"]>[number], repository: string | undefined) {
  const revision = hold.next?.match(/^reviewed (?:draft|spec)(?: at)? `?([a-f0-9]{7,40})`? awaits (?:owner )?acceptance\b/iu)?.[1];
  if (!revision || !repository) return;
  const address = `${repository}/issues/${hold.number}`;
  return { revision: revision.toLowerCase(), address, key: JSON.stringify([address, revision, hold.title, hold.next]) };
}

export function draftChoice(id: string | null) {
  return acceptanceChoices.find((choice) => choice.id === id);
}
