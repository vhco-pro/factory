import { createHmac, timingSafeEqual } from "node:crypto";
import { digestValue, type dispatchJournal } from "./dispatch";
import type { reportStore } from "./store";
import type { FactoryReport } from "./view";

export type DeliveryGrant = {
  id: string; device: string; credential: string; account: string; session: string; nativeQuestion: string; pairing: string;
};
type DeliveryPairing = { id: string; questionId: string; digest: string; provider: "claude" | "codex"; choiceId?: string; label?: string };
export type DeliveryStream = { workspace: string; workstream: string; epoch: string; owner: string; maxAgeMs?: number;
  delivery?: DeliveryGrant[]; pairings?: DeliveryPairing[] };
const gateLifetime = 6_000;
const receiptLifetime = 60_000;
const maxAge = 2 * 60 * 60 * 1000;
const blocked = { error: "stale_delivery" };

export function decisionDelivery(store: ReturnType<typeof reportStore>, journal: ReturnType<typeof dispatchJournal>, now: () => number) {
  const gates = new Map<string, { key: string; until: number }>();
  const scope = (stream: DeliveryStream) => `${stream.workspace}/${stream.workstream}`;

  function target(stream: DeliveryStream, grant: DeliveryGrant) {
    const pairing = stream.pairings?.find(({ id }) => id === grant.pairing);
    if (!pairing) return;
    const key = digestValue(JSON.stringify([scope(stream), stream.epoch, grant.id, grant.device, digestValue(grant.credential),
      grant.account, grant.session, grant.nativeQuestion, pairing]));
    return { pairing, key };
  }

  function choices(stream: DeliveryStream, pairing: DeliveryPairing) {
    const entry = store.read(stream.workspace, stream.workstream, stream.epoch);
    if (!entry || now() >= Math.min(entry.receivedAt, Date.parse(entry.report.observedAt)) + (stream.maxAgeMs ?? maxAge)) return;
    const question: FactoryReport["questions"][number] | undefined = entry.report.questions.find(({ id }) => id === pairing.questionId);
    if (!question || digestValue(JSON.stringify(question)) !== pairing.digest) return;
    const replies = new Set<string>();
    for (const { reply } of question.options) {
      if (!reply || /[\p{Cc}\p{Cf}]/u.test(reply) || replies.has(reply)) return;
      replies.add(reply);
    }
    if (!pairing.choiceId && new Set(question.options.map(({ replyChannel }) => replyChannel ?? question.channel)).size > 1) return;
    return { revision: entry.revision, values: question.options.filter(({ id }) => !pairing.choiceId || pairing.choiceId === id) };
  }

  function confirmation(stream: DeliveryStream, revision: number, gate: string, choice: string) {
    return createHmac("sha256", stream.owner).update(JSON.stringify([scope(stream), stream.epoch, revision, gate, choice])).digest("hex");
  }

  return {
    view(stream: DeliveryStream, questions: FactoryReport["questions"]) {
      const current = now();
      const currentQuestions = new Set(questions.map(({ id }) => id));
      const activeStatuses = questions.flatMap(({ id }) => {
        const status = journal.status(scope(stream), id, current);
        return status ? [{ questionId: id, ...status }] : [];
      });
      const statuses = [...activeStatuses, ...journal.receipts(scope(stream), current).filter(({ questionId }) => !currentQuestions.has(questionId))];
      const offers = (stream.delivery ?? []).flatMap((grant) => {
        const bound = target(stream, grant);
        if (!bound || statuses.some(({ questionId }) => questionId === bound.pairing.questionId)) return [];
        const active = gates.get(bound.key);
        const options = choices(stream, bound.pairing);
        if (!active || active.until <= current || !options) return [];
        return options.values.map((option) => ({ bindingId: grant.id, questionId: bound.pairing.questionId, choiceId: option.id,
          provider: bound.pairing.provider, label: bound.pairing.label ?? grant.session, device: grant.device, session: grant.session,
          reply: option.reply!, revision: options.revision, proof: confirmation(stream, options.revision, active.key, option.id) }));
      });
      return { offers, statuses };
    },
    confirm(stream: DeliveryStream, body: Record<string, unknown>, proof: string | null) {
      if (Object.keys(body).some((key) => !["bindingId", "questionId", "choiceId", "revision"].includes(key))) return [422, { field: "confirmation" }] as const;
      const grant = stream.delivery?.find(({ id }) => id === body.bindingId);
      const bound = grant && target(stream, grant);
      if (!bound || bound.pairing.questionId !== body.questionId || typeof body.choiceId !== "string") return [422, { field: "bindingId" }] as const;
      const active = gates.get(bound.key);
      const options = choices(stream, bound.pairing);
      if (!active || active.until <= now() || !options || options.revision !== body.revision ||
        !options.values.some(({ id }) => id === body.choiceId)) return [409, blocked] as const;
      const required = confirmation(stream, options.revision, active.key, body.choiceId);
      if (!proof || !/^[a-f0-9]{64}$/.test(proof) || !timingSafeEqual(Buffer.from(proof), Buffer.from(required))) return [403, { error: "confirmation" }] as const;
      const receipt = journal.reserve({ scope: scope(stream), question: bound.pairing.questionId, gate: active.key,
        choice: body.choiceId, provider: bound.pairing.provider, confirmation: required, now: now(), expires: now() + receiptLifetime });
      return receipt ? [200, receipt] as const : [409, blocked] as const;
    },
    adapter(stream: DeliveryStream, body: Record<string, unknown>, authorization: string | null) {
      const grant = stream.delivery?.find(({ id }) => id === body.bindingId);
      if (!grant || !authorization || !timingSafeEqual(Buffer.from(digestValue(authorization)), Buffer.from(digestValue(`Bearer ${grant.credential}`)))) {
        return [401, { error: "adapter_authentication" }] as const;
      }
      if (body.protocol !== 2) return [422, { field: "protocol" }] as const;
      const bound = target(stream, grant);
      if (!bound || body.session !== grant.session || body.nativeQuestion !== grant.nativeQuestion ||
        typeof body.nonce !== "string" || !/^[a-f0-9]{64}$/.test(body.nonce)) return [422, { field: "nativeQuestion" }] as const;
      const key = digestValue(JSON.stringify([bound.key, body.nonce]));
      const question = bound.pairing.questionId;
      const current = now();
      if (body.provider !== bound.pairing.provider) return [422, { field: "provider" }] as const;
      if (body.action === "ack" && typeof body.attemptId === "string") {
        const receipt = journal.acknowledge(scope(stream), question, key, body.attemptId, current);
        return receipt ? [200, receipt] as const : [409, blocked] as const;
      }
      if (body.action === "close") {
        if (gates.get(bound.key)?.key === key) gates.delete(bound.key);
        return [200, { closed: true }] as const;
      }
      const options = choices(stream, bound.pairing);
      const active = gates.get(bound.key);
      const replyFor = (id: string, proof: string) => {
        if (!options || proof !== confirmation(stream, options.revision, key, id)) return;
        return options.values.find((item) => item.id === id)?.reply;
      };
      if (body.action === "take" && typeof body.attemptId === "string") {
        if (!active || active.key !== key || active.until <= current) return [409, blocked] as const;
        const reply = journal.take(scope(stream), question, key, body.attemptId, current, replyFor);
        return reply ? [200, { attempt: reply }] as const : [409, blocked] as const;
      }
      if (body.action !== "poll") return [422, { field: "action" }] as const;
      if (!options || active && active.until > current && active.key !== key) return [409, blocked] as const;
      gates.set(bound.key, { key, until: current + gateLifetime });
      const attempt = journal.claim(scope(stream), question, key, current, (id, proof) => replyFor(id, proof) !== undefined);
      if (attempt) return [200, { attempt, provider: bound.pairing.provider }] as const;
      const status = journal.status(scope(stream), question, current);
      return status && status.state !== "queued" ? [409, blocked] as const : [200, { waiting: true }] as const;
    },
  };
}
