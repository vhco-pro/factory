const startMarker = "<!-- vh-adlc:workstream:start -->";
const endMarker = "<!-- vh-adlc:workstream:end -->";
const dataMarker = "<!-- vh-adlc:workstream:data:v1";
const maxLedgerBytes = 256_000;

export const sessionStates = Object.freeze({
  active: "In progress",
  blocked: "Blocked",
  attention: "Needs you",
  unknown: "Unknown",
  done: "Finished",
  failed: "Failed",
});

export type SessionState = keyof typeof sessionStates;
export type Session = ReturnType<typeof sessionRecord>;
export type Question = ReturnType<typeof askList>[number];
export type Snapshot = ReturnType<typeof validateSnapshot>;
export type HubReport = ReturnType<typeof validateHubReport>;
export const maxHubReportBytes = 1024 * 1024;
export const queueFactsVersion = 2;

export type Outcome = {
  id: string;
  kind: "built" | "decision";
  title: string;
  detail: string;
  recordedAt: string;
  sessionId?: string | null;
  source?: string;
};

export function replyMatchesChat(channel: string | null, label: string, exact = false): boolean {
  return exact ? channel === label : channel !== null && (channel === "Orchestrator chat" || channel.toLowerCase() === label.toLowerCase());
}

export function isSessionState(value: unknown): value is SessionState {
  return typeof value === "string" && Object.hasOwn(sessionStates, value);
}

function requireFields(value: unknown, fields: string[], label: string, optional: string[] = [],
  reportField?: string): Record<string, unknown> {
  const message = label + " has missing or unsupported fields";
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw fieldError(message, reportField);
  }
  const missing = fields.find((key) => !Object.hasOwn(value, key));
  if (missing) throw fieldError(message, reportProperty(reportField, missing));
  const unsupported = Object.keys(value).find((key) => !fields.includes(key) && !optional.includes(key));
  if (unsupported !== undefined) {
    throw fieldError(message, safeReportFieldName(unsupported) ? reportProperty(reportField, unsupported) : reportField);
  }
  return value as Record<string, unknown>;
}

function line(value: unknown, label: string) {
  if (typeof value !== "string" || !value.trim() || value.length > 500 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(label + " must be a short, nonempty line of text");
  }
  return value;
}

function identifier(value: unknown, label: string) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value)) {
    throw new Error(label + " is not a valid ID");
  }
  return value;
}

function instant(value: unknown, label: string) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    throw new Error(label + " must be an ISO timestamp in UTC");
  }
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf()) || date.toISOString() !== value) {
    throw new Error(label + " must be an ISO timestamp in UTC");
  }
  return value;
}

export function reportInstant(value: unknown, label: string) {
  const parts = typeof value === "string"
    ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value)
    : null;
  if (!parts) throw new Error(label + " must be an RFC 3339 timestamp");
  instant(parts[1] + "." + (parts[2] ?? "").padEnd(3, "0").slice(0, 3) + "Z", label);
  const date = new Date(value as string);
  if (!Number.isFinite(date.valueOf())) throw new Error(label + " must be an RFC 3339 timestamp");
  return date.toISOString();
}

function reportLink(value: unknown, label: string) {
  const url = URL.parse(line(value, label));
  if (url?.protocol !== "https:" || url.username || url.password) {
    throw new Error(label + " must be an HTTPS URL without credentials");
  }
  return url.href;
}

function distinctIds(rows: readonly { id: string }[], label: string, field?: string) {
  const ids = new Set<string>();
  for (const [index, { id }] of rows.entries()) {
    if (ids.has(id)) throw fieldError("Duplicate " + label + " ID", reportProperty(field, index + ".id"));
    ids.add(id);
  }
}

