import { Database } from "bun:sqlite";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { acceptanceChoices, acceptanceDraft, holdAcceptanceDraft, type DraftChoice } from "./decision-draft";
import { ownerHolds } from "./history";
import { referenceAt } from "./forge";
import { dispatchJournal, type DispatchState } from "./dispatch";
import type { HubReport } from "./ledger";

export type CoordinatorChoice = { id: string; label: string; reply: string; detail?: string; recommended?: boolean; proof?: string };
export type CoordinatorDecision = { subject: string; key: string; title: string; source: string; context?: string; choices: CoordinatorChoice[] };
export type CoordinatorReceipt = { subject: string; key: string; title: string; source: string; id: string; choice: string; reply: string;
  state: DispatchState | "superseded"; destination: string };
export type CoordinatorView = { destination: string; thread: string; online: boolean; decisions: CoordinatorDecision[]; receipts: CoordinatorReceipt[] };
export type CoordinatorConfig = { ledger: string; ownerLogin: string; credential: string; thread: string; device: string; label: string };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const equal = (left: string, right: string) => timingSafeEqual(Buffer.from(hash(left)), Buffer.from(hash(right)));
const scope = "local/mac/coordinator";
const lifetime = 24 * 60 * 60 * 1000;

export function coordinatorConfig(input: unknown, ledger: string): CoordinatorConfig {
  const row = input as CoordinatorConfig;
  if (!row || row.ledger !== ledger || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+$/.test(ledger) ||
    typeof row.ownerLogin !== "string" || !row.ownerLogin || typeof row.credential !== "string" || !/^[a-f0-9]{64}$/.test(row.credential) ||
    typeof row.thread !== "string" || !uuid.test(row.thread) || typeof row.device !== "string" || !row.device ||
    typeof row.label !== "string" || !row.label) throw new Error("Invalid coordinator enrollment");
  return row;
}

export function acceptanceReply(revision: string, issue: string, choice: DraftChoice) {
  const subject = `revision ${revision} for issue #${issue.split("/").at(-1)}`;
  return choice === "accept" ? `I accept ${subject}.` :
    choice === "revise" ? `I’m requesting changes before accepting ${subject}.` : `I’m deferring the decision on ${subject}.`;
}

