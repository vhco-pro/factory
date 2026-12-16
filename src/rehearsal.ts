import { randomBytes } from "node:crypto";
import { decisionDelivery } from "./delivery";
import { digestValue, dispatchJournal } from "./dispatch";
import { validateHubReport } from "./ledger";
import { reportStore } from "./store";

export const rehearsalChoices = [
  { id: "inspect", label: "Inspect the result", detail: "Ask the test receiver to inspect a sample result.", reply: "rehearsal: inspect" },
  { id: "wait", label: "Wait for another update", detail: "Ask the test receiver to leave the sample work on hold.", reply: "rehearsal: wait" },
] as const;

export function rehearseReply(choiceId: string) {
  const choice = rehearsalChoices.find(({ id }) => id === choiceId);
  if (!choice) return;
  const key = () => randomBytes(32).toString("hex");
  const store = reportStore(":memory:");
  const journal = dispatchJournal(":memory:", true);
  try {
    const now = Date.now();
    const questionId = "sample-next-step";
    const report = validateHubReport({ schemaVersion: 1, workspaceId: "practice", workstreamId: "sample", source: "Factory reply rehearsal",
      observedAt: new Date(now).toISOString(), historyCoverage: "unknown", sessions: [], decisions: [], deliveries: [],
      questions: [{ id: questionId, sessionId: null, title: "What should happen next?", reason: "Sample decision", options: rehearsalChoices }],
    });
    const grant = { id: "sample-device", device: "Test receiver", account: "sample", credential: key(),
      session: "sample-conversation", nativeQuestion: "sample-question", pairing: "sample-pairing" };
    const stream = { workspace: "practice", workstream: "sample", epoch: "practice", owner: key(), delivery: [grant],
      pairings: [{ id: grant.pairing, questionId, provider: "codex" as const, label: "Factory test receiver",
        digest: digestValue(JSON.stringify(report.questions[0])) }] };
    store.publish({ workspace: stream.workspace, workstream: stream.workstream, epoch: stream.epoch, sequence: 1, report,
      wire: new TextEncoder().encode(JSON.stringify(report)), receivedAt: now });
    const delivery = decisionDelivery(store, journal, () => now);
    const nonce = key();
    const receiver = { protocol: 2, bindingId: grant.id, provider: "codex", session: grant.session, nativeQuestion: grant.nativeQuestion, nonce };
    const auth = "Bearer " + grant.credential;
    delivery.adapter(stream, { ...receiver, action: "poll" }, auth);
    const offer = delivery.view(stream, report.questions).offers.find(({ choiceId }) => choiceId === choice.id);
    if (!offer) throw new Error("The rehearsal offer could not be verified");
    const intent = { bindingId: grant.id, questionId, choiceId: choice.id, revision: offer.revision };
    if (delivery.confirm(stream, intent, offer.proof)[0] !== 200) throw new Error("The rehearsal confirmation was refused");
    const [claimed, reservation] = delivery.adapter(stream, { ...receiver, action: "poll" }, auth);
    if (claimed !== 200 || !("attempt" in reservation)) throw new Error("The test receiver could not claim the reply");
    const [status, response] = delivery.adapter(stream, { ...receiver, action: "take", attemptId: reservation.attempt.id }, auth);
    if (status !== 200 || !("attempt" in response) || !("reply" in response.attempt) || response.attempt.reply !== choice.reply) {
      throw new Error("The test receiver got an unexpected reply");
    }
    if (delivery.adapter(stream, { ...receiver, action: "ack", attemptId: response.attempt.id }, auth)[0] !== 200) {
      throw new Error("The test receiver could not acknowledge the reply");
    }
    return { status: "accepted", attemptId: response.attempt.id };
  } finally {
    journal.close();
    store.close();
  }
}