function hubQuestion(input: unknown, sessions: ReadonlySet<string>, questionField: string) {
  const row = requireFields(input, ["id", "sessionId", "title", "reason", "options"], "Question",
    ["target", "targetRevision", "channel", "recommendation", "source"], questionField);
  const questionLine = (key: string, label: string) => atReportField(questionField + "." + key, () => line(row[key], label));
  const sessionId = row.sessionId === null ? null :
    atReportField(questionField + ".sessionId", () => identifier(row.sessionId, "Question session ID"));
  if (!Array.isArray(row.options)) throw new ReportFieldError(questionField + ".options", "Question options must be a list");
  const options = row.options.map((input, index) => {
    const optionField = `${questionField}.options.${index}`;
    const option = requireFields(input, ["id", "label", "detail"], "Option",
      ["authorization", "reply", "recommended", "replyChannel"], optionField);
    const optionLine = (key: string, label: string) => atReportField(`${optionField}.${key}`, () => line(option[key], label));
    if (option.recommended !== undefined && typeof option.recommended !== "boolean") {
      throw new ReportFieldError(optionField + ".recommended", "Option recommendation must be a boolean");
    }
    if (option.replyChannel !== undefined && option.reply === undefined) {
      throw new ReportFieldError(optionField + ".replyChannel", "An option channel requires an exact reply");
    }
    return {
      id: atReportField(optionField + ".id", () => identifier(option.id, "Option")), label: optionLine("label", "Option label"),
      detail: option.detail === "" ? "" : optionLine("detail", "Option effect"),
      ...(option.authorization === undefined ? {} : { authorization: optionLine("authorization", "Option authorization") }),
      ...(option.reply === undefined ? {} : { reply: optionLine("reply", "Exact reply") }),
      ...(option.replyChannel === undefined ? {} : { replyChannel: optionLine("replyChannel", "Option reply channel") }),
      ...(option.recommended === undefined ? {} : { recommended: option.recommended }),
    };
  });
  distinctIds(options, "choice", questionField + ".options");
  if (options.filter(({ recommended }) => recommended).length > 1) {
    throw new ReportFieldError(questionField + ".options", "Multiple recommended choices");
  }
  return {
    id: atReportField(questionField + ".id", () => identifier(row.id, "Question")),
    sessionId: sessionId && sessions.has(sessionId) ? sessionId : null,
    title: questionLine("title", "Question title"), reason: questionLine("reason", "Question reason"),
    target: row.target == null ? null : questionLine("target", "Question target"),
    ...(row.targetRevision === undefined ? {} : { targetRevision: questionLine("targetRevision", "Target revision") }),
    channel: row.channel == null ? null : questionLine("channel", "Answer channel"),
    ...(row.recommendation === undefined ? {} : { recommendation: questionLine("recommendation", "Recommendation") }),
    ...(row.source === undefined ? {} : { source: atReportField(questionField + ".source", () => reportLink(row.source, "Question source")) }),
    options,
  };
}

function reportOutcomes(input: unknown, observedAt: string, deliveries: boolean) {
  const listField = deliveries ? "deliveries" : "decisions";
  if (!Array.isArray(input)) throw new ReportFieldError(listField, "Report outcomes must be a list");
  const rows = input.map((value, index) => {
    const field = `${listField}.${index}`;
    const row = requireFields(value, ["id", "title", "recordedAt", ...(deliveries ? ["source"] : [])],
      deliveries ? "Delivery" : "Decision", ["source", "detail", ...(deliveries ? ["recordedPrecision"] : [])], field);
    const recordedAt = atReportField(field + ".recordedAt", () => reportInstant(row.recordedAt, "Outcome date"));
    if (recordedAt > observedAt) throw new ReportFieldError(field + ".recordedAt", "An outcome is newer than its report");
    if (row.recordedPrecision !== undefined &&
        (row.recordedPrecision !== "day" || !recordedAt.endsWith("T00:00:00.000Z"))) {
      throw new ReportFieldError(field + ".recordedPrecision", "Day-precision delivery dates use midnight UTC");
    }
    return {
      id: atReportField(field + ".id", () => identifier(row.id, "Outcome")),
      title: atReportField(field + ".title", () => line(row.title, "Outcome title")), recordedAt,
      ...(row.recordedPrecision === "day" ? { recordedPrecision: "day" as const } : {}),
      ...(row.detail === undefined ? {} : { detail: atReportField(field + ".detail", () => line(row.detail, "Outcome detail")) }),
      ...(row.source === undefined ? {} : { source: atReportField(field + ".source", () => reportLink(row.source, "Outcome evidence")) }),
    };
  });
  distinctIds(rows, deliveries ? "delivery" : "decision", listField);
  return rows.sort((a, b) => {
    const byDate = b.recordedAt.localeCompare(a.recordedAt);
    if (byDate || !deliveries) return byDate;
    return a.id < b.id ? -1 : 1;
  });
}

