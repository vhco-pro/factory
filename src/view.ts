import type { HubReport, Snapshot } from "./ledger";
import type { MarkdownLedger, readMarkdownLedgerView } from "./markdown-ledger";
import type { Observation, RecordedRun } from "./history";
import type { DispatchProvider, DispatchState } from "./dispatch";
import type { DecisionEvidence } from "./context";
import type { CoordinatorView } from "./coordinator-inbox";
import type { CanvasGraph } from "./canvas-model";

export type DeliveryOffer = { bindingId: string; questionId: string; choiceId: string; provider: "claude" | "codex";
  label: string; device: string; session: string; reply: string; revision: number; proof: string };

type ChatLink = { label: string; url: string };

export type WorkstreamSource = {
  ledgerUrl?: string;
  pollIntervalMs?: number;
  readLedger(): Promise<string | MarkdownLedger>;
  readLedgerForReply?(): Promise<string | MarkdownLedger>;
};

export type DashboardView = {
  state: "current" | "stale" | "legacy" | "unavailable";
  snapshot: Snapshot | null;
  format?: "github-markdown";
  replyProblems?: ReturnType<typeof readMarkdownLedgerView>["replyProblems"];
  replyApprovals?: Record<string, { tokens?: Record<number, string>; blocked?: string; unsafeCodePoints?: string[]; unsafeOptions?: number[] }>;
  replyTo?: ChatLink;
  chatLinks?: ChatLink[];
  lastReadAt: string | null;
  ledgerUrl?: string;
  demo?: boolean;
};

export type PrivateView = {
  schemaVersion: 1;
  state: "fresh" | "stale" | "empty";
  storeId: string;
  grantId: string | null;
  revision: number;
  report: FactoryReport | null;
  context?: { questions: Record<string, DecisionEvidence>; holds: Record<string, DecisionEvidence>; canvas: CanvasGraph };
  remainingMs: number;
  pairings: { questionId: string; pairingId: string; provider: "claude" | "codex"; choiceId?: string; label?: string }[];
  coordinator?: CoordinatorView;
  coordinatorUnavailable?: boolean;
  delivery?: { offers: DeliveryOffer[]; statuses: { questionId: string; id: string; state: DispatchState; choiceId: string; provider: DispatchProvider }[] };
};

export type FactoryReport = HubReport & { recordedRuns?: RecordedRun[]; observations?: Record<string, Observation> };
export type HistoryReport = Pick<FactoryReport, "workstreamId" | "referenceRepository" | "sessions" | "deliveries" |
  "recordedRuns" | "observations" | "observedAt" | "historyCoverage"> & { receivedAt?: string };
export type AttentionScope = { workstream: string; source: string;
  questions: { id: string; title: string }[]; holds: { title: string; number: number }[] };
