import { coordinatorDecisions } from "./coordinator-inbox";
import type { HubReport } from "./ledger";

export type NativeCoordinatorAttempt = {
  id: string;
  key: string;
  thread: string;
  reply: string;
  source: string;
  title: string;
};

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const digest = /^[a-f0-9]{64}$/;

export function validNativeAttempt(value: unknown, thread: string): value is NativeCoordinatorAttempt {
  if (!value || typeof value !== "object") return false;
  const attempt = value as NativeCoordinatorAttempt;
  return typeof attempt.id === "string" && uuid.test(attempt.id) && typeof attempt.key === "string" && digest.test(attempt.key) &&
    attempt.thread === thread && typeof attempt.reply === "string" && attempt.reply.length > 0 && attempt.reply.length <= 12_000 &&
    typeof attempt.title === "string" && typeof attempt.source === "string" &&
    /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+(?:#issuecomment-\d+)?$/.test(attempt.source);
}

// Recompute choices from the Mac's independently read ledger, never from a report returned by the coordinator server.
export function verifiedNativeDecision(value: unknown, thread: string, ledger: string, report: HubReport) {
  if (!validNativeAttempt(value, thread)) return;
  const decision = coordinatorDecisions(report, ledger).find(({ key }) => key === value.key);
  if (!decision || decision.source !== value.source || decision.title !== value.title) return;
  const matches = decision.choices.filter(({ reply }) => reply === value.reply);
  if (matches.length !== 1) return;
  return { decision, choice: matches[0] };
}

// A receipt is observed only in a native user message, never in an assistant or tool echo.
export function nativeReceiptObserved(line: string, marker: string, reply: string) {
  if (!line.includes(marker)) return false;
  try {
    const { type, payload } = JSON.parse(line);
    const text = type === "event_msg" && payload.type === "user_message" ? payload.message :
      type === "response_item" && payload.type === "message" && payload.role === "user" && Array.isArray(payload.content) ?
        payload.content.map((part: { text?: string }) => part.text ?? "").join("\n") : undefined;
    return typeof text === "string" && text.split("\n").includes(marker) && text.startsWith(reply + "\n");
  } catch { return false; }
}