export class ReportFieldError extends Error {
  constructor(readonly field: string, message: string) { super(message); }
}

export class HistoryRangeError extends ReportFieldError {
  constructor() { super("historyRange", "Invalid historyRange"); }
}

function safeReportFieldName(value: string) {
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value) && value !== "prototype" && !Object.hasOwn(Object.prototype, value);
}

export function isReportFieldPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 256) return false;
  const [root, ...nested] = value.split(".");
  return safeReportFieldName(root) &&
    nested.every((segment) => safeReportFieldName(segment) || /^(?:0|[1-9][0-9]{0,6})$/.test(segment));
}

function reportProperty(field: string | undefined, property: string) {
  return field === undefined ? undefined : field ? field + "." + property : property;
}

function fieldError(message: string, field: string | undefined) {
  return field === undefined ? new Error(message) : new ReportFieldError(field || "report", message);
}

function atReportField<T>(field: string | undefined, validate: () => T): T {
  if (field === undefined) return validate();
  try { return validate(); }
  catch (error) {
    if (error instanceof ReportFieldError) throw error;
    throw fieldError(error instanceof Error ? error.message : "Invalid report field", field);
  }
}

function historyBounds(value: unknown) {
  try {
    const range = requireFields(value, [], "historyRange", ["start", "end"]);
    const start = "start" in range ? reportInstant(range.start, "historyRange start") : undefined;
    const end = "end" in range ? reportInstant(range.end, "historyRange end") : undefined;
    if ((!start && !end) || (start && end && start > end)) throw new HistoryRangeError();
    return { start, end };
  } catch {
    throw new HistoryRangeError();
  }
}

export function prepareHubReport(input: unknown) {
  if (input && typeof input === "object" && "historyCoverage" in input &&
      input.historyCoverage === "complete" && Object.hasOwn(input, "historyRange")) {
    const { historyRange, ...report } = input as Record<string, unknown>;
    const { start, end } = historyBounds(historyRange);
    return validateHubReport({
      ...report, historyCoverage: "partial", ...(start && end ? { historyRange: { start, end } } : {}),
    });
  }
  return validateHubReport(input);
}

function reportQueue(input: unknown, sessions: readonly Session[]) {
  if (!Array.isArray(input)) throw new ReportFieldError("queue", "Queue must be a list");
  const live = new Set(sessions.filter(({ archived, activity }) => !(archived ?? archivedActivity(activity))).map(({ id }) => id));
  const seen = new Set<number>();
  return input.map((value, index) => {
    const field = `queue.${index}`;
    const { number, title, next, sessionId } = requireFields(value, ["number", "title", "sessionId"], "Queue item", ["next"], field);
    if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0 || seen.has(number)) {
      throw new ReportFieldError(field + ".number", "Queue issue numbers must be positive and unique");
    }
    if (sessionId !== null && (typeof sessionId !== "string" || !live.has(sessionId))) {
      throw new ReportFieldError(field + ".sessionId", "Queue item must refer to a current session");
    }
    seen.add(number);
    return { number, title: atReportField(field + ".title", () => line(title, "Issue title")), sessionId,
      ...(next === undefined ? {} : { next: atReportField(field + ".next", () => line(next, "Pickup note")) }) };
  });
}

