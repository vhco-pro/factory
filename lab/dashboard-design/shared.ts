// Shared by the four designs: the read loop, the view model and the parts every
// design shows the same way. The model is built from the PrivateView Factory
// serves: the report, the projected Canvas graph and the decision evidence.
import { canvasLabel, canvasRelationships, type CanvasEdge, type CanvasNode } from "../../src/canvas-model";
import type { DecisionEvidence, SourceEvidence } from "../../src/context";
import { acceptanceChoices, acceptanceDraft, holdAcceptanceDraft } from "../../src/decision-draft";
import { ownerHolds } from "../../src/history";
import type { FactoryReport, PrivateView } from "../../src/view";

export type Kind = "you" | "blocked" | "failed" | "unknown" | "running" | "queued" | "done" | "reference";
export type Group = "you" | "blocked" | "running" | "queued" | "done";
export type EdgeState = NonNullable<CanvasEdge["state"]>;
export type Wait = { key: string; label: string; state: EdgeState | "text"; item?: Item; edge?: CanvasEdge };
export type Ask = { id: string; title: string; reason: string; item?: Item; recommendation?: string; channel?: string; source?: string;
  revision?: string; evidence?: DecisionEvidence; options: { label: string; detail: string; reply?: string; recommended?: boolean; draft?: boolean }[] };
export type Item = { id: string; node: CanvasNode; type: "ticket" | "session" | "run" | "reference"; kind: Kind; group: Group; title: string; ref: string;
  activity: string; next?: string; owner?: string; device: string; harness?: string; checkedAt?: string | null; late: boolean;
  asks: Ask[]; waits: Wait[]; unblocks: Item[]; sessions: CanvasNode[]; runs: CanvasNode[]; archived: boolean; conflict: boolean };
export type Event = { id: string; kind: "built" | "decision" | "run"; title: string; detail?: string; time?: string; source?: string; state?: string };
export type Model = { view: PrivateView; report: FactoryReport; now: number; items: Item[]; byId: Map<string, Item>; groups: Record<Group, Item[]>;
  asks: Ask[]; history: Event[]; total: number; archived: Item[]; references: Item[] };