type CoordinatorSource = HubReport & { blockedCoordinatorQuestions?: string[]; coordinatorSourceText?: Record<string, string> };
const coordinatorSourceAddress = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+(?:#issuecomment-\d+)?$/u;
const coordinatorChannel = /^(?:codex\s+)?(?:(?:workstream|vh-adlc)\s+)?(?:orchestrator|coordinator)(?:\s+chat)?$/iu;

export function coordinatorDecisions(report: CoordinatorSource, ledger: string): CoordinatorDecision[] {
  const repository = ledger.replace(/\/issues\/\d+$/, "");
  if (report.referenceRepository !== repository) return [];
  const raw = (subject: string) => report.coordinatorSourceText?.[subject];
  const validRaw = (value: string | undefined) => !value || value.length <= 10_000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
  function acceptance(subject: string, title: string, draft: NonNullable<ReturnType<typeof acceptanceDraft>>) {
    const context = raw(subject);
    return { subject, title, source: draft.address, context, key: hash(JSON.stringify([ledger, subject.startsWith("hold-") ? "hold" : "question", draft.key, context])),
      choices: acceptanceChoices.map(({ id, label }) => ({ id, label, reply: acceptanceReply(draft.revision, draft.address, id) })) };
  }
  const questionIssues = new Set(report.questions.flatMap(({ source }) => {
    const reference = source && referenceAt(repository, source);
    return reference && reference.kind === "issue" ? [reference.number] : [];
  }));
  const decisions = report.questions.flatMap((question): CoordinatorDecision[] => {
    const context = raw(question.id);
    if (!question.source || !coordinatorSourceAddress.test(question.source) || referenceAt(repository, question.source)?.kind !== "issue" || !validRaw(context) ||
      report.blockedCoordinatorQuestions?.includes(question.id) || question.channel && !coordinatorChannel.test(question.channel)) return [];
    const { id: _id, sessionId: _session, ...identity } = question;
    const draft = acceptanceDraft(question, repository);
    if (draft) return [acceptance(question.id, question.title, draft)];
    const decision = { subject: question.id, title: question.title, source: question.source, context,
      key: hash(JSON.stringify([ledger, identity, context])) };
    if (question.options.length) {
      if (question.options.some(({ reply }) => !reply || reply.length > 12_000 || /[\p{Cc}\p{Cf}]/u.test(reply)) ||
          new Set(question.options.map(({ reply }) => reply)).size !== question.options.length ||
          question.options.some(({ replyChannel }) => replyChannel && (!coordinatorChannel.test(replyChannel) || replyChannel !== question.channel))) return [];
      return [{ ...decision, choices: question.options.map(({ id, label, reply, detail, recommended }) =>
        ({ id, label, reply: reply!, detail, recommended })) }];
    }
    const description = context ?? (question.title === question.reason ? question.title : `${question.title}\n${question.reason}`);
    const explicit = /^\s*\[#\d+\]\([^)]*\)\s+(?:authorize|approve)\b/iu.test(question.title);
    return [{ ...decision, choices: explicit ? [
      { id: "approve", label: "Approve request", reply: `I approve the following recorded request (${question.source}):\n${description}` },
      { id: "decline", label: "Decline request", reply: `I decline the following recorded request (${question.source}):\n${description}` },
      { id: "defer", label: "Defer", reply: `I defer the following recorded request (${question.source}):\n${description}` },
    ] : [
      { id: "clarify", label: "Request choices", reply: `Please publish the available choices and exact target for this decision (${question.source}):\n${description}` },
      { id: "defer", label: "Defer", reply: `I defer the following recorded request (${question.source}):\n${description}` },
    ] }];
  });
  for (const hold of ownerHolds(report.queue ?? [])) {
    const subject = `hold-${hold.number}`;
    const context = raw(subject);
    if (questionIssues.has(hold.number) || !validRaw(context)) continue;
    const draft = holdAcceptanceDraft(hold, repository);
    const source = `${repository}/issues/${hold.number}`;
    if (draft) decisions.push(acceptance(subject, hold.title, draft));
    else decisions.push({ subject, key: hash(JSON.stringify([ledger, source, hold.title, hold.next, context])), title: hold.title, source, context,
      choices: [{ id: "clarify", label: "Request exact candidate", reply: `Please present the exact candidate and available choices for ${source} before asking me to authorize this hold:\n${context ?? hold.next}` },
        { id: "defer", label: "Defer", reply: `I defer the recorded hold for ${source}:\n${context ?? hold.next}` }] });
  }
  const counts = new Map<string, number>();
  for (const { key } of decisions) counts.set(key, (counts.get(key) ?? 0) + 1);
  return decisions.filter(({ key }) => counts.get(key) === 1);
}

type Metadata = { key: string; body: string; created: number; retired: number };
type Saved = CoordinatorDecision & { choice: CoordinatorChoice; gate: string; proof: string; destination: string };
export function coordinatorInbox(config: CoordinatorConfig, journalPath: string, markerPath: string, now = Date.now) {
  const journal = dispatchJournal(journalPath, false, markerPath);
  const db = new Database(journalPath, { create: false, strict: true });
  db.exec(`PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS coordinator_decisions (
    key TEXT PRIMARY KEY, body TEXT NOT NULL, created INTEGER NOT NULL, retired INTEGER NOT NULL DEFAULT 0) STRICT;`);
  const entries = db.query<Metadata, []>("SELECT * FROM coordinator_decisions ORDER BY created DESC LIMIT 200");
  const pendingRows = db.query<Metadata, [string, string, number]>(`SELECT c.* FROM coordinator_decisions c JOIN attempts a ON a.question=c.key
    WHERE c.retired=0 AND a.scope=? AND a.gate=? AND a.claimed IS NULL AND a.expires>? ORDER BY c.created, c.key`);
  const byKey = db.query<Metadata, [string]>("SELECT * FROM coordinator_decisions WHERE key=?");
  const remember = db.query("INSERT OR IGNORE INTO coordinator_decisions (key,body,created) VALUES (?,?,?)");
  const retire = db.query("UPDATE coordinator_decisions SET retired=1 WHERE key=?");
  const destination = `${config.label} · Codex on ${config.device}`;
  const gate = hash(JSON.stringify([config.ledger, config.ownerLogin, config.thread, config.device, config.label, hash(config.credential)]));
  const confirmation = (key: string, choice: CoordinatorChoice) => createHmac("sha256", config.credential)
    .update(JSON.stringify([key, choice.id, choice.reply, gate])).digest("hex");
  let lastPoll = 0;
  const saved = (row: Metadata) => JSON.parse(row.body) as Saved;
  const receipt = (row: Metadata): CoordinatorReceipt | undefined => {
    const attempt = journal.status(scope, row.key, now());
    if (!attempt) return;
    const data = saved(row);
    return { subject: data.subject, key: row.key, title: data.title, source: data.source, id: attempt.id,
      choice: data.choice.label, reply: data.choice.reply,
      state: row.retired || data.gate !== gate && attempt.state === "queued" ? "superseded" : attempt.state, destination: data.destination };
  };
  const visible = (report: HubReport) => coordinatorDecisions(report, config.ledger);
  const pending = () => pendingRows.all(scope, gate, now());
  return {
    owner: (request: Request) => request.headers.get("Tailscale-User-Login") === config.ownerLogin,
    adapter: (request: Request) => equal(request.headers.get("authorization") ?? "", `Bearer ${config.credential}`),
    view(report: HubReport, fresh: boolean): CoordinatorView {
      const current = visible(report);
      const observed = new Map(entries.all().map((row) => [row.key, row]));
      for (const { key } of current) { const row = byKey.get(key); if (row) observed.set(key, row); }
      const receipts = [...observed.values()].flatMap((row) => receipt(row) ?? []).map((item) =>
        ({ ...item, subject: current.find(({ key }) => key === item.key)?.subject ?? "" }));
      return { destination, thread: config.thread, online: lastPoll > 0 && now() - lastPoll < 20_000,
        decisions: fresh ? current.filter(({ key }) => !receipts.some((item) => item.key === key)).map((decision) => ({
          ...decision, choices: decision.choices.map((choice) => ({ ...choice, proof: confirmation(decision.key, choice) })),
        })) : [], receipts };
    },
    confirm(report: HubReport, key: unknown, choiceId: unknown, proposedProof: unknown) {
      if (typeof key !== "string" || typeof choiceId !== "string" || typeof proposedProof !== "string") return;
      const decision = visible(report).find((item) => item.key === key);
      const choice = decision?.choices.find(({ id }) => id === choiceId);
      if (!decision || !choice) return;
      const proof = confirmation(key, choice);
      if (!equal(proof, proposedProof)) return;
      const existing = byKey.get(key);
      if (existing?.retired || existing && saved(existing).proof !== proof) return;
      remember.run(key, JSON.stringify({ ...decision, choice, gate, proof, destination }), now());
      const attempt = journal.reserve({ scope, question: key, gate, choice: choice.id, provider: "codex", confirmation: proof, now: now(), expires: now() + lifetime });
      return attempt && receipt(byKey.get(key)!);
    },
    hasPending() { lastPoll = now(); return pending().length > 0; },
    take(report: HubReport) {
      lastPoll = now();
      const current = new Map(visible(report).map((decision) => [decision.key, decision]));
      for (const row of pending()) {
        const data = saved(row);
        const choice = current.get(row.key)?.choices.find(({ id }) => id === data.choice.id);
        if (!choice || choice.reply !== data.choice.reply) { retire.run(row.key); continue; }
        const claim = journal.claim(scope, row.key, gate, now(), (id, proof) => id === choice.id && proof === data.proof);
        if (!claim) continue;
        const attempt = journal.take(scope, row.key, gate, claim.id, now(), (id, proof) => id === choice.id && proof === data.proof ? choice.reply : undefined);
        if (attempt) return { id: attempt.id, key: row.key, thread: config.thread, reply: attempt.reply, source: data.source, title: data.title };
      }
    },
    ack(key: unknown, id: unknown) {
      if (typeof key !== "string" || typeof id !== "string") return;
      const row = byKey.get(key);
      if (!row || saved(row).gate !== gate) return;
      return journal.acknowledge(scope, key, gate, id, now());
    },
    close() { journal.close(); db.close(); },
  };
}