export function validateHubReport(input: unknown) {
  const row = requireFields(input, ["schemaVersion", "workspaceId", "workstreamId", "source", "observedAt",
    "historyCoverage", "sessions", "questions", "deliveries", "decisions"], "Workstream report",
    ["historyRange", "references", "referenceRepository", "queue"], "");
  atReportField("schemaVersion", () => version(row));
  const observedAt = atReportField("observedAt", () => reportInstant(row.observedAt, "Observation time"));
  const sessions = sessionList(row.sessions, observedAt, "sessions");
  const sessionIds = new Set(sessions.map(({ id }) => id));
  const questions = atReportField("questions", () => {
    if (!Array.isArray(row.questions)) throw new Error("Questions must be a list");
    const validated = row.questions.map((question, index) => {
      const field = `questions.${index}`;
      return atReportField(field, () => hubQuestion(question, sessionIds, field));
    });
    distinctIds(validated, "question", "questions");
    return validated;
  });
  const coverage = row.historyCoverage;
  if (coverage !== "complete" && coverage !== "partial" && coverage !== "unknown") {
    throw new ReportFieldError("historyCoverage", "historyCoverage must be complete, partial or unknown");
  }
  let historyRange: { start: string; end: string } | undefined;
  if (Object.hasOwn(row, "historyRange")) {
    const { start, end } = historyBounds(row.historyRange);
    if (!start || !end || coverage !== "partial") throw new HistoryRangeError();
    historyRange = { start, end };
  }
  const references = row.references === undefined ? undefined : forgeReferences(row.references, "references");
  const repository = row.referenceRepository;
  if (repository !== undefined && (typeof repository !== "string" ||
      !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository))) {
    throw new ReportFieldError("referenceRepository", "Invalid reference repository");
  }
  if (row.queue !== undefined && repository === undefined) {
    throw new ReportFieldError("referenceRepository", "Queue items require a reference repository");
  }
  const queue = row.queue === undefined ? undefined : reportQueue(row.queue, sessions);
  const byNumber = new Map(references?.map((reference) => [reference.number, reference]));
  for (const [index, { reference }] of sessions.entries()) {
    if (!reference) continue;
    const other = byNumber.get(reference.number);
    if (other && (other.kind !== reference.kind || other.state !== reference.state)) {
      throw new ReportFieldError(`sessions.${index}.reference`, "Contradictory GitHub reference");
    }
    byNumber.set(reference.number, reference);
  }
  for (const [index, item] of (queue ?? []).entries()) {
    if (byNumber.get(item.number)?.kind === "pull-request") {
      throw new ReportFieldError(`queue.${index}.number`, "Queue items must refer to GitHub issues");
    }
  }
  return {
    schemaVersion: 1 as const,
    workspaceId: atReportField("workspaceId", () => identifier(row.workspaceId, "Workspace")),
    workstreamId: atReportField("workstreamId", () => identifier(row.workstreamId, "Workstream")),
    source: atReportField("source", () => line(row.source, "Source")), observedAt, historyCoverage: coverage,
    ...(historyRange ? { historyRange } : {}), ...(references ? { references } : {}), ...(queue ? { queue } : {}),
    ...(repository !== undefined ? { referenceRepository: repository } : {}), sessions, questions,
    deliveries: reportOutcomes(row.deliveries, observedAt, true),
    decisions: reportOutcomes(row.decisions, observedAt, false),
  };
}

export type ForgeReference =
  | { kind: "issue"; number: number; state: "open" | "closed" | "unknown" }
  | { kind: "pull-request"; number: number; state: "open" | "draft" | "closed" | "merged" | "unknown" };

function forgeReference(input: unknown, field?: string): ForgeReference {
  const { kind, number, state } = requireFields(input, ["kind", "number", "state"], "GitHub reference", [], field);
  if (kind !== "issue" && kind !== "pull-request") {
    throw fieldError("Invalid GitHub reference", reportProperty(field, "kind"));
  }
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0) {
    throw fieldError("Invalid GitHub reference", reportProperty(field, "number"));
  }
  if (state === "open" || state === "closed" || state === "unknown") return { kind, number, state };
  if (kind === "pull-request" && (state === "draft" || state === "merged")) return { kind, number, state };
  throw fieldError("Invalid GitHub reference", reportProperty(field, "state"));
}

export function forgeReferences(input: unknown, field?: "references") {
  if (!Array.isArray(input)) throw fieldError("GitHub references must be a list", field);
  const references = input.map((reference, index) => forgeReference(reference, reportProperty(field, String(index))));
  const numbers = new Set<number>();
  for (const [index, { number }] of references.entries()) {
    if (numbers.has(number)) throw fieldError("Duplicate GitHub reference", reportProperty(field, index + ".number"));
    numbers.add(number);
  }
  return references;
}

export function archivedActivity(activity: string) {
  return /(?:^|[,;]\s*)(?:(?:done|finished|merged|delivered)[,; ]+)?(?:stopped and )?archived\b(?!\s+(?:if|when|later|next)\b)/i.test(activity);
}