export const kinds: Record<Kind, { label: string; icon: string }> = {
  you: { label: "Needs you", icon: "you" }, blocked: { label: "Blocked", icon: "blocked" }, failed: { label: "Failed", icon: "failed" },
  unknown: { label: "Unknown", icon: "unknown" }, running: { label: "In progress", icon: "running" }, queued: { label: "Queued", icon: "queued" },
  done: { label: "Finished", icon: "done" }, reference: { label: "Reference", icon: "outside" },
};
export const groups: Record<Group, string> = { you: "Needs you", blocked: "Blocked", running: "Running", queued: "Queued", done: "Finished" };
// Relationship states, in Factory's words. Each has its own line style on a canvas, so colour is never the only signal.
export const edgeStates: Record<EdgeState | "text", { label: string; tone: Kind; icon: string }> = {
  blocked: { label: "Blocking", tone: "blocked", icon: "blocked" },
  conflict: { label: "Sources disagree", tone: "you", icon: "late" },
  "base-available": { label: "Base available", tone: "running", icon: "running" },
  unverified: { label: "Unverified", tone: "unknown", icon: "unknown" },
  satisfied: { label: "Satisfied", tone: "done", icon: "done" },
  text: { label: "Reported, no verified link", tone: "unknown", icon: "outside" },
};

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Every report-controlled field is rendered as inert text. */
export const esc = (value: string | number) => String(value).replace(/[&<>"']/g, (character) => entities[character]);

const paths: Record<string, string> = {
  you: '<path d="M2.5 3h11v8H8.2L5 13.6V11H2.5z"/><path d="M8 5.2v2.6M8 9.3v.2"/>',
  blocked: '<circle cx="8" cy="8" r="5.6"/><path d="M5.4 8h5.2"/>',
  failed: '<circle cx="8" cy="8" r="5.6"/><path d="m6 6 4 4m0-4-4 4"/>',
  unknown: '<circle cx="8" cy="8" r="5.6" stroke-dasharray="2.2 1.8"/><path d="M6.7 6.6a1.4 1.4 0 1 1 2 1.3c-.5.3-.7.6-.7 1.1M8 10.7v.2"/>',
  running: '<circle cx="8" cy="8" r="5.6"/><path d="m6.9 5.7 3.4 2.3-3.4 2.3z" fill="currentColor"/>',
  queued: '<circle cx="8" cy="8" r="5.6"/><path d="M5.3 8h.2M7.9 8h.2M10.5 8h.2"/>',
  done: '<circle cx="8" cy="8" r="5.6"/><path d="m5.4 8.2 1.8 1.8 3.4-3.7"/>',
  built: '<path d="M8 10V3.2M5.4 5.8 8 3.2l2.6 2.6M3 10.2v2.6h10v-2.6"/>',
  decision: '<path d="m8 2.4 5.6 5.6L8 13.6 2.4 8z"/><path d="m6.3 8.1 1.2 1.2 2.2-2.4"/>',
  run: '<rect x="2.4" y="3" width="11.2" height="10" rx="1.8"/><path d="m5 6.6 1.9 1.6L5 9.8M8.6 10h2.4"/>',
  outside: '<rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2" stroke-dasharray="2.2 1.8"/><path d="M6 10 10 6M7 6h3v3"/>',
  clock: '<circle cx="8" cy="8" r="5.6"/><path d="M8 4.9V8l2 1.3"/>',
  late: '<path d="M8 2.6 14 13H2z"/><path d="M8 6.6v2.8M8 11v.2"/>',
  ticket: '<circle cx="8" cy="8" r="5.6"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/>',
  session: '<rect x="2.4" y="3" width="11.2" height="10" rx="1.8"/><path d="m5 6.6 1.9 1.6L5 9.8M8.6 10h2.4"/>',
  stream: '<circle cx="4" cy="4" r="1.8"/><circle cx="12" cy="4" r="1.8"/><circle cx="8" cy="12.2" r="1.8"/><path d="M5.8 4h4.4M4.9 5.6l2.3 5M11.1 5.6l-2.3 5"/>',
  link: '<path d="M9 3.5h3.5V7M12.5 3.5 7.5 8.5M11 9.5v2a1 1 0 0 1-1 1H4.5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/>',
  back: '<path d="M13 8H3.5M7 4.5 3.5 8 7 11.5"/>',
};
export const icon = (name: string) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true">${paths[name] ?? paths.ticket}</svg>`;
export const badge = (kind: Kind) => `<span class="badge k-${kind}">${icon(kinds[kind].icon)}${kinds[kind].label}</span>`;
export const stateBadge = (state: Wait["state"]) => `<span class="badge k-${edgeStates[state].tone} s-${state}">${icon(edgeStates[state].icon)}${edgeStates[state].label}</span>`;

const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function ago(iso: string, now: number) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  const label = minutes < 1 ? "just now" : minutes < 60 ? minutes + " min ago" : minutes < 60 * 36 ? Math.round(minutes / 60) + " h ago" : Math.round(minutes / 1440) + " days ago";
  return `<time datetime="${esc(iso)}" title="${esc(absolute.format(new Date(iso)))}">${label}</time>`;
}
/** Only HTTPS sources become links, and they open away from the dashboard. */
export const sourceLink = (url: string | undefined, label = "Source") => url?.startsWith("https://")
  ? `<a class="source" href="${esc(url)}" target="_blank" rel="noreferrer">${icon("link")}${esc(label)}</a>` : "";
const refOf = (node: CanvasNode) => {
  const match = node.target && /\/(pull|issues)\/([1-9]\d*)$/.exec(node.target);
  return match ? `${match[1] === "pull" ? "PR " : ""}#${match[2]}` : "";
};

export function buildModel(view: PrivateView & { report: FactoryReport }, now = Date.now()): Model {
  const { report } = view;
  const graph = view.context?.canvas ?? { root: "", nodes: [], edges: [] };
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const sessions = new Map(report.sessions.map((session) => [session.id, session]));
  const observed = Date.parse(report.observedAt);
  const folded = new Map<string, string>();
  for (const edge of graph.edges) if (edge.kind === "session-for" || edge.kind === "run-for") folded.set(edge.from, edge.to);
  const items: Item[] = [];
  const byId = new Map<string, Item>();
  for (const node of graph.nodes) {
    const kind = node.row.kind;
    if (node.id === graph.root || kind === "question" || folded.has(node.id)) continue;
    // A run that names no work item is history, not a card.
    if (kind === "run") continue;
    const type = node.id.startsWith("reference:") ? "reference" : kind === "session" ? "session" : "ticket";
    const item: Item = { id: node.id, node, type, kind: "queued", group: "queued", title: canvasLabel(node.title), ref: refOf(node), activity: canvasLabel(node.note ?? ""),
      next: node.next, owner: node.owner, device: node.row.device, late: false, asks: [], waits: [], unblocks: [], sessions: [], runs: [],
      archived: node.row.archived, conflict: false };
    items.push(item);
    byId.set(node.id, item);
  }
  for (const [from, to] of folded) {
    const item = byId.get(to);
    const node = nodes.get(from);
    if (item && node) (node.row.kind === "session" ? item.sessions : item.runs).push(node);
  }
  const worker = (item: Item) => item.type === "session" ? sessions.get(item.id.slice(8)) : sessions.get(item.sessions[0]?.id.slice(8) ?? "");
  for (const item of items) {
    for (const edge of canvasRelationships(graph, item.id)) {
      if (edge.kind !== "depends-on") continue;
      const other = byId.get(edge.from === item.id ? edge.to : edge.from);
      if (edge.from === item.id) item.waits.push({ key: edge.id, label: other?.title ?? edge.to, state: edge.state ?? "unverified", item: other, edge });
      else if (other && edge.state === "blocked") item.unblocks.push(other);
    }
    for (const label of item.node.blockers ?? []) item.waits.push({ key: item.id + ":" + label, label, state: "text" });
    for (const session of item.sessions) for (const label of session.blockers ?? []) item.waits.push({ key: session.id + ":" + label, label, state: "text" });
    const session = worker(item);
    if (session) {
      item.activity = session.activity;
      item.next = session.next;
      item.owner = /^(none|nothing( needed)?\.?)$/i.test(session.owner) ? undefined : session.owner;
      item.harness = session.harness;
      item.device = session.host;
      item.checkedAt = session.checkedAt;
      item.late = session.state !== "done" && (session.checkedAt === null || observed - Date.parse(session.checkedAt) > 30 * 60_000);
      item.archived ||= session.archived === true;
    }
  }
  // Decisions: reported questions with their choices, and queue holds that await acceptance of one exact revision.
  const asks: Ask[] = [];
  for (const question of report.questions) {
    const edge = graph.edges.find(({ kind, from }) => kind === "decision-for" && from === "question:" + question.id);
    const target = edge && (byId.get(edge.to) ?? byId.get(folded.get(edge.to) ?? ""));
    const draft = acceptanceDraft(question, report.referenceRepository);
    const ask: Ask = { id: "q-" + question.id, title: canvasLabel(question.title), reason: canvasLabel(question.reason), item: target, source: question.source,
      recommendation: question.recommendation, channel: question.channel ?? undefined, revision: draft?.revision ?? question.targetRevision,
      evidence: view.context?.questions[question.id],
      options: question.options.length ? question.options.map(({ label, detail, reply, recommended }) => ({ label, detail, reply, recommended }))
        : draft ? draftOptions(draft) : [] };
    asks.push(ask);
    target?.asks.push(ask);
  }
  const asked = new Set(asks.flatMap(({ item, revision }) => item && revision ? [item.id] : []));
  for (const hold of ownerHolds(report.queue ?? [])) {
    const item = byId.get("ticket:" + hold.number);
    if (!item || asked.has(item.id)) continue;
    const draft = holdAcceptanceDraft(hold, report.referenceRepository);
    const ask: Ask = { id: "hold-" + hold.number, title: draft ? `Accept revision ${draft.revision} of “${item.title}”?` : `“${item.title}” is waiting for your approval`,
      reason: canvasLabel(hold.next ?? ""), item, source: item.node.source, revision: draft?.revision, evidence: view.context?.holds[String(hold.number)],
      options: draft ? draftOptions(draft) : [] };
    asks.push(ask);
    item.asks.push(ask);
  }
  for (const item of items) {
    const session = worker(item);
    const states = new Set(item.waits.map(({ state }) => state));
    item.conflict = states.has("conflict");
    item.kind = item.type === "reference" ? "reference" : item.asks.length || session?.state === "attention" ? "you"
      : session?.state === "failed" ? "failed" : states.has("blocked") || states.has("conflict") || session?.state === "blocked" ? "blocked"
      : session?.state === "unknown" ? "unknown" : session?.state === "active" ? "running" : session?.state === "done" ? "done" : "queued";
    item.group = item.kind === "failed" || item.kind === "unknown" ? "blocked" : item.kind === "reference" ? "done" : item.kind;
  }
  const live = items.filter(({ archived, type }) => !archived && type !== "reference");
  const pick = (group: Group) => live.filter((item) => item.group === group);
  const history: Event[] = [
    ...report.deliveries.map(({ id, title, detail, recordedAt, source }) => ({ id: "d-" + id, kind: "built" as const, title, detail, time: recordedAt, source })),
    ...report.decisions.map(({ id, title, detail, recordedAt, source }) => ({ id: "c-" + id, kind: "decision" as const, title, detail, time: recordedAt, source })),
    ...(report.recordedRuns ?? []).map(({ id, title, detail, time, evidence, state }) => ({ id: "r-" + id, kind: "run" as const, title, detail, time, source: evidence, state })),
  ].sort((a, b) => (b.time ?? "").localeCompare(a.time ?? ""));
  return { view, report, now, items, byId, asks, history, total: live.length, archived: items.filter(({ archived }) => archived),
    references: items.filter(({ type }) => type === "reference"),
    groups: { you: pick("you"), blocked: pick("blocked"), running: pick("running"), queued: pick("queued"), done: pick("done") } };
}

function draftOptions(draft: { revision: string; address: string }) {
  const subject = `revision ${draft.revision} for issue #${draft.address.split("/").at(-1)}`;
  const reply = { accept: `I accept ${subject}.`, revise: `I’m requesting changes before accepting ${subject}.`, defer: `I’m deferring the decision on ${subject}.` };
  return acceptanceChoices.map(({ id, label, detail }) => ({ label, detail, reply: reply[id], draft: true }));
}

export const reference = (item: Item) => item.ref ? `<span class="ref">${esc(item.ref)}</span>` : "";
export function meta(item: Item, now: number) {
  if (!item.harness && item.device === "No device") return `<p class="meta"><span>No worker assigned</span></p>`;
  const checked = item.checkedAt ? `<span class="${item.late ? "late" : ""}">${item.late ? icon("late") : ""}checked ${ago(item.checkedAt, now)}</span>`
    : item.checkedAt === null ? `<span class="late">${icon("late")}never checked</span>` : "";
  return `<p class="meta"><span>${esc([item.harness, item.device].filter(Boolean).join(" on "))}</span>${checked}</p>`;
}

function evidence(source: SourceEvidence | undefined, now: number) {
  if (!source) return `<p class="quiet">No source is recorded for this relationship.</p>`;
  return `<blockquote class="excerpt">${esc(source.excerpt)}</blockquote><p class="meta"><span>checked ${ago(source.checkedAt, now)}</span>${sourceLink(source.url, "Open source")}</p>`;
}

/** One relationship: what it is, its recorded state, and the evidence behind it one click away. */
export function waitRow(wait: Wait, model: Model) {
  const state = edgeStates[wait.state];
  const sources = wait.edge ? [wait.edge.source, ...(wait.edge.otherSources ?? [])] : [];
  const title = `<span class="rel-title">${wait.item?.ref ? `<span class="ref">${esc(wait.item.ref)}</span> ` : ""}${esc(wait.label)}</span>`;
  if (!wait.edge) return `<li class="rel k-${state.tone}"><div class="rel-line">${icon(state.icon)}${title}<span class="rel-state">${state.label}</span></div></li>`;
  return `<li class="rel k-${state.tone}"><details data-keep="rel-${esc(wait.key)}"><summary class="rel-line">${icon(state.icon)}${title}<span class="rel-state">${state.label}</span></summary>
    <div class="rel-body">${sources.map((source) => evidence(source, model.now)).join("")}
    ${wait.item && wait.item.type !== "reference" ? `<button type="button" class="btn" data-select="${esc(wait.item.id)}">Open ${esc(wait.item.ref || "item")}</button>` : sourceLink(wait.item?.node.target, "Open on GitHub")}</div></details></li>`;
}

/** Relationships grouped by meaning: what blocks, then the rest by state, with a count each. */
export function waitGroups(item: Item, model: Model) {
  const order: Wait["state"][] = ["blocked", "conflict", "text", "base-available", "unverified", "satisfied"];
  return order.map((state) => {
    const rows = item.waits.filter((wait) => wait.state === state);
    if (!rows.length) return "";
    const list = (entries: Wait[]) => `<ul class="rels">${entries.map((wait) => waitRow(wait, model)).join("")}</ul>`;
    const title = state === "blocked" ? "Blocked by" : state === "text" ? "Reported blockers" : "Depends on · " + edgeStates[state].label.toLowerCase();
    return `<section class="rel-group"><h4>${title}<span class="count">${rows.length}</span></h4>${rows.length > 5
      ? list(rows.slice(0, 4)) + `<details class="more" data-keep="more-${esc(item.id)}-${state}"><summary>${rows.length - 4} more</summary>${list(rows.slice(4))}</details>` : list(rows)}</section>`;
  }).join("");
}

export function askCard(ask: Ask, model: Model, heading = "h3") {
  const prior = ask.evidence?.rows ?? [];
  const options = ask.options.map((option) => `
    <li class="option${option.recommended ? " recommended" : ""}">
      <div class="option-text"><p class="option-label"><strong>${esc(option.label)}</strong>${option.recommended ? '<span class="tag">Recommended</span>' : ""}</p>
        ${option.detail ? `<p class="option-detail">${esc(option.detail)}</p>` : ""}</div>
      ${option.reply ? `<div class="option-reply"><code>${esc(option.reply)}</code>
        <button type="button" class="btn" data-copy="${esc(option.reply)}" aria-label="Copy the reply for ${esc(option.label)}">Copy reply</button></div>` : ""}
    </li>`).join("");
  return `<article class="ask" data-ask="${esc(ask.id)}">
    <p class="ask-for">${icon("you")}${ask.item ? `For ${reference(ask.item)} ${esc(ask.item.title)}` : "For the whole workstream"}${ask.revision ? ` at <code>${esc(ask.revision)}</code>` : ""}</p>
    <${heading} class="ask-title">${esc(ask.title)}</${heading}>
    ${ask.reason && ask.reason !== ask.title ? `<p class="ask-reason">${esc(ask.reason)}</p>` : ""}
    ${prior.length ? `<div class="prior"><p class="prior-title">Prior decision<span class="rel-state">${esc(prior[0].state === "related" ? "related, applicability unverified" : prior[0].state)}</span></p>
      <p><strong>${esc(prior[0].title)}</strong></p><blockquote class="excerpt">${esc(prior[0].source.excerpt)}</blockquote>
      <p class="meta"><span>checked ${ago(prior[0].source.checkedAt, model.now)}</span>${sourceLink(prior[0].source.url, "Evidence")}</p></div>` : ""}
    ${ask.recommendation ? `<p class="ask-recommendation"><strong>Recommendation.</strong> ${esc(ask.recommendation)}</p>` : ""}
    ${options ? `<ul class="options">${options}</ul>` : `<p class="ask-reason">No reply choices are recorded. Open the source to answer.</p>`}
    <p class="ask-foot">${ask.options[0]?.draft ? "These are drafts: copying one publishes nothing." : ask.channel ? `Paste the reply in <strong>${esc(ask.channel)}</strong>.` : ""}
      ${sourceLink(ask.source ?? ask.item?.node.source, "Open source")}</p>
  </article>`;
}

export function historyList(model: Model, limit: number, heading = "h3") {
  if (!model.history.length) return '<p class="quiet">Nothing has been delivered, decided or run yet.</p>';
  const words = { built: "Delivered", decision: "Decided", run: "Run" };
  const item = (event: Event) => `<li class="event event-${event.kind}${event.state === "failed" ? " event-failed" : ""}">
      <span class="event-mark">${icon(event.kind === "run" && event.state === "failed" ? "failed" : event.kind)}</span>
      <div><p class="event-title"><span class="event-kind">${words[event.kind]}${event.kind === "run" && event.state ? " · " + esc(event.state) : ""}</span> ${esc(canvasLabel(event.title))}</p>
      ${event.detail ? `<p class="event-detail">${esc(canvasLabel(event.detail))}</p>` : ""}
      <p class="meta">${event.time ? `<time datetime="${esc(event.time)}">${clock.format(new Date(event.time))}</time>` : "<span>Time not recorded</span>"}${sourceLink(event.source)}</p></div>
    </li>`;
  const days = (entries: Event[]) => [...Map.groupBy(entries, ({ time }) => time ? dayLabel.format(new Date(time)) : "Undated")]
    .map(([day, events]) => `<${heading} class="day">${esc(day)}</${heading}><ol class="events">${events.map(item).join("")}</ol>`).join("");
  const rest = model.history.slice(limit);
  const coverage = model.report.historyCoverage === "complete" ? "" : '<p class="quiet coverage">History coverage is incomplete or unknown.</p>';
  return days(model.history.slice(0, limit)) + (rest.length
    ? `<details class="more" data-keep="history"><summary>${rest.length} earlier ${rest.length === 1 ? "entry" : "entries"}</summary>${days(rest)}</details>` : "") + coverage;
}

/** The inspector: identity, status and source first, then the decision, then relationships by meaning, prose last. */
export function itemDetail(item: Item, model: Model, heading = "h3") {
  const runs = item.runs.map((run) => `<li>${icon(run.status === "failed" ? "failed" : "run")}<span>${esc(run.title)}</span><span class="rel-state">${esc(run.status)}</span>${sourceLink(run.source)}</li>`).join("");
  return `<article class="detail" data-detail="${esc(item.id)}">
    <p class="detail-top">${icon(item.type)}<span>${item.type === "session" ? "Session" : item.type === "reference" ? "Referenced item" : "Work item"}</span>${reference(item)}</p>
    <${heading} class="detail-title">${esc(item.title)}</${heading}>
    <p class="detail-status">${badge(item.kind)}${sourceLink(item.node.source ?? item.node.target, item.ref ? "Open " + item.ref : "Source")}</p>
    ${item.asks.map((ask) => askCard(ask, model, "h4")).join("")}
    ${item.next ? `<p class="detail-fact"><span class="label">Next step</span>${esc(item.next)}</p>` : ""}
    ${item.owner ? `<p class="detail-fact"><span class="label">From you</span>${esc(item.owner)}</p>` : ""}
    ${waitGroups(item, model)}
    ${item.unblocks.length ? `<section class="rel-group"><h4>Blocks<span class="count">${item.unblocks.length}</span></h4><ul class="rels">${item.unblocks.map((next) =>
      `<li class="rel k-${next.kind}"><button type="button" class="rel-line rel-button" data-select="${esc(next.id)}">${icon(kinds[next.kind].icon)}<span class="rel-title">${reference(next)} ${esc(next.title)}</span><span class="rel-state">${kinds[next.kind].label}</span></button></li>`).join("")}</ul></section>` : ""}
    ${runs ? `<section class="rel-group"><h4>Runs<span class="count">${item.runs.length}</span></h4><ul class="runs">${runs}</ul></section>` : ""}
    ${meta(item, model.now)}
    ${item.activity ? `<details class="more" data-keep="update-${esc(item.id)}"><summary>Reported update</summary><p class="detail-activity">${esc(item.activity)}</p></details>` : ""}
  </article>`;
}

export function freshState(model: Model) {
  return model.view.state === "stale" ? ["stale", "late", "Stale", "This report is older than its allowed age. It is the last one that arrived, so check the source before you reply."]
    : ["fresh", "done", "Fresh", ""];
}
export function freshness(model: Model) {
  const state = freshState(model);
  return `<span class="fresh fresh-${state[0]}">${icon(state[1])}<strong>${state[2]}</strong></span>
    <span>Revision ${model.view.revision}, observed ${ago(model.report.observedAt, model.now)}</span>`;
}
const stateScreen = (title: string, body: string, action = "") => `<section class="state-screen"><h2>${title}</h2><p>${body}</p>${action}</section>`;

type Variant = { render(model: Model, root: HTMLElement): void; skeleton: string };

/** Reads on open, on tab return and every 15 seconds, and redraws only when the report changed. */
export function mount(variant: Variant) {
  const query = new URLSearchParams(location.search);
  const scenario = query.get("scenario") ?? "busy";
  const root = document.getElementById("view")!;
  const status = document.getElementById("status")!;
  const announce = document.getElementById("announce")!;
  let drawn = "";
  let first = true;
  let timer: number | undefined;
  const theme = query.get("theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-current]")) link.href = `/current?scenario=${encodeURIComponent(scenario)}#${link.dataset.current}`;
  for (const select of document.querySelectorAll<HTMLSelectElement>(".lab-bar select")) {
    const key = select.name;
    select.value = key === "design" ? location.pathname.split("/").pop()! : query.get(key) ?? (key === "theme" ? "auto" : "busy");
    select.addEventListener("change", () => {
      const next = new URLSearchParams(location.search);
      if (key !== "design") next.set(key, select.value);
      location.assign((key === "design" ? "/lab/" + select.value : location.pathname) + "?" + next);
    });
  }
  function show(html: string, signature: string, busy = false) {
    if (drawn === signature) return;
    drawn = signature;
    root.setAttribute("aria-busy", String(busy));
    root.innerHTML = html;
  }
  async function read() {
    window.clearTimeout(timer);
    try {
      const response = await fetch(`/lab/view?scenario=${encodeURIComponent(scenario)}&first=${first ? 1 : 0}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error("Unavailable");
      const view = await response.json() as PrivateView;
      first = false;
      if (!view.report) {
        document.getElementById("title")!.textContent = "Workstream";
        status.innerHTML = `<span class="fresh fresh-quiet">${icon("clock")}<strong>Empty</strong></span>`;
        show(stateScreen("No report yet", "Nothing has been published for this workstream. The page fills in after the next report."), "empty");
        return;
      }
      const model = buildModel(view as PrivateView & { report: FactoryReport });
      document.getElementById("title")!.textContent = model.report.source;
      status.innerHTML = freshness(model);
      const signature = [view.state, model.report.workstreamId, view.revision, model.report.observedAt].join("|");
      if (signature === drawn) return;
      if (!model.items.length) return show(stateScreen("Nothing reported yet", "The report names no work items or sessions."), signature);
      const focused = document.activeElement?.closest<HTMLElement>("[data-key]")?.dataset.key;
      const open = new Set([...root.querySelectorAll<HTMLDetailsElement>("details[open][data-keep]")].map((node) => node.dataset.keep));
      drawn = signature;
      root.setAttribute("aria-busy", "false");
      variant.render(model, root);
      // The notice is part of the drawn report, so it never moves the header.
      const [tone, glyph, , note] = freshState(model);
      if (note) root.insertAdjacentHTML("afterbegin", `<p class="notice fresh-${tone}">${icon(glyph)}<span>${note}</span></p>`);
      for (const node of root.querySelectorAll<HTMLDetailsElement>("details[data-keep]")) if (open.has(node.dataset.keep)) node.open = true;
      if (focused) root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    } catch {
      if (drawn && drawn !== "loading" && drawn !== "error") {
        status.querySelector(".fresh")?.replaceWith(Object.assign(document.createElement("span"), {
          className: "fresh fresh-stale", innerHTML: icon("late") + "<strong>Connection lost</strong>" }));
        return;
      }
      status.innerHTML = `<span class="fresh fresh-stale">${icon("late")}<strong>Unavailable</strong></span>`;
      show(stateScreen("The workstream could not be loaded", "No earlier report is kept in this tab. The page retries every 15 seconds.",
        '<button type="button" class="btn btn-primary" data-retry>Try again now</button>'), "error");
    } finally {
      if (document.visibilityState === "visible") timer = window.setTimeout(read, 15_000);
    }
  }
  document.addEventListener("click", async (event) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-retry]")) {
      status.innerHTML = `<span class="fresh fresh-quiet">${icon("clock")}<strong>Reading</strong></span>`;
      void read();
      return;
    }
    const button = event.target.closest<HTMLButtonElement>("button[data-copy]");
    if (!button) return;
    const original = button.textContent;
    try {
      await navigator.clipboard.writeText(button.dataset.copy ?? "");
      button.textContent = "Copied";
      announce.textContent = "Reply copied: " + button.dataset.copy;
    } catch {
      const range = document.createRange();
      range.selectNodeContents(button.previousElementSibling!);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      button.textContent = "Selected";
      announce.textContent = "Reply selected. Copy it with your keyboard.";
    }
    window.setTimeout(() => { button.textContent = original; }, 2000);
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void read(); });
  status.innerHTML = `<span class="fresh fresh-quiet">${icon("clock")}<strong>Reading</strong></span>`;
  show(`<div class="skeleton" aria-hidden="true">${variant.skeleton}</div><p class="sr">Reading the workstream.</p>`, "loading", true);
  void read();
}

/** The inspector: beside the canvas when there is room, otherwise a dialog that returns focus to its opener. */
export function inspector(root: HTMLElement, model: Model, wide: string, onSelect?: (id: string) => void) {
  const pane = root.querySelector<HTMLElement>("[data-pane]")!;
  const sheet = document.getElementById("sheet") as HTMLDialogElement;
  const body = sheet.querySelector<HTMLElement>("[data-sheet-body]")!;
  (sheet.querySelector("[data-close]") as HTMLElement).onclick = () => sheet.close();
  const isWide = () => window.matchMedia(wide).matches;
  const select = (id: string, userAction: boolean, html?: string) => {
    const item = model.byId.get(id);
    const content = html ?? (item ? itemDetail(item, model) : "");
    if (!content) return;
    for (const button of root.querySelectorAll<HTMLElement>("[data-select]")) if (button.hasAttribute("aria-pressed")) button.setAttribute("aria-pressed", String(button.dataset.select === id));
    onSelect?.(id);
    pane.innerHTML = content;
    if (!userAction || isWide()) return;
    body.innerHTML = content;
    if (!sheet.open) sheet.showModal();
  };
  const pick = (event: Event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-select]") : null;
    if (target && !target.dataset.select!.includes("~")) select(target.dataset.select!, true);
  };
  root.addEventListener("click", pick);
  sheet.onclick = pick;
  return { select, isWide };
}