function sessionRecord(input: unknown, reportField?: string) {
  const row = requireFields(input,
    ["id", "name", "state", "activity", "blockers", "next", "owner", "host", "harness", "checkedAt"],
    "Session", ["reference", "archived"], reportField);
  const sessionLine = (key: string, label: string) => atReportField(reportProperty(reportField, key), () => line(row[key], label));
  const blockersField = reportProperty(reportField, "blockers");
  if (!isSessionState(row.state)) {
    throw fieldError("Unsupported session state", reportProperty(reportField, "state"));
  }
  if (!Array.isArray(row.blockers)) throw fieldError("Blockers must be a list", blockersField);
  if (row.archived !== undefined && typeof row.archived !== "boolean") {
    throw fieldError("Invalid archived session flag", reportProperty(reportField, "archived"));
  }
  if (row.state === "blocked" && row.blockers.length === 0) {
    throw fieldError("A blocked session must name its blockers", blockersField);
  }
  const blockers = row.blockers.map((input, index) => {
    const field = reportProperty(blockersField, String(index));
    const blocker = requireFields(input, ["id", "label"], "Blocker", [], field);
    return {
      id: atReportField(reportProperty(field, "id"), () => identifier(blocker.id, "Blocker")),
      label: atReportField(reportProperty(field, "label"), () => line(blocker.label, "Blocker label")),
    };
  });
  distinctIds(blockers, "blocker", blockersField);
  return {
    id: atReportField(reportProperty(reportField, "id"), () => identifier(row.id, "Session ID")),
    name: sessionLine("name", "Session name"),
    state: row.state,
    activity: sessionLine("activity", "Activity"),
    blockers,
    next: sessionLine("next", "Next step"),
    owner: sessionLine("owner", "Owner action"),
    host: sessionLine("host", "Host"),
    harness: sessionLine("harness", "Harness"),
    checkedAt: row.checkedAt === null ? null : reportField
      ? atReportField(reportField + ".checkedAt", () => instant(reportInstant(row.checkedAt, "Session check"), "Session check"))
      : instant(row.checkedAt, "Session check"),
    ...(Object.hasOwn(row, "reference") ? { reference: forgeReference(row.reference, reportProperty(reportField, "reference")) } : {}),
    ...(row.archived !== undefined ? { archived: row.archived } : {}),
  };
}

function sessionList(value: unknown, publishedAt: string, reportField?: "sessions") {
  if (!Array.isArray(value)) throw fieldError("Sessions must be a list", reportField);
  const sessions = value.map((input, index) => sessionRecord(input, reportProperty(reportField, String(index))));
  distinctIds(sessions, "session", reportField);
  const future = sessions.findIndex(({ checkedAt }) => checkedAt !== null && checkedAt > publishedAt);
  if (future >= 0) {
    throw fieldError("A session check is newer than its publication", reportProperty(reportField, future + ".checkedAt"));
  }
  return sessions;
}

function outcomeList(value: unknown, publishedAt: string): Outcome[] {
  if (!Array.isArray(value)) throw new Error("Outcomes must be a list");
  const outcomes = value.map((input) => {
    const outcome = requireFields(input, ["id", "kind", "title", "detail", "recordedAt"], "Outcome", ["source", "sessionId"]);
    if (outcome.kind !== "built" && outcome.kind !== "decision") throw new Error("Unsupported outcome kind");
    const recordedAt = instant(outcome.recordedAt, "Outcome date");
    if (recordedAt > publishedAt) throw new Error("An outcome is newer than its publication");

    const record: Outcome = {
      id: identifier(outcome.id, "Outcome ID"),
      kind: outcome.kind,
      title: line(outcome.title, "Outcome title"),
      detail: line(outcome.detail, "Outcome detail"),
      recordedAt,
    };
    if (Object.hasOwn(outcome, "sessionId")) {
      if (outcome.kind !== "decision") throw new Error("Only decisions can link to a session");
      record.sessionId = outcome.sessionId === null ? null : identifier(outcome.sessionId, "Decision session ID");
    }
    if (Object.hasOwn(outcome, "source")) {
      const source = URL.parse(line(outcome.source, "Outcome source"));
      if (source?.protocol !== "https:" || source.username || source.password) {
        throw new Error("Outcome source must be an HTTPS URL without credentials");
      }
      record.source = source.href;
    }
    return record;
  });
  if (new Set(outcomes.map(({ id }) => id)).size !== outcomes.length) {
    throw new Error("Duplicate outcome ID");
  }
  return outcomes.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
}

function version(input: Record<string, unknown>) {
  if (input.schemaVersion !== 1) throw new Error("Unsupported workstream schema version");
}

function askList(value: unknown, allowMissingReply = false) {
  if (!Array.isArray(value)) throw new Error("Pending questions must be a list");
  const asks = value.map((input) => {
    const ask = requireFields(input, ["id", "sessionId", "title", "reason", "target", "channel", "options"],
      "Pending question", ["revision", "status", "delivery", "recommendation", "source"]);
    const { status, revision, delivery } = ask;
    if (status !== undefined && status !== "open" && status !== "answered"
        && status !== "superseded" && status !== "withdrawn") {
      throw new Error("Unsupported question status");
    }
    if (revision !== undefined) checkRevision(revision);
    if (delivery !== undefined && (status !== "answered" || (delivery !== "pending" && delivery !== "confirmed"))) {
      throw new Error("Question delivery requires a recorded answer");
    }
    if (!Array.isArray(ask.options) || (!allowMissingReply && !ask.options.length)) throw new Error("A pending question needs reply options");
    const options = ask.options.map((input) => {
      const required = allowMissingReply ? ["label", "detail"] : ["label", "detail", "reply"];
      const optional = allowMissingReply ? ["reply", "recommended", "authorization", "replyChannel"] : ["recommended"];
      const option = requireFields(input, required, "Reply option", optional);
      if (option.replyChannel !== undefined && option.reply === undefined) throw new Error("An option channel requires an exact reply");
      if (option.recommended !== undefined && typeof option.recommended !== "boolean") {
        throw new Error("Invalid recommendation flag");
      }
      return {
        label: line(option.label, "Option label"),
        detail: allowMissingReply && option.detail === "" ? "" : line(option.detail, "Option effect"),
        ...(option.reply === undefined ? {} : { reply: line(option.reply, "Exact reply") }),
        ...(option.replyChannel === undefined ? {} : { replyChannel: line(option.replyChannel, "Option reply channel") }),
        ...(option.authorization === undefined ? {} : { authorization: line(option.authorization, "Option authorization") }),
        ...(option.recommended === undefined ? {} : { recommended: option.recommended }),
      };
    });
    const replies = options.flatMap(({ reply }) => reply === undefined ? [] : [reply]);
    if (!allowMissingReply && new Set(replies).size !== replies.length) throw new Error("Duplicate exact reply");
    if (options.filter(({ recommended }) => recommended).length > 1) throw new Error("Multiple recommended options");
    const source = ask.source === undefined ? undefined : URL.parse(line(ask.source, "Question source"));
    if (ask.source !== undefined && (source?.protocol !== "https:" || source.username || source.password)) {
      throw new Error("Question source must be an HTTPS URL without credentials");
    }
    return {
      id: identifier(ask.id, "Pending question ID"),
      sessionId: allowMissingReply && ask.sessionId === null ? null : identifier(ask.sessionId, "Pending question session ID"),
      title: line(ask.title, "Pending question title"),
      reason: line(ask.reason, "Pending question reason"),
      target: line(ask.target, "Decision target"),
      channel: allowMissingReply && ask.channel === null ? null : line(ask.channel, "Reply channel"),
      options,
      ...(ask.recommendation === undefined ? {} : { recommendation: line(ask.recommendation, "Recommendation") }),
      ...(source ? { source: source.href } : {}),
      ...(revision === undefined ? {} : { revision }),
      ...(status === undefined ? {} : { status }),
      ...(delivery === undefined ? {} : { delivery }),
    };
  });
  if (new Set(asks.map(({ id }) => id)).size !== asks.length) throw new Error("Duplicate pending question ID");
  return asks;
}

function checkRevision(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new Error("Invalid snapshot revision");
}

export function validateSnapshot(input: unknown, { allowMissingReply = false } = {}) {
  const row = requireFields(input, ["schemaVersion", "revision", "publishedAt", "workstream", "sessions"], "Snapshot", ["outcomes", "progress", "asks"]);
  version(row);
  checkRevision(row.revision);
  const workstream = requireFields(row.workstream, ["id", "title", "description"], "Workstream");
  const publishedAt = instant(row.publishedAt, "Publication");
  const sessions = sessionList(row.sessions, publishedAt);
  const outcomes = Object.hasOwn(row, "outcomes") ? outcomeList(row.outcomes, publishedAt) : undefined;
  const asks = Object.hasOwn(row, "asks") ? askList(row.asks, allowMissingReply) : undefined;
  const sessionIds = new Set(sessions.map(({ id }) => id));
  for (const { id, sessionId } of outcomes ?? []) {
    if (typeof sessionId === "string" && !sessionIds.has(sessionId)) {
      throw new Error("Decision " + id + " references an unknown session");
    }
  }
  for (const { id, sessionId } of asks ?? []) {
    if (sessionId !== null && !sessionIds.has(sessionId)) throw new Error("Pending question " + id + " references an unknown session");
  }
  return {
    schemaVersion: 1 as const,
    revision: row.revision,
    publishedAt,
    workstream: {
      id: identifier(workstream.id, "Workstream ID"),
      title: line(workstream.title, "Workstream title"),
      description: line(workstream.description, "Workstream description"),
    },
    sessions,
    ...(outcomes ? { outcomes } : {}),
    ...(asks ? { asks } : {}),
    ...(Object.hasOwn(row, "progress") ? { progress: line(row.progress, "Queue summary") } : {}),
  };
}

function checkLedgerSize(body: string) {
  if (new TextEncoder().encode(body).byteLength > maxLedgerBytes) throw new Error("Ledger exceeds 256 KB");
  return body;
}

function managedSection(body: string) {
  checkLedgerSize(body);
  const start = body.indexOf(startMarker);
  const end = body.indexOf(endMarker);
  const data = body.indexOf(dataMarker);
  if (start < 0 && end < 0 && data < 0) return null;
  if (start < 0 || end <= start || data <= start || data >= end ||
      body.lastIndexOf(startMarker) !== start || body.lastIndexOf(endMarker) !== end ||
      body.lastIndexOf(dataMarker) !== data ||
      body.slice(end - 5, end) !== "\n-->\n" || body[data + dataMarker.length] !== "\n") {
    throw new Error("Workstream ledger section is incomplete or ambiguous");
  }
  return { start, end: end + endMarker.length, json: body.slice(data + dataMarker.length + 1, end - 5) };
}

export function readSnapshotIfPresent(body: string): Snapshot | null {
  const section = managedSection(body);
  return section ? validateSnapshot(JSON.parse(section.json)) : null;
}

export function readSnapshot(body: string): Snapshot {
  const snapshot = readSnapshotIfPresent(body);
  if (!snapshot) throw new Error("The ledger has no workstream snapshot");
  return snapshot;
}

const markdownCell = (value: string) => value
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/[\\\u0060*_[\]~|]/g, "\\$&");

function blockerText(blocker: { id: string; label: string }) {
  const prefix = /^\d+$/.test(blocker.id) ? "#" : "";
  return prefix + blocker.id + " " + blocker.label;
}

function renderOutcomes({ outcomes, sessions }: Snapshot) {
  if (!outcomes) return [];
  const sessionNames = new Map(sessions.map(({ id, name }) => [id, name]));
  const sections = [["built", "What’s been built"], ["decision", "What’s been decided"]];
  return [...sections.flatMap(([kind, label]) => {
    const entries = outcomes.filter((outcome) => outcome.kind === kind);
    return [
      "### " + label,
      "",
      ...(entries.length ? entries.map((outcome) => {
        const scope = outcome.sessionId === null ? "Workstream" : sessionNames.get(outcome.sessionId ?? "") ?? "Session unlinked";
        const context = kind === "decision" ? " (" + markdownCell(scope) + ")" : "";
        return "- **" + markdownCell(outcome.title) + "**" + context + ". " + markdownCell(outcome.detail) +
          (outcome.source ? " [Source](<" + outcome.source + ">)" : "");
      }) : ["None recorded."]),
      "",
    ];
  }), "### Sessions", ""];
}

function renderSection(snapshot: Snapshot) {
  const rows = snapshot.sessions.map((session) =>
    "| " + [
      session.name,
      sessionStates[session.state],
      session.blockers.map(blockerText).join(", ") || (session.state === "unknown" ? "Unknown" : "None"),
      session.next,
      session.owner,
    ].map(markdownCell).join(" | ") + " |",
  );
  const serialized = JSON.stringify(snapshot).replace(/--/g, "\\u002d\\u002d");
  return [
    startMarker,
    "## Workstream overview",
    "",
    "Snapshot " + snapshot.revision + " · " + snapshot.publishedAt,
    "",
    ...(snapshot.progress ? [markdownCell(snapshot.progress), ""] : []),
    ...renderOutcomes(snapshot),
    "| Work | State | Waiting on | Next step | From you |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
    dataMarker,
    serialized,
    "-->",
    endMarker,
  ].join("\n");
}

export function initializeLedger(body: string, input: unknown) {
  if (managedSection(body)) throw new Error("The ledger already has a workstream snapshot");
  const snapshot = validateSnapshot(input);
  if (snapshot.revision !== 1) throw new Error("The first snapshot must have revision 1");
  return checkLedgerSize(renderSection(snapshot) + "\n\n" + body);
}

export function publishLedger(body: string, input: unknown) {
  const section = managedSection(body);
  if (!section) throw new Error("The ledger has no workstream snapshot");
  const current = validateSnapshot(JSON.parse(section.json));
  const batch = requireFields(input, ["schemaVersion", "workstreamId", "expectedRevision", "publishedAt", "sessions"], "Update", ["outcomes", "progress", "asks"]);
  version(batch);
  checkRevision(batch.expectedRevision);
  if (batch.workstreamId !== current.workstream.id) throw new Error("Update targets a different workstream");
  const publishedAt = instant(batch.publishedAt, "Publication");
  const sessions = new Map(current.sessions.map((session) => [session.id, session]));
  const changes = sessionList(batch.sessions, publishedAt)
    .filter((session) => JSON.stringify(sessions.get(session.id)) !== JSON.stringify(session));
  const hasOutcomes = Object.hasOwn(batch, "outcomes");
  const outcomes = new Map(current.outcomes?.map((outcome) => [outcome.id, outcome]));
  const outcomeChanges = (hasOutcomes ? outcomeList(batch.outcomes, publishedAt) : [])
    .filter((outcome) => JSON.stringify(outcomes.get(outcome.id)) !== JSON.stringify(outcome));
  const { progress: previousProgress, ...currentRecords } = current;
  const progress = Object.hasOwn(batch, "progress") ? line(batch.progress, "Queue summary") : undefined;
  const progressChanged = progress !== undefined && progress !== previousProgress;
  const asks = Object.hasOwn(batch, "asks") ? askList(batch.asks) : current.asks;
  const asksChanged = JSON.stringify(asks) !== JSON.stringify(current.asks);
  const changed = changes.length + outcomeChanges.length + Number(progressChanged) + Number(asksChanged);
  const hasChanges = changed > 0 || (hasOutcomes && !current.outcomes);

  if (batch.expectedRevision > current.revision || (hasChanges && batch.expectedRevision !== current.revision)) {
    throw new Error("Snapshot revision changed. Read the ledger and prepare the update again.");
  }
  if (!hasChanges) return { body, revision: current.revision, changed: 0 };
  if (publishedAt < current.publishedAt) throw new Error("The publication is older than the current snapshot");

  for (const session of changes) {
    const existing = sessions.get(session.id);
    if (existing?.checkedAt && (!session.checkedAt || session.checkedAt < existing.checkedAt)) {
      throw new Error("Session " + session.id + " has an older observation");
    }
    sessions.set(session.id, session);
  }
  for (const outcome of outcomeChanges) {
    const existing = outcomes.get(outcome.id);
    if (existing && existing.kind !== outcome.kind) throw new Error("Outcome " + outcome.id + " changed kind");
    if (existing && outcome.recordedAt < existing.recordedAt) {
      throw new Error("Outcome " + outcome.id + " has an older record");
    }
    if (outcome.kind === "decision" && typeof outcome.sessionId !== "string") {
      throw new Error("Decision " + outcome.id + " needs an owning session");
    }
    outcomes.set(outcome.id, outcome);
  }

  const updated = validateSnapshot({
    ...currentRecords, revision: current.revision + 1, publishedAt, sessions: [...sessions.values()],
    ...(hasOutcomes || current.outcomes ? { outcomes: [...outcomes.values()] } : {}),
    ...(asks ? { asks } : {}),
    ...(progress ? { progress } : {}),
  });
  return {
    body: checkLedgerSize(body.slice(0, section.start) + renderSection(updated) + body.slice(section.end)),
    revision: updated.revision,
    changed,
  };
}
