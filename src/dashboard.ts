import type { HubReport } from "./ledger";
import { bareLinks, markdownLinks, referenceAt, referenceUrl, repositoryLink } from "./forge";
import { archivedActivity, isSessionState, sessionStates, type ForgeReference, type Outcome, type Question, type Session, type SessionState, type Snapshot } from "./ledger";
import type { AttentionScope, DashboardView, DeliveryOffer, FactoryReport, HistoryReport, PrivateView } from "./view";
import { acceptanceChoices, acceptanceDraft, draftChoice, type DraftChoice } from "./decision-draft";
import { defaultFilters, facets, matchesFilters, readFilters, toggleValue, type Facet, type FilterRow } from "./filters";
import { historyTimeline, ownerHolds } from "./history";

const escapeCharacters: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const text = (value: string | number) => String(value).replace(/[&<>"']/g, (character) => escapeCharacters[character]);
const idLabel = (id: string) => /^\d+$/.test(id) ? "#" + id : id;

const referenceIcons = {
  issue: {
    open: { icon: "issue-open", color: "open", label: "Open issue" },
    closed: { icon: "issue-closed", color: "merged", label: "Closed issue" },
    unknown: { icon: "issue-open", color: "neutral", label: "Issue status not recorded" },
  },
  "pull-request": {
    open: { icon: "pr-open", color: "open", label: "Open pull request" },
    merged: { icon: "pr-merged", color: "merged", label: "Merged pull request" },
    closed: { icon: "pr-closed", color: "closed", label: "Closed pull request" },
    draft: { icon: "pr-draft", color: "neutral", label: "Draft pull request" },
    unknown: { icon: "pr-open", color: "neutral", label: "Pull request status not recorded" },
  },
};

function icon(symbol: string, outline = false) {
  return `<svg class="inline-icon${outline ? " outline" : ""}" aria-hidden="true"><use href="#icon-${symbol}"></use></svg>`;
}

function referenceIcon(reference: ForgeReference) {
  const state = reference.kind === "issue"
    ? referenceIcons.issue[reference.state]
    : referenceIcons["pull-request"][reference.state];
  return `<span class="reference-icon ${state.color}" role="img" aria-label="${state.label}" title="${state.label}">${icon(state.icon)}</span>`;
}

function renderReference(session: Session) {
  const reference = session.reference;
  if (!reference) return view?.format === "github-markdown" ? "" : `<span class="issue">${text(idLabel(session.id))}</span>`;
  return `<span class="issue issue-reference">${referenceIcon(reference)}#${text(reference.number)}</span>`;
}

function renderSessionMeta(session: Session) {
  const claude = session.harness === "Claude Code";
  const date = session.checkedAt ? new Date(session.checkedAt) : null;
  const checked = date ? "Last checked " + dateTime.format(date) : "Last check unknown";
  const visibleCheck = date ? `<span aria-hidden="true">${text(shortTime.format(date) + " · " + shortDate.format(date))}</span>` : "";
  return `
    <div class="session-meta">
      <span class="session-host"><span role="img" aria-label="${text(session.harness)}" title="${text(session.harness)}">${icon(claude ? "claude" : "terminal", !claude)}</span>${text(session.host)}</span>
      <span class="last-check" tabindex="0" role="img" aria-label="${text(checked)}" data-tooltip="${text(checked)}">${icon("clock", true)}${visibleCheck}</span>
    </div>`;
}

const filters = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-filter]"));
const sessionsList = element("sessions");
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const ledgerDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const shortTime = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
let currentFilter: "all" | SessionState = "all";
let view: DashboardView | undefined;

function element(id: string) {
  const found = document.getElementById(id);
  if (!found) throw new Error("Missing dashboard element " + id);
  return found;
}

function openQuestions(snapshot: Snapshot) {
  return snapshot.asks?.filter(({ status }) => status === undefined || status === "open") ?? [];
}

function blockerLabel({ id, label }: Session["blockers"][number]) {
  return idLabel(id) + " " + label;
}

function renderSessions() {
  const stream = view?.snapshot;
  if (!stream) return;
  const asks = stream.asks ?? [];
  const pending = new Set(openQuestions(stream).map(({ sessionId }) => sessionId));
  const expanded = new Map(Array.from(sessionsList.querySelectorAll<HTMLDetailsElement>("details[data-session]"))
    .map((row) => [row.dataset.session, row.open]));
  const focusedRow = document.activeElement?.closest<HTMLDetailsElement>("details[data-session]")?.dataset.session;
  const visible = stream.sessions.filter(({ id, state }) =>
    currentFilter === "attention" ? pending.has(id) : currentFilter === "all" || state === currentFilter,
  ).sort((a, b) => Number(pending.has(b.id)) - Number(pending.has(a.id)));
  const decisions = stream.outcomes?.filter(({ kind }) => kind === "decision") ?? [];
  const empty = element("sessions-empty");
  empty.hidden = visible.length > 0;
  empty.textContent = currentFilter === "attention"
    ? (stream.asks ? "No sessions need your reply." : "Pending questions are unavailable for this snapshot.")
    : stream.sessions.length ? "No sessions match this filter." : "No sessions have been recorded.";
  sessionsList.innerHTML = visible.map((session) => {
    const blockers = session.blockers.map((blocker) => "<span>" + text(blockerLabel(blocker)) + "</span>").join("");
    const open = expanded.get(session.id) ?? (
      session.id === openQuestions(stream)[0]?.sessionId || (visible.length === 1 && currentFilter !== "all")
    );
    const linked = decisions.filter(({ sessionId }) => sessionId === session.id);
    const sessionAsks = asks.filter(({ sessionId }) => sessionId === session.id);
    const question = sessionAsks.find(({ status }) => status === undefined || status === "open");
    const state = pending.has(session.id) ? "attention" : session.state;
    const stateLabel = state === "attention" && !question ? "Waiting" : sessionStates[state];
    const count = linked.length === 1 ? "1 decision" : linked.length + " decisions";
    return `
      <li>
        <details class="session" data-session="${text(session.id)}" ${open ? "open" : ""}>
          <summary>
            <span>
              <span class="session-name">${renderReference(session)}<strong>${text(session.name)}</strong></span>
              <span class="session-activity">${text(session.activity)}</span>
              ${question ? `<span class="session-decision-preview session-ask-preview">${text(question.title)}</span>` : ""}
              ${linked.length ? `<span class="session-decision-preview"><strong>${count}</strong> · ${text(linked[0].title)}</span>` : ""}
            </span>
            <span class="status ${state}">${stateLabel}</span>
          </summary>
          <div class="session-detail">
            ${renderAsks(sessionAsks)}
            <dl class="facts">
              <div class="fact"><dt>Waiting on</dt><dd>${blockers || (question ? "Your reply" : session.state === "unknown" ? "Unknown" : "Nothing")}</dd></div>
              <div class="fact"><dt>Next step</dt><dd>${text(session.next)}</dd></div>
              <div class="fact"><dt>From you</dt><dd>${text(session.owner)}</dd></div>
            </dl>
            ${renderSessionMeta(session)}
            ${renderDecisions(count, linked)}
          </div>
        </details>
      </li>`;
  }).join("");
  if (focusedRow) {
    Array.from(sessionsList.querySelectorAll<HTMLDetailsElement>("details[data-session]"))
      .find((row) => row.dataset.session === focusedRow)?.querySelector("summary")?.focus({ preventScroll: true });
  }
}

function renderAsks(asks: Question[], title = "Owner questions") {
  if (!asks.length) return "";
  const cards = asks.map((ask) => {
    const status = ask.status ?? "open";
    const stateLabel = status === "answered"
      ? ask.delivery === "confirmed" ? "Answer delivered" : "Answered · delivery unconfirmed"
      : status === "withdrawn" ? "Withdrawn" : "Superseded";
    if (status !== "open") {
      return `<article class="ask"><h4>${text(ask.title)}</h4><p>${stateLabel}</p><p>${text(ask.target)}</p></article>`;
    }
    const chat = view?.replyTo;
    const approval = view?.replyApprovals?.[ask.id];
    const destination = ask.channel === chat?.label ? chat : view?.chatLinks?.find(({ label }) => ask.channel === label);
    const guidanceId = "legacy-native-guidance-" + ask.id;
    const openChat = destination?.url && view?.state === "current" ? `<a class="ask-chat-link" href="${text(destination.url)}" target="_blank" rel="noreferrer"
      aria-label="Open chat: ${text(destination.label)}" aria-describedby="${text(guidanceId)}"><span>Open chat</span><bdi class="ask-chat-name">${text(destination.label)}</bdi></a>` : "";
    const source = ask.source?.startsWith("https://")
      ? `<a href="${text(ask.source)}" target="_blank" rel="noreferrer">Read the source</a>` : "";
    return `
    <article class="ask">
      <div class="ask-heading">
        <div>
          <h4>${text(ask.title)}</h4>
          <p>${text(ask.reason)} ${source}</p>
        </div>
        ${openChat}
      </div>
      ${!openChat && ask.channel ? `<p class="no-exact-reply">Reply in ${text(ask.channel)}</p>` : ""}
      ${!ask.channel && (chat || view?.chatLinks?.length)
        ? '<p class="no-exact-reply">Find the decision in native chat.</p>' : ""}
      ${openChat ? `<p class="native-guidance" id="${text(guidanceId)}">Check the active conversation in Claude before replying.</p>` : ""}
      ${approval?.blocked ? '<p class="no-exact-reply">' + text(approval.blocked) + '</p>' : ""}
      ${approval?.unsafeCodePoints?.length
        ? '<p class="no-exact-reply">Review the original text for ' + text(approval.unsafeCodePoints.join(", ")) + '.</p>' : ""}
      ${ask.recommendation ? `<p><strong>Ledger recommendation</strong> ${text(ask.recommendation)}</p>` : ""}
      ${ask.options.length ? `<ul class="ask-options">${ask.options.map((option, index) => `
        <li class="choice-row${option.recommended ? " recommended-option" : ""}">
          <div class="choice-summary">
            <div class="choice-heading">
              <strong>${text(option.label)}</strong>
              ${option.recommended ? '<span class="recommendation-label">Recommended</span>' : ""}
            </div>
            ${option.detail ? `<p>${text(option.detail)}</p>` : ""}
            ${option.authorization ? `<p class="option-authority">Allows ${text(option.authorization)}</p>` : ""}
          </div>
          <div class="choice-action">${option.reply ? `
            <div class="reply">
              ${option.replyChannel ? `<span class="choice-channel">Reply in ${text(option.replyChannel)}</span>`
                : !ask.channel ? '<span class="choice-channel">Answer channel not recorded</span>' : ""}
              ${approval?.unsafeOptions?.includes(index) ? '<span>See the original reply in the ledger.</span>' : `<code>${text(option.reply)}</code>`}
              ${approval?.tokens?.[index] ? `<button type="button" class="copy send-reply" data-ask="${text(ask.id)}" data-option="${index}"
                aria-label="Send reply for ${text(option.label)}" ${view?.state !== "current" ? "disabled" : ""}>Send reply</button>`
                : approval?.unsafeOptions?.includes(index) || destination || (chat && ask.channel) ? ""
                  : `<button type="button" class="copy" aria-label="Copy reply for ${text(option.label)}">Copy reply</button>`}
            </div>
            <div class="copy-note" role="status"></div>` : destination ? "" : '<span class="no-exact-reply">No exact reply recorded</span>'}
          </div>
        </li>`).join("")}</ul>` : "<p>See the ledger for reply wording.</p>"}
    </article>`;
  });
  return `<section class="asks">${title ? `<h3>${title}</h3>` : ""}${cards.join("")}</section>`;
}

async function copyReply(event: MouseEvent) {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest("button.copy:not(.send-reply)");
  const code = button?.closest(".reply")?.querySelector("code");
  const note = button?.closest("li")?.querySelector(".copy-note");
  if (!code || !note) return;
  try {
    await navigator.clipboard.writeText(code.textContent ?? "");
    note.textContent = "Reply copied.";
  } catch {
    const selection = window.getSelection();
    if (!selection) {
      note.textContent = "Select and copy the reply above.";
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(code);
    selection.removeAllRanges();
    selection.addRange(range);
    note.textContent = "Reply selected. Press Command-C to copy.";
  }
}

function setFilter(value: "all" | SessionState) {
  currentFilter = value;
  for (const button of filters) button.setAttribute("aria-pressed", String(button.dataset.filter === value));
  renderSessions();
}

function renderOutcomes(entries: Outcome[] | undefined, limit: number, historyLabel: string) {
  if (!entries?.length) {
    return '<p class="outcome-empty">' +
      (entries ? "None recorded." : "Unavailable for this snapshot.") + "</p>";
  }
  const items = entries.map(({ title, detail, source, recordedAt }) => `
    <li>
      <strong>${text(title)}</strong>
      <p>${text(detail)}</p>
      <div class="outcome-meta">
        <time datetime="${text(recordedAt)}">${text((view?.format === "github-markdown" ? ledgerDate : dateTime).format(new Date(recordedAt)))}</time>
        ${source?.startsWith("https://") ? `<a href="${text(source)}" aria-label="Source for ${text(title)}" target="_blank" rel="noreferrer">Source</a>` : ""}
      </div>
    </li>`);
  const latest = '<ul class="outcome-list">' + items.slice(0, limit).join("") + "</ul>";
  if (items.length <= limit) return latest;
  return latest + `
    <details class="more-outcomes">
      <summary>${historyLabel}</summary>
      <ul class="outcome-list">${items.slice(limit).join("")}</ul>
    </details>`;
}

function renderDecisions(title: string, entries: Outcome[]) {
  if (!entries.length) return "";
  return `<section class="decision-list">
    <h3>${title}</h3>
    ${renderOutcomes(entries, 3, "Earlier decisions")}
  </section>`;
}

function renderProgress(stream: Snapshot) {
  const active = stream.sessions.filter(({ state }) => state === "active");
  const ask = openQuestions(stream)[0];
  const attention = stream.sessions.find(({ id }) => id === ask?.sessionId);
  const blocked = stream.sessions.find(({ state }) => state === "blocked");
  const lead = attention ?? blocked ?? active[0];
  element("progress-copy").textContent =
    stream.progress ?? (view?.format === "github-markdown"
      ? lead ? lead.name + ". " + lead.activity : "The ledger lists no active sessions."
      : lead?.activity ?? "No active work is reported in this snapshot.");
  const built = stream.outcomes?.filter(({ kind }) => kind === "built");
  element("built-outcomes").innerHTML = renderOutcomes(built, 1, "Earlier deliveries");
  element("progress-active").textContent = active.length > 1
    ? active[0].name + " and " + (active.length - 1) + " more"
    : active[0]?.name ?? "No active sessions.";
  element("progress-blockers").textContent =
    blocked?.blockers.map(blockerLabel).join(" · ") || blocked?.activity || ask?.title || "No reported blockers.";
  element("progress-next").textContent = lead?.next ?? "No next step is recorded.";
}

function renderWorkstream(stream: Snapshot) {
  element("workstream-title").textContent = stream.workstream.title;
  element("workstream-description").textContent = stream.workstream.description;
  const github = view?.format === "github-markdown";
  element("preview-source").textContent = github
    ? "Live GitHub ledger" : (view?.demo ? "Sample data" : "Mac dashboard") + " · Revision " + stream.revision;
  element("delivery-label").textContent = github ? "Latest recorded delivery" : "Latest delivery";
  const published = element("snapshot-date");
  published.hidden = false;
  published.innerHTML = `${github ? "Ledger updated" : "Published"} <time datetime="${text(stream.publishedAt)}">${text(dateTime.format(new Date(stream.publishedAt)))}</time>`;

  const open = openQuestions(stream);
  const count = github ? open.length : new Set(open.map(({ sessionId }) => sessionId)).size;
  const metrics = [
    { css: "", symbol: "list-todo", label: "Sessions", count: stream.sessions.length },
    { css: "active", symbol: "circle-play", label: "In progress", count: stream.sessions.filter(({ state }) => state === "active").length },
    { css: "blocked", symbol: "circle-minus", label: "Blocked", count: stream.sessions.filter(({ state }) => state === "blocked").length },
    { css: "attention", symbol: "message-circle-question-mark", label: "Needs you", count: stream.asks ? count : "&mdash;" },
  ];
  element("overview").innerHTML = metrics.map(({ css, symbol, label, count }) =>
    `<div class="metric ${css}"><dt><span class="metric-icon">${icon(symbol, true)}</span>${label}</dt><dd>${count}</dd></div>`,
  ).join("");
  const workstreamQuestions = stream.asks?.filter(({ sessionId }) => sessionId === null) ?? [];
  element("workstream-questions").hidden = !workstreamQuestions.length;
  element("workstream-question-list").innerHTML = renderAsks(workstreamQuestions, "");
  const unlinked = stream.outcomes?.filter(({ kind, sessionId }) => kind === "decision" && !sessionId) ?? [];
  const history = element("unlinked-decisions");
  history.hidden = !unlinked.length;
  element("unlinked-outcomes").innerHTML = renderOutcomes(unlinked, 3, "Earlier records");
  renderProgress(stream);
  renderSessions();
}

async function refresh() {
  const status = element("read-status");
  try {
    const result = await fetch("/api/snapshot", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!result.ok) throw new Error("Unavailable");
    // This same-origin endpoint serializes a server-validated DashboardView.
    const next = await result.json() as DashboardView;
    const changed = view?.snapshot?.revision !== next.snapshot?.revision
      || view?.format !== next.format || view?.state !== next.state
      || JSON.stringify(view?.replyApprovals) !== JSON.stringify(next.replyApprovals);
    view = next;
    if (next.state !== "current") retirePendingReply();
    const link = document.querySelector<HTMLAnchorElement>("#ledger-link");
    if (link && next.ledgerUrl?.startsWith("https://github.com/")) {
      link.href = next.ledgerUrl;
      link.hidden = false;
    }
    const message = {
      current: "",
      stale: "Could not read the latest snapshot. Showing the last successful read.",
      legacy: "This ledger has no published workstream snapshot yet.",
      unavailable: "The workstream snapshot is unavailable.",
    }[next.state];
    const read = next.lastReadAt
      ? (next.ledgerUrl ? "GitHub checked " : "Last read ") + dateTime.format(new Date(next.lastReadAt)) + "." : "";
    const old = next.state === "current" && next.snapshot && Date.now() - Date.parse(next.snapshot.publishedAt) > 30 * 60_000;
    const age = next.format === "github-markdown" ? "No ledger edit in the last 30 minutes." : "No new snapshot in the last 30 minutes.";
    const statusText = [message, old ? age : "", read].filter(Boolean).join(" ");
    if (status.textContent !== statusText) status.textContent = statusText;
    element("workstream-view").hidden = !next.snapshot;
    if (changed && next.snapshot) renderWorkstream(next.snapshot);
  } catch {
    const snapshot = view?.snapshot;
    const warning = snapshot
      ? "Dashboard connection lost. Showing the last successful read."
      : "The workstream snapshot is unavailable.";
    if (status.textContent !== warning) status.textContent = warning;
    retirePendingReply();
    if (snapshot && view?.state === "current") {
      view = { ...view, state: "stale" };
      renderWorkstream(snapshot);
    }
  } finally {
    window.setTimeout(refresh, 15_000);
  }
}

const dialog = document.querySelector<HTMLDialogElement>("#reply-dialog");
const confirmButton = document.querySelector<HTMLButtonElement>("#confirm-reply");
const cancelButton = document.querySelector<HTMLButtonElement>("#cancel-reply");
const destination = document.querySelector<HTMLAnchorElement>("#reply-chat");
const resultText = element("reply-result");
let toSend: { askId: string; revision: number; option: number; approvalToken: string } | undefined;
let sending = false;

function retirePendingReply() {
  if (!toSend || sending) return;
  toSend = undefined;
  if (dialog?.open) dialog.close();
}

function prepareReply(event: MouseEvent) {
  if (!(event.target instanceof Element) || !dialog || !confirmButton || !cancelButton || !destination || sending) return;
  const button = event.target.closest<HTMLButtonElement>("button.send-reply");
  const stream = view?.snapshot;
  const chat = view?.replyTo;
  if (!button || !stream || !chat || view?.state !== "current") return;
  const ask = openQuestions(stream).find(({ id }) => id === button.dataset.ask);
  const option = Number(button.dataset.option);
  const choice = ask?.options[option];
  const approvalToken = ask && view.replyApprovals?.[ask.id]?.tokens?.[option];
  if (!ask || !choice?.reply || !approvalToken) return;
  toSend = { askId: ask.id, revision: stream.revision, option, approvalToken };
  element("reply-chat-label").textContent = chat.label;
  element("reply-chat-url").textContent = chat.url;
  destination.href = chat.url;
  element("reply-question").textContent = ask.title;
  element("reply-choice").textContent = choice.label;
  const authorization = element("reply-authorization");
  authorization.hidden = choice.authorization === undefined;
  element("reply-authorization-text").textContent = choice.authorization ?? "";
  element("reply-text").textContent = choice.reply;
  resultText.textContent = "";
  confirmButton.hidden = false;
  confirmButton.disabled = false;
  cancelButton.textContent = "Cancel";
  dialog.showModal();
  cancelButton.focus();
}

async function sendReply() {
  if (!toSend || sending || view?.state !== "current" || !confirmButton || !cancelButton) return;
  sending = true;
  confirmButton.disabled = true;
  cancelButton.disabled = true;
  resultText.textContent = "Checking the latest ledger and sending…";
  try {
    const response = await fetch("/api/replies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toSend),
      signal: AbortSignal.timeout(30_000),
    });
    resultText.textContent = response.status === 202
      ? "Reply queued in the orchestrator chat."
      : await response.text();
  } catch {
    resultText.textContent = "Delivery could not be confirmed. Check the chat before replying again.";
  } finally {
    sending = false;
    toSend = undefined;
    confirmButton.hidden = true;
    cancelButton.disabled = false;
    cancelButton.textContent = "Close";
    cancelButton.focus();
  }
}

cancelButton?.addEventListener("click", () => { if (!sending) dialog?.close(); });
confirmButton?.addEventListener("click", () => { void sendReply(); });
dialog?.addEventListener("cancel", (event) => { if (sending) event.preventDefault(); });

for (const list of [sessionsList, element("workstream-question-list")]) {
  list.addEventListener("click", (event) => { prepareReply(event); void copyReply(event); });
}
for (const button of filters) {
  button.addEventListener("click", () => {
    const filter = button.dataset.filter;
    if (!hubConfig && (filter === "all" || isSessionState(filter))) setFilter(filter);
  });
}
type BrowserState = PrivateView["state"] | "unavailable";
type BrowserConfig = { scope: string; repository?: string; ledger?: string; preview?: boolean;
  rehearsal?: { id: string; label: string; detail: string; reply: string }[] };
const forgeMention = new RegExp([
  String.raw`(?<![\w./-])(?<qualifiedRepository>[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)#(?<qualifiedNumber>[1-9]\d*)\b`,
  String.raw`(?<![\w/#-])(?:(?<kind>PR|pull request|issue)(?:\s+#?\s*|\s*#\s*)|#)(?<number>[1-9]\d*)\b`,
  String.raw`\b(?<directive>merge|accept|close)\s+(?:(?<directiveKind>PR|pull request|issue)(?:\s+#?\s*|\s*#\s*)|#?)(?<directiveNumber>[1-9]\d*)(?<directiveSeparator>\s+at\s+)(?<directiveQuote>\x60?)(?<directiveRevision>[0-9a-f]{7,40})\b\k<directiveQuote>`,
  String.raw`(?<!\x60)\x60(?<codeRevision>[0-9a-f]{7,40})\x60(?!\x60)`,
  String.raw`\b(?:(?<commit>commit|revision|sha)\s+)?(?<sha>[0-9a-f]{7,40})\b`,
].join("|"), "gi");

function* forgeMentions(value: string) {
  const matches = [
    ...[...markdownLinks(value)].map(({ index, end, label, href }) =>
      ({ index, full: value.slice(index, end), groups: { label, href } as Record<string, string> })),
    ...[...bareLinks(value)].map(({ index, end, href }) =>
      ({ index, full: value.slice(index, end), groups: { url: href } as Record<string, string> })),
    ...[...value.matchAll(forgeMention)].map((match) => ({ index: match.index, full: match[0], groups: match.groups! })),
  ].sort((left, right) => left.index - right.index);
  let end = 0;
  for (const match of matches) {
    if (match.index < end) continue;
    end = match.index + match.full.length;
    yield match;
  }
}

function privateDashboard(config: BrowserConfig) {
  const configuredRepository = config.repository && URL.parse(config.repository);
  const forgeOrigin = configuredRepository ? configuredRepository.origin : "https://github.com";
  const repositoryName = configuredRepository ? configuredRepository.pathname.slice(1).toLowerCase() : undefined;
  const deliveryTime = new Intl.DateTimeFormat(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short",
  });
  let retained: PrivateView | undefined;
  let rendered: FactoryReport | undefined;
  let state: BrowserState = "unavailable";
  let lastReadAt = "";
  let sequence = 0;
  let refreshTimer: number | undefined;
  let staleTimer: number | undefined;
  let freshness: { remainingMs: number; elapsedStart: number; wallStart: number } | undefined;
  let linksConfirmed = false;
  let references = new Map<number, ForgeReference>();
  let referenceRepository: string | undefined;
  const questions = element("workstream-questions");
  const sessions = element("sessions-title").closest("section")!;
  const titleBar = sessions.querySelector(".panel-title")!;
  const overview = element("cockpit-overview");
  const summary = element("progress-title").closest("section")!;
  const decisions = element("unlinked-decisions");
  const nav = element("cockpit-nav");
  const views = ["overview", "board", "list", "canvas", "decisions", "runs", "devices", "settings"] as const;
  type View = (typeof views)[number];
  const viewLabels: Record<View, string> = {
    overview: "Overview", board: "Board", list: "List", canvas: "Canvas",
    decisions: "Decisions", runs: "Runs", devices: "Devices", settings: "Settings",
  };
  const dedicatedViews = Object.fromEntries(
    (["board", "canvas", "runs", "devices", "settings"] as const).map((view) => [view, element("cockpit-" + view)]),
  );
  const sidebar = element("cockpit-sidebar");
  const breadcrumb = element("cockpit-breadcrumb");
  const sourceLink = element("cockpit-source-link") as HTMLAnchorElement;
  const sourceUrl = config.ledger && repositoryLink(config.repository, config.ledger);
  const detail = element("cockpit-detail") as HTMLDialogElement;
  const confirmDialog = element("factory-confirm") as HTMLDialogElement;
  const send = element("factory-confirm-send") as HTMLButtonElement;
  const cancel = element("factory-confirm-cancel") as HTMLButtonElement;
  let pendingOffer: DeliveryOffer | undefined;
  let pendingSample: NonNullable<BrowserConfig["rehearsal"]>[number] | undefined;
  let rehearsalReceipt = "";
  let submitting = false;
  element("cockpit-detail-close").addEventListener("click", () => detail.close());
  cancel.addEventListener("click", () => confirmDialog.close());
  confirmDialog.addEventListener("cancel", (event) => { if (submitting) event.preventDefault(); });
  confirmDialog.addEventListener("close", () => {
    pendingOffer = undefined;
    pendingSample = undefined;
    send.textContent = "Send reply";
  });
  send.addEventListener("click", () => {
    if (submitting) return;
    if (pendingOffer) void confirmReply(pendingOffer);
    if (pendingSample) void confirmRehearsal(pendingSample);
  });
  let currentView: View = "overview";
  let zoom = 100;
  const filterKey = "factory.filters:" + config.scope;
  const draftSelections = new Map<string, DraftChoice>();
  const filterBar = element("factory-filters");
  const facetControls = element("filter-facets");
  const chips = element("filter-chips");
  const search = element("filter-search") as HTMLInputElement;
  const hideFinished = element("filter-finished") as HTMLInputElement;
  const archive = element("filter-archive") as HTMLSelectElement;
  const reset = element("filter-reset");
  const names: Record<Facet, string> = { statuses: "Status", kinds: "Kind", workstreams: "Workstream", devices: "Device" };
  const kindLabels: Record<string, string> = { session: "Sessions", ticket: "Queued issues", question: "Decisions", delivery: "Deliveries", run: "Runs" };
  const statusLabels: Record<string, string> = { ...sessionStates, queued: "Queued", delivered: "Delivered", open: "Open decision" };
  const values: Record<Facet, string[]> = { statuses: [], kinds: [], workstreams: [], devices: [] };
  const [, , , workspace, initialWorkstream] = config.scope.split("/");
  let historyWorkstreams = [initialWorkstream];
  let sharedHistory: { key: string; receivedAt: number; reports: HistoryReport[] } | undefined;
  let pendingHistory = "";
  let attention: AttentionScope[] | undefined;
  let preferences = { ...defaultFilters };
  try { preferences = readFilters(localStorage.getItem(filterKey)); } catch { /* Storage is optional. */ }
  search.value = preferences.query;
  filters[0]?.parentElement?.setAttribute("hidden", "");
  document.body.classList.add("cockpit");
  sidebar.hidden = false;
  breadcrumb.hidden = false;
  if (config.preview) element("cockpit-source-mode").textContent = "Live preview · read only";
  if (sourceUrl) {
    sourceLink.href = sourceUrl.href;
    sourceLink.hidden = false;
  }
  titleBar.after(questions);
  questions.classList.remove("panel", "progress-summary");
  questions.classList.add("hub-questions");
  element("unlinked-title").textContent = "Decision history";
  element("sessions-title").textContent = "Workstream queue";
  filters[0]?.parentElement?.setAttribute("aria-label", "Filter workstream queue");

  function applyView(focus = false) {
    const [fragment, questionId] = window.location.hash.slice(1).split("/");
    currentView = views.find((view) => fragment === view) ?? "overview";
    for (const link of nav.querySelectorAll<HTMLAnchorElement>("[data-view]")) {
      if (link.dataset.view === currentView) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    breadcrumb.textContent = "Workstream / " + viewLabels[currentView];
    document.body.dataset.cockpitView = currentView;
    overview.hidden = summary.hidden = currentView !== "overview";
    sessions.hidden = !["overview", "list", "decisions"].includes(currentView);
    decisions.hidden = currentView !== "decisions" && currentView !== "overview";
    const onlyDecisions = currentView === "decisions";
    titleBar.toggleAttribute("hidden", onlyDecisions);
    filterBar.hidden = currentView === "settings";
    questions.hidden = !onlyDecisions && currentView !== "overview";
    sessionsList.hidden = onlyDecisions;
    if (onlyDecisions) element("sessions-empty").hidden = true;
    for (const [view, node] of Object.entries(dedicatedViews)) node.hidden = currentView !== view;
    if (focus) {
      breadcrumb.tabIndex = -1;
      breadcrumb.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
      if (currentView === "decisions" && questionId) {
        const card = [...questions.querySelectorAll<HTMLElement>("[data-hub-question]")]
          .find((card) => card.dataset.hubQuestion === questionId);
        const heading = card?.querySelector("h3");
        if (heading) {
          heading.tabIndex = -1;
          heading.focus();
        }
      }
    }
    updateAttention();
  }

  function link(label: string, href: string, reference?: Pick<ForgeReference, "kind" | "number">) {
    const known = reference && references.get(reference.number);
    const status = reference && (known?.kind === reference.kind ? known : { ...reference, state: "unknown" as const });
    return `<a class="forge-link" href="${text(href)}" target="_blank" rel="noreferrer">${status ? referenceIcon(status) : ""}${text(label)}</a>`;
  }

  function forgeText(value: string, context?: "revision" | "target") {
    const repository = referenceRepository;
    let markup = "";
    let start = 0;
    for (const { index, full, groups } of forgeMentions(value)) {
      const { label, href, url, kind, number, directive, directiveKind, directiveNumber,
        directiveSeparator, directiveQuote, directiveRevision, codeRevision, commit, sha,
        qualifiedRepository, qualifiedNumber } = groups;
      const id = Number(number ?? directiveNumber ?? qualifiedNumber);
      markup += text(value.slice(start, index));
      start = index + full.length;
      if (href || url) {
        const address = href || url;
        const target = repositoryLink(config.repository, address);
        const labelText = label?.replace(/^\x60([0-9a-f]{7,40})\x60$/i, "$1");
        if (target) {
          markup += link(labelText ?? address, target.href, referenceAt(config.repository, target.href));
        } else {
          const foreign = context === "target" && href && URL.parse(address);
          const sameForge = foreign && foreign.origin === forgeOrigin;
          const foreignRepository = sameForge && !foreign.username && !foreign.password &&
            /^\/([^/]+\/[^/]+)\/(?:pull|issues|commit)\/[^/]+\/?$/.exec(foreign.pathname)?.[1];
          markup += text(label && foreignRepository && !label.toLowerCase().includes(foreignRepository.toLowerCase())
            ? `${label} (${foreignRepository})` : label ?? full);
        }
      } else if (repository && Number.isSafeInteger(id) &&
          (!qualifiedRepository || qualifiedRepository.toLowerCase() === repositoryName)) {
        const known = references.get(id);
        const qualifiedKind = kind ?? directiveKind;
        const targetKind = known?.kind ?? (qualifiedKind ? (qualifiedKind.toLowerCase() === "issue" ? "issue" : "pull-request") :
          directive?.toLowerCase() === "merge" ? "pull-request" : undefined);
        const targetText = directiveRevision
          ? full.slice(0, -(directiveSeparator.length + directiveRevision.length + directiveQuote.length * 2)) : full;
        markup += targetKind ? link(targetText, referenceUrl(repository, targetKind, id), { kind: targetKind, number: id }) : text(targetText);
        if (directiveRevision) {
          markup += text(directiveSeparator) + link(directiveRevision, repository + "/commit/" + directiveRevision);
        }
      } else if (repository && codeRevision) {
        markup += link(codeRevision, repository + "/commit/" + codeRevision);
      } else if (repository && sha && (context === "revision" || commit || (/[0-9]/.test(sha) && /[a-f]/i.test(sha)))) {
        markup += link(full, repository + "/commit/" + sha);
      } else {
        markup += text(full);
      }
    }
    return markup + text(value.slice(start));
  }

  function sessionName(session: Session) {
    const name = forgeText(session.name);
    if (!session.reference || !referenceRepository) return name;
    const { kind, number } = session.reference;
    const href = referenceUrl(referenceRepository, kind, number);
    return new RegExp(`#${number}\\b`).test(session.name) || name.includes(`href="${href}"`) || name.includes(`href="${href}#`)
      ? name : link("#" + number, href, { kind, number }) + " " + name;
  }

  function isArchived(session: Session) {
    return session.archived ?? archivedActivity(session.activity);
  }

  function evidence(url?: string) {
    const target = url && repositoryLink(config.repository, url);
    return target ? link("Source", target.href, referenceAt(config.repository, target.href)) : "";
  }

  function history(items: HubReport["decisions"], primary = false) {
    if (!items.length) return '<p class="outcome-empty">None recorded.</p>';
    const html = items.map(({ title, recordedAt, recordedPrecision, detail, source }) => {
      const byDay = recordedPrecision === "day";
      const datetime = byDay ? recordedAt.slice(0, 10) : recordedAt;
      const label = (byDay ? ledgerDate : deliveryTime).format(new Date(recordedAt));
      return `<li>
        <strong>${forgeText(title)}</strong>${detail ? `<p>${forgeText(detail)}</p>` : ""}
        <div class="outcome-meta"><time datetime="${text(datetime)}">${text(label)}</time>${evidence(source)}</div>
      </li>`;
    });
    const list = (items: string[]) => `<ul class="outcome-list">${items.join("")}</ul>`;
    return primary && html.length > 1
      ? list(html.slice(0, 1)) + '<details class="more-outcomes"><summary>Earlier deliveries</summary>' + list(html.slice(1)) + "</details>"
      : list(html);
  }

  function metrics(report: HubReport) {
    const sessions = report.sessions;
    const rows = [
      { css: "", symbol: "list-todo", label: "Sessions", count: sessions.length, href: "#list" },
      { css: "active", symbol: "circle-play", label: "In progress", count: sessions.filter(({ state }) => state === "active").length, href: "#board" },
      { css: "blocked", symbol: "circle-minus", label: "Blocked", count: sessions.filter(({ state }) => state === "blocked").length, href: "#board" },
      { css: "attention", symbol: "message-circle-question-mark", label: "Needs you", count: state === "fresh" ? retained?.report?.questions.length ?? 0 : 0, href: "#decisions" },
    ];
    element("overview").innerHTML = rows.map(({ css, symbol, label, count, href }) =>
      `<div class="metric ${css}"><dt><a href="${href}"${css === "attention" ? " data-open-inbox" : ""}><span class="metric-icon">${icon(symbol, true)}</span>${label}</a></dt><dd${css === "attention" ? ' id="overview-decision-count"' : ""}>${count}</dd></div>`,
    ).join("");
  }

  function attentionCounts() {
    return {
      decisions: attention?.reduce((total, scope) => total + scope.questions.length, 0) ??
        (state === "fresh" ? retained?.report?.questions.length ?? 0 : 0),
      holds: attention?.reduce((total, scope) => total + scope.holds.length, 0) ?? ownerHolds(retained?.report?.queue ?? []).length,
    };
  }

  function updateAttention() {
    const counts = attentionCounts();
    const badge = element("decision-count");
    badge.textContent = String(counts.decisions);
    badge.hidden = !counts.decisions;
    const metric = document.getElementById("overview-decision-count");
    if (metric) metric.textContent = String(counts.decisions);
    const holds = document.getElementById("overview-hold-count");
    if (holds) {
      holds.textContent = `${counts.holds} ${counts.holds === 1 ? "queue hold" : "queue holds"}`;
      holds.hidden = !counts.holds;
    }
    const node = element("other-workstream-attention");
    const siblings = (attention ?? []).filter(({ workstream, questions, holds }) => workstream !== initialWorkstream &&
      (questions.length || holds.length));
    const markup = siblings.map((scope) => {
      const query = new URLSearchParams({ workspace, workstream: scope.workstream });
      const destination = "/?" + query + "#decisions";
      return `<section class="owner-holds" aria-label="${text(scope.source)}">
        <h3>${text(scope.source)}</h3><ul>${scope.questions.map(({ id, title }) =>
          `<li><a href="${text(destination + "/" + encodeURIComponent(id))}">${text(cardLabel(title))}</a></li>`).join("")}
        ${scope.holds.map(({ number, title }) =>
          `<li><a href="${text(destination)}">${text(cardLabel(title))} · Queue hold #${number}</a></li>`).join("")}</ul>
      </section>`;
    }).join("");
    if (node.innerHTML !== markup) node.innerHTML = markup;
    node.hidden = !siblings.length;
    if (!retained?.report) element("workstream-view").hidden = currentView !== "decisions" || !siblings.length;
  }

  async function loadAttention(current: number) {
    try {
      const response = await fetch(config.scope + "/attention", { cache: "no-store", signal: AbortSignal.timeout(6000) });
      const payload = response.ok ? await response.json() as { scopes: AttentionScope[] } : undefined;
      if (current !== sequence) return;
      attention = payload?.scopes;
    } catch {
      if (current !== sequence) return;
      attention = undefined;
    }
    updateAttention();
  }

  function focusQueueHeading() {
    const heading = element("sessions-title");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }

  function nextStepRows(rows: NonNullable<HubReport["queue"]>, holds: ReadonlySet<number>) {
    return `<ul class="next-step-list">${rows.map((entry) => `<li>
      <button type="button" class="work-item-open" data-next-issue="${entry.number}">
        <strong>${text(cardLabel(entry.title))}</strong><span>${text(cardLabel(entry.next ?? ""))}</span>
      </button>${holds.has(entry.number) ? '<span class="next-step-hold">Owner decision</span>' : ""}
    </li>`).join("")}</ul>`;
  }

  function renderQuestions(report: HubReport, unfiltered: HubReport) {
    const list = element("workstream-question-list");
    const names = new Map(unfiltered.sessions.map(({ id, name }) => [id, name]));
    list.innerHTML = report.questions.length ? report.questions.map((question) => {
      const draft = acceptanceDraft(question, config.repository);
      let saved: DraftChoice | undefined;
      if (draft) {
        try { saved = draftChoice(localStorage.getItem(filterKey + ":decision:" + draft.key))?.id; } catch { /* Storage is optional. */ }
      }
      const selection = draft && (draftSelections.get(draft.key) ?? saved);
      const perChoice = question.options.some(({ replyChannel }) => replyChannel !== undefined && replyChannel !== question.channel);
      const foreignTarget = [...forgeMentions(question.target ?? "")].some(({ groups }) => {
        const address = groups?.href ?? groups?.url;
        const qualified = groups?.qualifiedRepository;
        return (address !== undefined && !repositoryLink(config.repository, address)) ||
          (qualified !== undefined && qualified.toLowerCase() !== repositoryName);
      });
      return `<article class="ask hub-question" data-hub-question="${text(question.id)}">
      <div class="ask-heading">
        <div>
          <p class="question-session">${forgeText((question.sessionId && names.get(question.sessionId)) || "No session assigned")}</p>
          <h3>${forgeText(question.title)}</h3>
          <p>${question.reason === question.title ? "" : forgeText(question.reason)} ${evidence(question.source)}</p>
        </div>
        <div class="hub-chat-action">
          <a class="ask-chat-link" data-native-chat hidden>Open chat</a>
          <p class="native-guidance" id="native-guidance-${text(question.id)}" data-native-guidance hidden>Check the active conversation in the Claude terminal before replying.</p>
        </div>
      </div>
      ${draft ? "" : `<dl class="question-facts">
        <div><dt>Target</dt><dd>${forgeText(question.target ?? "Not recorded", "target")}</dd></div>
        <div><dt>Revision</dt><dd>${foreignTarget
          ? text(question.targetRevision ?? "Not recorded") : forgeText(question.targetRevision ?? "Not recorded", "revision")}</dd></div>
        <div><dt>Answer channel</dt><dd>${text(perChoice ? "Per choice" : question.channel ?? "Not recorded")}</dd></div>
      </dl>`}
      ${question.recommendation
        ? `<p><strong>Recommendation</strong> ${forgeText(question.recommendation)}</p>` : ""}
      ${question.options.length ? `<ul class="ask-options">${question.options.map((option) => `
        <li class="choice-row${option.recommended ? " recommended-option" : ""}" data-delivery-choice="${text(option.id)}">
          <div class="choice-summary"><div class="choice-heading"><strong>${forgeText(option.label)}</strong>
            ${option.recommended ? '<span class="recommendation-label">Recommended</span>' : ""}</div>
            ${option.detail ? `<p>${forgeText(option.detail)}</p>` : ""}
            ${option.authorization ? `<p class="option-authority">Allows ${forgeText(option.authorization)}</p>` : ""}</div>
          ${option.reply ? `<div class="choice-action reply">
            ${perChoice ? `<span class="choice-channel">${option.replyChannel || question.channel
              ? "Reply in " + text(option.replyChannel ?? question.channel ?? "") : "Answer channel not recorded"}</span>` : ""}
            <code>${text(option.reply)}</code></div>` : ""}
          <div class="choice-handoff" data-choice-handoff="${text(option.id)}" hidden>
            <a class="ask-chat-link" data-choice-link></a><span data-choice-destination></span>
            <span class="native-guidance" id="choice-guidance-${text(question.id)}-${text(option.id)}" data-choice-guidance hidden>Check the active conversation in the Claude terminal before replying.</span>
          </div>
          <div class="choice-delivery" data-delivery-options></div>
        </li>`).join("")}</ul>` : draft ? `<fieldset class="acceptance-draft" data-acceptance-draft>
        <legend>Acceptance choices for <code>${text(draft.revision)}</code></legend>
        <p>Prepare a decision draft in this browser. The issue shows the proposal and its review.</p>
        ${acceptanceChoices.map(({ id, label, detail }) => `<label class="draft-choice">
          <input type="radio" name="draft-${text(question.id)}" value="${id}"${selection === id ? " checked" : ""}>
          <span><strong>${label}</strong><small>${detail}</small></span>
        </label>`).join("")}
        <div class="draft-actions"><button type="button" class="cockpit-button" data-save-acceptance${selection ? "" : " disabled"}>Save decision draft</button>
          ${link("Open issue", draft.address, referenceAt(config.repository, draft.address))}
        </div><p data-draft-result role="status">${saved ? `Draft saved: ${text(draftChoice(saved)!.label)}` : ""}</p>
      </fieldset>` : '<p class="native-guidance">The source has yet to publish reply choices.</p>'}
      <p data-delivery-status class="native-guidance" role="status" hidden></p>
      <p class="native-guidance" data-native-fallback>Find the original question in native chat.</p>
    </article>`;
    }).join("") : '<p class="empty">No unanswered questions match this view.</p>';
    const holds = ownerHolds(unfiltered.queue ?? []);
    if (holds.length) list.insertAdjacentHTML("beforeend", `<section class="owner-holds" aria-labelledby="hold-title">
      <h3 id="hold-title">Queue holds <span>${holds.length}</span></h3>
      ${nextStepRows(holds, new Set(holds.map(({ number }) => number)))}</section>`);
    if (config.rehearsal?.length) list.insertAdjacentHTML("beforeend", `<section class="panel overview-card reply-rehearsal" aria-labelledby="rehearsal-title">
      <h3 id="rehearsal-title">Try a reply</h3><p>This sample goes to Factory's test receiver.</p>
      <ul class="ask-options">${config.rehearsal.map((sample) => `<li class="choice-row"><div class="choice-summary">
        <strong>${text(sample.label)}</strong><p>${text(sample.detail)}</p></div>
        <button type="button" class="cockpit-button" data-rehearsal-choice="${text(sample.id)}">Choose ${text(sample.label.toLowerCase())}</button>
      </li>`).join("")}</ul><p data-rehearsal-result role="status">${text(rehearsalReceipt)}</p></section>`);
    updateLinks();
  }

  const deliveryStatuses = { queued: "Waiting for the enrolled chat", claimed: "The waiting tool claimed the reply. Acknowledgement pending.",
    unconfirmed: "Delivery unconfirmed. Check the original chat before replying again.",
    expired: "This reply expired before delivery." };

  function deliveryCaption(status: NonNullable<PrivateView["delivery"]>["statuses"][number]) {
    return status.state === "accepted" ? `${status.provider === "claude" ? "Claude" : "Codex"} adapter acknowledged the reply` :
      deliveryStatuses[status.state];
  }

  function updateDelivery() {
    for (const card of questions.querySelectorAll<HTMLElement>("[data-hub-question]")) {
      const questionId = card.dataset.hubQuestion;
      const statusNode = card.querySelector<HTMLElement>("[data-delivery-status]")!;
      const status = retained?.delivery?.statuses.find((item) => item.questionId === questionId);
      const content = status ? deliveryCaption(status) : "";
      if (statusNode.textContent !== content) statusNode.textContent = content;
      statusNode.hidden = !status;
      for (const row of card.querySelectorAll<HTMLElement>("[data-delivery-choice]")) {
        const container = row.querySelector<HTMLElement>("[data-delivery-options]")!;
        const offers = state === "fresh" && linksConfirmed && !status ? (retained?.delivery?.offers ?? []).filter((offer) =>
          offer.questionId === questionId && offer.choiceId === row.dataset.deliveryChoice) : [];
        const markup = offers.map((offer) => `<button type="button" class="cockpit-button" data-delivery-binding="${text(offer.bindingId)}">Reply to ${text(offer.label)} · ${text(offer.device)}</button>`).join("");
        if (container.innerHTML !== markup) container.innerHTML = markup;
      }
    }
    const currentQuestions = new Set(retained?.report?.questions.map(({ id }) => id));
    const closed = retained?.delivery?.statuses.filter(({ questionId }) => !currentQuestions.has(questionId)) ?? [];
    const receipts = element("closed-decision-receipts");
    const markup = closed.length ? `<section class="panel overview-card" aria-labelledby="closed-receipts-title">
      <h3 id="closed-receipts-title">Reply receipts</h3><ul class="receipt-list">${closed.map((status) =>
        `<li><strong>${text(deliveryCaption(status))}</strong><span>Question ${text(status.questionId)} · Receipt ${text(status.id.slice(0, 8))}</span></li>`).join("")}</ul>
      </section>` : "";
    if (receipts.innerHTML !== markup) receipts.innerHTML = markup;
    receipts.hidden = !closed.length;
  }

  questions.addEventListener("click", (event) => {
    const saveDraft = event.target instanceof Element && event.target.closest("[data-save-acceptance]");
    if (saveDraft) {
      const fields = saveDraft.closest("[data-acceptance-draft]");
      const id = fields?.closest<HTMLElement>("[data-hub-question]")?.dataset.hubQuestion;
      const question = retained?.report?.questions.find((entry) => entry.id === id);
      const draft = question && acceptanceDraft(question, config.repository);
      const choice = draftChoice(fields?.querySelector<HTMLInputElement>("input:checked")?.value ?? null);
      const result = fields?.querySelector("[data-draft-result]");
      if (!draft || !choice || !result) return;
      try {
        localStorage.setItem(filterKey + ":decision:" + draft.key, choice.id);
        result.textContent = "Draft saved: " + choice.label;
      } catch {
        result.textContent = "This browser could not save the draft.";
      }
      return;
    }
    const rehearsal = event.target instanceof Element && event.target.closest<HTMLElement>("[data-rehearsal-choice]");
    if (rehearsal && !confirmDialog.open) {
      pendingSample = config.rehearsal?.find(({ id }) => id === rehearsal.dataset.rehearsalChoice);
      if (pendingSample) {
        openConfirmation("Factory test receiver", pendingSample.reply, "Confirm test reply");
        return;
      }
    }
    const target = event.target instanceof Element && event.target.closest<HTMLElement>("[data-delivery-binding]");
    if (!target || confirmDialog.open || state !== "fresh" || !linksConfirmed) return;
    const offer = retained?.delivery?.offers.find(({ bindingId, choiceId, questionId }) => bindingId === target.dataset.deliveryBinding &&
      choiceId === target.closest<HTMLElement>("[data-delivery-choice]")?.dataset.deliveryChoice &&
      questionId === target.closest<HTMLElement>("[data-hub-question]")?.dataset.hubQuestion);
    if (!offer) return;
    pendingOffer = offer;
    const provider = offer.provider === "claude" ? "Claude" : "Codex";
    openConfirmation(`${provider} · ${offer.label} · ${offer.device}`, offer.reply, "Send reply", offer.session);
  });

  questions.addEventListener("change", (event) => {
    if (!(event.target instanceof HTMLInputElement)) return;
    const fields = event.target.closest("[data-acceptance-draft]");
    const question = retained?.report?.questions.find(({ id }) =>
      id === fields?.closest<HTMLElement>("[data-hub-question]")?.dataset.hubQuestion);
    const draft = question && acceptanceDraft(question, config.repository);
    const choice = draftChoice(event.target.value);
    if (!fields || !draft || !choice) return;
    draftSelections.set(draft.key, choice.id);
    fields.querySelector<HTMLButtonElement>("[data-save-acceptance]")!.disabled = false;
    fields.querySelector("[data-draft-result]")!.textContent = "";
  });

  function openConfirmation(destination: string, reply: string, action: string, session?: string) {
    element("factory-confirm-destination").textContent = destination;
    const identifier = element("factory-confirm-session");
    identifier.textContent = session ? "Session " + session : "";
    identifier.hidden = !session;
    element("factory-confirm-text").textContent = reply;
    element("factory-confirm-status").textContent = "";
    send.textContent = action;
    confirmDialog.showModal();
    cancel.focus();
  }

  async function confirmRehearsal(sample: NonNullable<BrowserConfig["rehearsal"]>[number]) {
    submitting = send.disabled = cancel.disabled = true;
    try {
      const response = await fetch("/api/v1/rehearsal", { method: "POST", signal: AbortSignal.timeout(6000),
        headers: { "X-Factory-Rehearsal-Choice": sample.id } });
      if (!response.ok) throw new Error("Rehearsal refused");
      const receipt: { status?: string; attemptId?: string } = await response.json();
      if (receipt.status !== "accepted" || !receipt.attemptId) throw new Error("Receipt missing");
      rehearsalReceipt = `Test receiver accepted ${sample.reply}. Receipt ${receipt.attemptId.slice(0, 8)}.`;
      const result = questions.querySelector("[data-rehearsal-result]");
      if (result) result.textContent = rehearsalReceipt;
      confirmDialog.close();
    } catch {
      element("factory-confirm-status").textContent = "The test receiver could not confirm the sample. Try again.";
    } finally {
      submitting = send.disabled = cancel.disabled = false;
    }
  }

  async function confirmReply(offer: DeliveryOffer) {
    submitting = send.disabled = cancel.disabled = true;
    try {
      const response = await fetch(config.scope + "/confirm", { method: "POST", signal: AbortSignal.timeout(6000),
        headers: { "Content-Type": "application/json", "X-Factory-Confirmation": offer.proof },
        body: JSON.stringify({ bindingId: offer.bindingId, questionId: offer.questionId, choiceId: offer.choiceId, revision: offer.revision }) });
      if (!response.ok) {
        element("factory-confirm-status").textContent = "The confirmation was refused. Check the current decision before trying again.";
        void check();
        return;
      }
      confirmDialog.close();
      void check();
    } catch {
      element("factory-confirm-status").textContent = "Factory could not confirm the request. Check the decision status before retrying.";
      void check();
    } finally {
      submitting = send.disabled = cancel.disabled = false;
    }
  }

  function updateLinks() {
    const active = state === "fresh" && linksConfirmed;
    const pairings = new Map(retained?.pairings.map((pairing) => [`${pairing.questionId}/${pairing.choiceId ?? ""}`, pairing]));
    function destination(pairing: PrivateView["pairings"][number] | undefined) {
      if (!active || !retained?.grantId || !pairing) return;
      const { storeId, grantId, revision } = retained;
      const { questionId, pairingId } = pairing;
      const selectors = new URLSearchParams({ storeId, grantId, revision: String(revision), questionId, pairingId });
      return config.scope + "/open?" + selectors;
    }
    for (const card of questions.querySelectorAll<HTMLElement>("[data-hub-question]")) {
      const link = card.querySelector<HTMLAnchorElement>("[data-native-chat]")!;
      const guidance = card.querySelector<HTMLElement>("[data-native-guidance]")!;
      const fallback = card.querySelector<HTMLElement>("[data-native-fallback]")!;
      const questionId = card.dataset.hubQuestion!;
      const pairing = pairings.get(`${questionId}/`);
      const isClaude = pairing?.provider === "claude";
      if (document.activeElement === link && (!pairing || state !== "fresh")) focusQueueHeading();
      link.hidden = !pairing;
      link.textContent = isClaude ? "Open Claude connection" : "Open chat";
      const href = destination(pairing);
      if (href && pairing) {
        link.href = href;
        if (pairing.label) link.textContent += " · " + pairing.label;
        link.removeAttribute("aria-disabled");
        link.removeAttribute("tabindex");
        fallback.hidden = true;
        guidance.hidden = !isClaude;
        if (isClaude) link.setAttribute("aria-describedby", guidance.id);
        else link.removeAttribute("aria-describedby");
      } else {
        link.removeAttribute("aria-describedby");
        link.removeAttribute("href");
        link.setAttribute("aria-disabled", "true");
        link.tabIndex = -1;
        fallback.hidden = Boolean(card.querySelector("[data-acceptance-draft]"));
        guidance.hidden = true;
      }
      let anyChoice = false;
      for (const handoff of card.querySelectorAll<HTMLElement>("[data-choice-handoff]")) {
        const choice = pairings.get(`${questionId}/${handoff.dataset.choiceHandoff}`);
        const url = destination(choice);
        const target = handoff.querySelector<HTMLAnchorElement>("[data-choice-link]")!;
        const choiceGuidance = handoff.querySelector<HTMLElement>("[data-choice-guidance]")!;
        const label = handoff.querySelector<HTMLElement>("[data-choice-destination]")!;
        handoff.hidden = !url;
        if (!url || !choice) {
          if (document.activeElement === target) focusQueueHeading();
          target.removeAttribute("href");
          continue;
        }
        anyChoice = true;
        target.href = url;
        target.textContent = choice.provider === "claude" ? "Open Claude connection" : "Open chat";
        label.textContent = choice.label ?? (choice.provider === "claude" ? "Claude Code" : "Codex");
        choiceGuidance.hidden = choice.provider !== "claude";
        target.setAttribute("aria-describedby", choiceGuidance.hidden ? "" : choiceGuidance.id);
      }
      if (anyChoice) fallback.hidden = true;
    }
  }

  function renderQueue(report: HubReport) {
    const previous = new Map((rendered?.sessions ?? []).map(({ id, name }) => [id, name]));
    const stable = new Set(report.sessions.filter(({ id, name }) => previous.get(id) === name).map(({ id }) => id));
    const expanded = new Set([...sessionsList.querySelectorAll<HTMLDetailsElement>("details[open]")]
      .map((row) => row.dataset.session ?? "").filter((id) => stable.has(id)));
    const oldFocus = document.activeElement;
    const focused = oldFocus?.closest<HTMLDetailsElement>("details[data-session]")?.dataset.session;
    const focusedUrl = oldFocus instanceof HTMLAnchorElement ? oldFocus.getAttribute("href") : null;
    const queued = report.queue?.filter(({ sessionId }) => sessionId === null) ?? [];
    const visible = report.sessions;
    const empty = element("sessions-empty");
    empty.hidden = Boolean(visible.length || queued.length);
    empty.textContent = "No work matches these filters.";
    const ticketRows = queued.map(({ number, title, next }) => {
      const label = new RegExp(`#${number}\\b`).test(title) ? title : `#${number} ${title}`;
      const name = referenceRepository ? link(label, referenceUrl(referenceRepository, "issue", number), { kind: "issue", number }) : text(label);
      return `<li class="queued-ticket"><span><strong>${name}</strong>
        <span class="session-activity">No worker assigned${next ? " · " + forgeText(next) : ""}</span></span>
        <span class="status unknown">Queued</span></li>`;
    });
    sessionsList.innerHTML = visible.map((session) => `<li><details class="session" data-session="${text(session.id)}" ${expanded.has(session.id) ? "open" : ""}>
      <summary><span><span class="session-name"><strong>${sessionName(session)}</strong></span>
      <span class="session-activity">${forgeText(session.activity)}</span></span>
      <span class="status ${isArchived(session) ? "done" : session.state}">${isArchived(session) ? "Archived" :
        session.state === "attention" ? "Waiting" : sessionStates[session.state]}</span></summary>
      <div class="session-detail">${sessionDetails(session)}</div>
    </details></li>`).join("") + ticketRows.join("");
    if (focused && stable.has(focused)) {
      const row = [...sessionsList.querySelectorAll<HTMLDetailsElement>("details")].find((item) => item.dataset.session === focused);
      const oldLink = focusedUrl && [...(row?.querySelectorAll<HTMLAnchorElement>("a") ?? [])].find((item) => item.getAttribute("href") === focusedUrl);
      (oldLink || row?.querySelector("summary"))?.focus({ preventScroll: true });
    }
  }

  function sessionDetails(session: Session) {
    return `<dl class="facts">
      <div class="fact"><dt>Waiting on</dt><dd>${session.blockers.map((item) => `<span>${forgeText(blockerLabel(item))}</span>`).join("") || "None reported"}</dd></div>
      <div class="fact"><dt>Next step</dt><dd>${forgeText(session.next)}</dd></div>
      <div class="fact"><dt>From you</dt><dd>${forgeText(session.owner)}</dd></div></dl>${renderSessionMeta(session)}`;
  }

  const lanes = [
    { key: "queued", label: "Queued", tone: "unknown" },
    { key: "active", label: "In progress", tone: "active" },
    { key: "waiting", label: "Waiting", tone: "blocked" },
    { key: "decisions", label: "Needs you", tone: "attention" },
    { key: "done", label: "Finished", tone: "done" },
    { key: "unknown", label: "Unknown", tone: "unknown" },
  ] as const;
  type Lane = (typeof lanes)[number]["key"];
  const unreported = (value: string) => /^(?:unknown|(?:host |harness )?not recorded)$/i.test(value);
  type WorkItem = {
    kind: "session" | "ticket" | "question";
    id: string;
    title: string;
    note: string;
    meta: string;
    lane: Lane;
    reference?: Pick<ForgeReference, "kind" | "number">;
  };
  let items: WorkItem[] = [];

  function workItems(report: HubReport): WorkItem[] {
    return [
      ...report.sessions.map((session): WorkItem => ({
        kind: "session", id: session.id, title: session.name, note: session.activity,
        meta: [session.harness, session.host].filter((value) => !unreported(value)).join(" · ") || "Reported session",
        lane: session.state === "attention" || session.state === "blocked" || session.state === "failed" ? "waiting" : session.state,
        reference: session.reference,
      })),
      ...(report.queue ?? []).filter(({ sessionId }) => sessionId === null).map((ticket): WorkItem => ({
        kind: "ticket", id: String(ticket.number), title: ticket.title, note: ticket.next ?? "No next step recorded",
        meta: "No worker assigned", lane: "queued", reference: { kind: "issue", number: ticket.number },
      })),
      ...report.questions.map((question): WorkItem => ({
        kind: "question", id: question.id, title: question.title, note: question.reason,
        meta: question.channel ?? "Owner decision", lane: "decisions",
      })),
    ];
  }

  function viewHeader(id: string, title: string, copy: string) {
    return `<header class="cockpit-view-header"><div><h2 id="${id}-title">${title}</h2><p>${copy}</p></div></header>`;
  }

  function cardLabel(value: string) {
    let result = "";
    let start = 0;
    for (const { index, end, label } of markdownLinks(value)) {
      result += value.slice(start, index) + label;
      start = end;
    }
    return result + value.slice(start);
  }

  function itemButton(item: WorkItem) {
    return `<button type="button" class="work-item-open" data-work-kind="${item.kind}" data-work-id="${text(item.id)}">
      <strong>${text(cardLabel(item.title))}</strong><span>${text(cardLabel(item.note))}</span></button>`;
  }

  function itemReference(item: WorkItem) {
    const ref = item.reference;
    if (ref && referenceRepository) return link("#" + ref.number, referenceUrl(referenceRepository, ref.kind, ref.number), ref);
    for (const { href } of markdownLinks(item.title)) {
      const target = repositoryLink(config.repository, href);
      if (target) return link("Source", target.href, referenceAt(config.repository, target.href));
    }
    return "";
  }

  function renderOverview(report: HubReport) {
    const active = items.filter(({ lane }) => lane === "active");
    const list = (rows: WorkItem[], empty: string) => rows.length ? `<ul class="overview-items">${rows.map((item) =>
      `<li>${itemButton(item)}${itemReference(item)}</li>`).join("")}</ul>` : `<p class="cockpit-empty">${empty}</p>`;
    const holds = ownerHolds(retained?.report?.queue ?? []);
    const holdNumbers = new Set(holds.map(({ number }) => number));
    const upcoming = (report.queue ?? []).filter(({ next }) => next).toSorted((left, right) =>
      Number(holdNumbers.has(right.number)) - Number(holdNumbers.has(left.number)));
    overview.innerHTML = `<div class="overview-columns">
      <section class="panel overview-card inbox"><div class="overview-heading"><h2>${icon("message-circle-question-mark", true)} Needs you</h2><a href="#decisions" data-open-inbox>Open inbox ${icon("arrow", true)}</a></div>
      ${list(items.filter(({ lane }) => lane === "decisions").slice(0, 3), "No unanswered questions match this view.")}
      <a class="hold-count" id="overview-hold-count" href="#decisions" data-open-inbox hidden></a>
      ${config.rehearsal ? '<a class="hold-count" href="#decisions">Try a reply</a>' : ""}</section>
      <section class="panel overview-card"><div class="overview-heading"><h2>${icon("circle-play", true)} In motion</h2><a href="#board">Open board ${icon("arrow", true)}</a></div>
      ${list(active.slice(0, 3), "No sessions marked in progress.")}</section></div>
      <section class="panel overview-card next-steps" aria-labelledby="next-steps-title">
        <div class="overview-heading"><h2 id="next-steps-title">Next steps</h2><a href="#list">Open queue ${icon("arrow", true)}</a></div>
        ${upcoming.length ? nextStepRows(upcoming, holdNumbers) : '<p class="cockpit-empty">No next steps match this view.</p>'}
      </section>`;
    updateAttention();
  }

  function renderBoard() {
    const columns = lanes.filter(({ key }) => key !== "unknown" || items.some(({ lane }) => lane === key));
    element("cockpit-board").innerHTML = viewHeader("board", "Work board", "Track reported work from the queue through delivery.") +
      `<div class="board-lanes" tabindex="0" role="region" aria-label="Board lanes">${columns.map(({ key, label, tone }) => {
        const cards = items.filter(({ lane }) => lane === key);
        return `<section class="board-lane tone-${tone}" aria-labelledby="lane-${key}"><h3 id="lane-${key}"><span></span>${label}<small>${cards.length}</small></h3>
          ${cards.length ? `<ul>${cards.map((item) => `<li>${itemButton(item)}<footer>${itemReference(item)}<span>${text(item.meta)}</span></footer></li>`).join("")}</ul>` :
          '<p class="board-empty">No items</p>'}</section>`;
      }).join("")}</div>`;
  }

  function renderCanvas(report: HubReport) {
    const pane = element("cockpit-canvas");
    const columns = lanes.filter(({ key }) => items.some(({ lane }) => lane === key));
    const activeIds = new Set(items.filter(({ kind }) => kind === "session").map(({ id }) => id));
    const hasExternal = report.sessions.some(({ id, blockers }) =>
      activeIds.has(id) && blockers.some(({ id }) => !activeIds.has(id)));
    const waitingColumn = columns.findIndex(({ key }) => key === "waiting");
    const blockerColumn = waitingColumn < 0 ? columns.length : waitingColumn + 1;
    type Position = { x: number; y: number };
    const positions = new Map<string, Position>();
    const point = (kind: WorkItem["kind"], id: string) => kind + ":" + id;
    const points = columns.flatMap(({ key, label, tone }, column) => {
      const x = 26 + (column + Number(hasExternal && column >= blockerColumn)) * 296;
      return [
        `<text class="canvas-label" x="${x}" y="30">${label}</text>`,
        ...items.filter(({ lane }) => lane === key).map((item, row) => {
          const y = 52 + row * 111;
          positions.set(point(item.kind, item.id), { x, y });
          return `<foreignObject x="${x}" y="${y}" width="246" height="90">
            <div class="canvas-card tone-${tone}">${itemButton(item)}</div></foreignObject>`;
        }),
      ];
    });
    const relationships: string[] = [];
    const lines: string[] = [];
    const external: { text: string; y: number }[] = [];
    const externalX = 26 + blockerColumn * 296;
    function connect(a: Position, b: Position, label: string) {
      const right = b.x > a.x;
      const start = a.x + (right || a.x === b.x ? 246 : 0);
      const end = b.x + (right ? 0 : 246);
      const bend = a.x === b.x ? start + 24 : (start + end) / 2;
      lines.push(`<path d="M${start} ${a.y + 44} C${bend} ${a.y + 44},${bend} ${b.y + 44},${end} ${b.y + 44}" marker-end="url(#canvas-arrow)"/>`);
      relationships.push(`<li>${label}</li>`);
    }
    const sessionItems = new Map(items.filter(({ kind }) => kind === "session").map((item) => [item.id, item]));
    for (const session of report.sessions) {
      const item = sessionItems.get(session.id);
      if (!item) continue;
      const start = positions.get(point("session", session.id))!;
      for (const blocker of session.blockers) {
        const dependency = sessionItems.get(blocker.id);
        if (dependency === item) continue;
        const label = blocker.label;
        const target = dependency ? positions.get(point("session", dependency.id))! : { x: externalX, y: 52 + external.length * 111 };
        if (!dependency) external.push({ text: label, y: target.y });
        connect(start, target, `${text(cardLabel(item.title))} ${dependency ? "is waiting on " : "reports "}${forgeText(dependency?.title ?? label)}`);
      }
    }
    for (const question of report.questions) {
      const start = positions.get(point("question", question.id));
      const session = question.sessionId && sessionItems.get(question.sessionId);
      if (start && session) connect(start, positions.get(point("session", session.id))!,
        `${text(cardLabel(question.title))} is attached to ${text(cardLabel(session.title))}`);
    }
    if (external.length) {
      points.push(`<text class="canvas-label" x="${externalX}" y="30">Reported blockers</text>`);
      points.push(...external.map(({ y, text: label }) => `<foreignObject x="${externalX}" y="${y}" width="246" height="90">
        <div class="canvas-card canvas-blocker tone-blocked">${forgeText(label)}</div></foreignObject>`));
    }
    const width = Math.max(328, (columns.length + Number(external.length > 0)) * 296 + 16);
    const height = 116 + Math.max(1, ...[...positions.values()].map(({ y }) => y), ...external.map(({ y }) => y));
    pane.innerHTML = viewHeader("canvas", "Work map", "Explore reported work and its recorded connections.") +
      `<div class="panel canvas-panel"><div class="canvas-toolbar"><span>${items.length} items · ${lines.length} recorded links</span>
        <div role="group" aria-label="Canvas zoom"><button class="cockpit-button" type="button" data-zoom="out" aria-label="Zoom out">−</button>
        <output id="canvas-zoom" aria-live="polite">${zoom}%</output>
        <button class="cockpit-button" type="button" data-zoom="in" aria-label="Zoom in">+</button>
        <button class="cockpit-button canvas-fit" type="button" data-zoom="fit">Fit</button></div></div>
        <div class="canvas-window" tabindex="0" role="region" aria-label="Scrollable work map">
          ${items.length ? `<svg class="canvas-map" aria-label="Work items grouped by status" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
          <defs><marker id="canvas-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5 0 10z"/></marker></defs>
          <g class="canvas-connections" aria-hidden="true">${lines.join("")}</g>${points.join("")}</svg>` :
          '<p class="cockpit-empty">No work to map in this report.</p>'}
        </div></div>
      ${relationships.length ? `<details class="canvas-evidence"><summary>Recorded connections</summary><ul>${relationships.join("")}</ul></details>` : ""}`;
    const viewport = pane.querySelector<HTMLElement>(".canvas-window")!;
    const map = pane.querySelector(".canvas-map");
    if (!map) return;
    const controls = pane.querySelectorAll<HTMLButtonElement>("[data-zoom]");
    function scale() {
      map!.setAttribute("width", String(Math.round(width * zoom / 100)));
      map!.setAttribute("height", String(Math.round(height * zoom / 100)));
      element("canvas-zoom").textContent = zoom + "%";
    }
    for (const control of controls) control.addEventListener("click", () => {
      if (control.dataset.zoom === "fit") {
        zoom = Math.min(100, Math.max(25, Math.floor(viewport.clientWidth / width * 100)));
        viewport.scrollTo(0, 0);
      } else {
        zoom = Math.min(175, Math.max(25, zoom + (control.dataset.zoom === "in" ? 15 : -15)));
      }
      scale();
    });
    let drag: { x: number; y: number; left: number; top: number } | undefined;
    viewport.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "mouse" || event.button !== 0 || (event.target as Element).closest("button, a")) return;
      drag = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
      viewport.setPointerCapture(event.pointerId);
    });
    viewport.addEventListener("pointermove", (event) => {
      if (drag) viewport.scrollTo(drag.left + drag.x - event.clientX, drag.top + drag.y - event.clientY);
    });
    viewport.addEventListener("lostpointercapture", () => { drag = undefined; });
    scale();
  }

  function selectedHistory() {
    return historyWorkstreams.filter((value) => preferences.workstreams === null || preferences.workstreams.includes(value)).toSorted();
  }

  async function loadHistory() {
    const selected = selectedHistory();
    const key = selected.join("/");
    if (!key || pendingHistory === key || sharedHistory?.key === key && Date.now() - sharedHistory.receivedAt < 12_000) return;
    pendingHistory = key;
    const params = new URLSearchParams(selected.map((value) => ["workstream", value]));
    try {
      const response = await fetch(config.scope + "/history?" + params, { cache: "no-store", signal: AbortSignal.timeout(6000) });
      if (!response.ok || currentView !== "runs" || selectedHistory().join("/") !== key) return;
      const payload = await response.json() as { reports: HistoryReport[] };
      sharedHistory = { key, receivedAt: Date.now(), reports: payload.reports };
      if (retained?.report) renderReport(retained.report);
    } catch { /* The current workstream's retained history is still available. */ }
    finally { if (pendingHistory === key) pendingHistory = ""; }
  }

  function renderHistory(report: FactoryReport) {
    const selected = selectedHistory();
    const combined: HistoryReport[] = !config.preview && sharedHistory?.key === selected.join("/") ? sharedHistory.reports : [report];
    const pane = element("cockpit-runs");
    const active = document.activeElement;
    const focusedRow = active?.closest<HTMLElement>("[data-history-row]")?.dataset.historyRow;
    const focusedURL = active instanceof HTMLAnchorElement ? active.getAttribute("href") : null;
    const focusedSummary = active instanceof HTMLElement && active.tagName === "SUMMARY" && active.parentElement?.className;
    const expanded = new Map([...pane.querySelectorAll<HTMLElement>("[data-history-row]")].map((row) =>
      [row.dataset.historyRow, new Set([...row.querySelectorAll("details[open]")].map(({ className }) => className))]));
    const sources = combined.filter(({ workstreamId }) => selected.includes(workstreamId));
    const coverages = new Set(sources.map(({ historyCoverage }) => historyCoverage));
    const coverage = coverages.size > 1 ? "partial" : coverages.values().next().value ?? "unknown";
    const candidates = sources.flatMap((source) => {
      const scope = source.workstreamId;
      const repository = source.referenceRepository;
      const observedAt = source.receivedAt ?? source.observedAt;
      const evidenceKey = (address?: string) => {
        const reference = address && referenceAt(repository ?? config.repository, address);
        return reference ? "#" + reference.number : undefined;
      };
      return [
        ...(source.recordedRuns ?? []).map((run) => ({ id: scope + "/run:" + run.id, kind: "run", title: run.title,
          status: run.state, time: run.time, evidence: run.evidence, note: run.detail,
          observation: source.observations?.[run.id], device: run.device, archived: false,
          finished: run.state === "done" || run.state === "cancelled", scope, observedAt, search: [run.title, run.evidence, evidenceKey(run.evidence)] })),
        ...source.deliveries.map((delivery) => ({ id: scope + "/delivery:" + delivery.id, kind: "delivery", title: delivery.title,
          status: "delivered", time: delivery.recordedPrecision === "day" ? delivery.recordedAt.slice(0, 10) : delivery.recordedAt,
          evidence: delivery.source, note: delivery.detail, observation: source.observations?.[delivery.id],
          device: undefined, archived: false, finished: true, scope, observedAt, search: [delivery.title, delivery.source, evidenceKey(delivery.source)] })),
        ...source.sessions.filter(isArchived).map((session) => ({ id: scope + "/session:" + session.id, kind: "session",
          title: session.name, status: session.state, time: session.checkedAt ?? undefined, evidence: session.reference && repository
            ? referenceUrl(repository, session.reference.kind, session.reference.number) : undefined, note: session.activity,
          observation: undefined, device: session.host, archived: true, finished: session.state === "done", scope, observedAt,
          search: [session.name, session.activity, session.next, session.harness, session.host, session.reference && "#" + session.reference.number] })),
      ];
    });
    const device = (name?: string) => name && !unreported(name) ? name : "No device";
    values.statuses = [...new Set(candidates.map(({ status }) => status))].sort();
    values.kinds = [...new Set(candidates.map(({ kind }) => kind))].sort();
    values.devices = [...new Set(candidates.map((row) => device(row.device)))].sort();
    const rows = candidates.filter((row) => matchesFilters({ kind: row.kind, status: row.status, workstream: row.scope,
      search: row.search.filter((value): value is string => value !== undefined),
      device: device(row.device), archived: row.archived, finished: row.finished }, preferences, "runs"));
    const timeline = historyTimeline(rows, new Set(selected), candidates);
    const date = (value: string | undefined) => !value ? "Date not recorded" :
      /^\d{4}-\d{2}-\d{2}$/.test(value) ? ledgerDate.format(new Date(value)) : deliveryTime.format(new Date(value));
    const historyEvidence = (address?: string) => {
      if (!address) return "";
      const target = URL.parse(address);
      return target?.protocol === "https:" && !target.username && !target.password ? link("Source", target.href, referenceAt(config.repository, target.href)) : "";
    };
    const display = timeline.map(({ row: entry, note }) => `<div class="history-group" data-history-row="${text(entry.id)}"><article class="history-row">
      <span class="history-kind">${entry.kind === "run" ? "Run" : entry.kind === "delivery" ? "Delivery" : "Archived session"}</span>
      <div class="history-name"><strong>${forgeText(entry.title)}</strong><span class="history-status">${text(statusLabels[entry.status] ?? entry.status)}
      ${selected.length > 1 ? ` · ${text(entry.scope)}` : ""}${entry.device && !unreported(entry.device) ? ` · ${text(entry.device)}` : ""}</span></div>
      <div class="history-evidence"><time>${text(date(entry.time))}</time>
      ${historyEvidence(entry.evidence)}</div>${!entry.observation && entry.note ? `<details class="entry-note"${expanded.get(entry.id)?.has("entry-note") ? " open" : ""}><summary>Source note</summary><p>${forgeText(entry.note)}</p></details>` : ""}</article>
      ${note ? `<details class="shared-note"${expanded.get(entry.id)?.has("shared-note") ? " open" : ""}><summary>Shared source note</summary><p>${forgeText(note)}</p></details>` : ""}</div>`).join("");
    pane.innerHTML = viewHeader("runs", "Run history", "Recorded runs, deliveries and archived sessions.") +
      `<section class="panel cockpit-content"><h3>History <span>${rows.length}</span></h3>
      <p class="history-coverage">History coverage ${coverage === "complete" ? "complete" : coverage === "partial" ? "partial" : "unknown"}</p>
      ${display || '<p class="cockpit-empty">No history matches these filters.</p>'}</section>
      <a class="cockpit-button archive-link" href="#list" data-show-archive>Browse archived sessions</a>`;
    if (focusedRow) {
      const row = [...pane.querySelectorAll<HTMLElement>("[data-history-row]")].find((item) => item.dataset.historyRow === focusedRow);
      const link = focusedURL && [...(row?.querySelectorAll<HTMLAnchorElement>("a") ?? [])].find((item) => item.getAttribute("href") === focusedURL);
      const summary = focusedSummary && [...(row?.querySelectorAll<HTMLElement>("summary") ?? [])].find((item) => item.parentElement?.className === focusedSummary);
      const heading = element("runs-title");
      heading.tabIndex = -1;
      (link || summary || heading).focus({ preventScroll: true });
    }
  }

  function renderOtherViews(report: FactoryReport) {
    const devices = new Map<string, Session[]>();
    for (const session of report.sessions) {
      if (unreported(session.host)) continue;
      const records = devices.get(session.host) ?? [];
      records.push(session);
      devices.set(session.host, records);
    }
    element("cockpit-devices").innerHTML = viewHeader("devices", "Devices", "Hosts named by the ledger. Connection health is not reported.") +
      `<section class="panel cockpit-content">${devices.size ? `<ul class="device-list">${[...devices].map(([host, records]) =>
        `<li><strong>${icon("device", true)} ${text(host)}</strong><span>${records.length} reported sessions</span>
        <span>${text([...new Set(records.map(({ harness }) => harness).filter((value) => !unreported(value)))].join(" · "))}</span></li>`).join("")}</ul>` :
        '<p class="cockpit-empty">No hosts are reported for current sessions.</p>'}</section>`;
    element("cockpit-settings").innerHTML = viewHeader("settings", "Settings", "Inspect the active data source and client access.") +
      `<section class="panel cockpit-content"><dl class="facts">
      <div class="fact"><dt>Source</dt><dd>${sourceUrl ? link("GitHub workstream ledger", sourceUrl.href) : "Private Mac hub"}</dd></div>
      <div class="fact"><dt>Native actions</dt><dd>${config.preview ? "Unavailable in this read-only preview" : "Verified dashboard pairings"}</dd></div>
      <div class="fact"><dt>Report schema</dt><dd>Version ${report.schemaVersion}</dd></div>
      </dl></section>`;
  }

  element("workstream-view").addEventListener("click", (event) => {
    const trigger = (event.target as Element).closest<HTMLElement>("[data-work-id], [data-show-archive], [data-next-issue]");
    if (!trigger || !retained?.report) return;
    if (trigger.dataset.nextIssue) {
      const report = retained.report;
      const ticket = report.queue?.find(({ number }) => String(number) === trigger.dataset.nextIssue);
      if (!ticket) return;
      const session = ticket.sessionId && report.sessions.find(({ id }) => id === ticket.sessionId);
      const related = report.questions.filter(({ sessionId }) => sessionId !== null && sessionId === ticket.sessionId);
      const issue = referenceRepository && link("Open issue #" + ticket.number,
        referenceUrl(referenceRepository, "issue", ticket.number), { kind: "issue", number: ticket.number });
      element("cockpit-detail-type").textContent = "Next step";
      element("cockpit-detail-title").textContent = cardLabel(ticket.title);
      element("cockpit-detail-body").innerHTML = `<p class="detail-note">${forgeText(ticket.next ?? "No next step recorded")}</p>
        ${session ? `<p>Assigned to ${sessionName(session)}</p>` : ""}${issue ? `<p>${issue}</p>` : ""}
        ${related.map((question) => `<p><a href="#decisions/${text(question.id)}">${text(cardLabel(question.title))}</a></p>`).join("")}
        ${!related.length && ownerHolds([ticket]).length ? '<p class="native-guidance">The ledger records a hold. Open the issue to review it.</p>' : ""}`;
      if (!detail.open) detail.showModal();
      return;
    }
    if (trigger.hasAttribute("data-show-archive")) {
      preferences = { ...preferences, archive: "archived" };
      saveFilters();
      return;
    }
    const item = items.find(({ id, kind }) => id === trigger.dataset.workId && kind === trigger.dataset.workKind);
    if (!item) return;
    if (item.kind === "question") {
      window.location.hash = "decisions/" + item.id;
      return;
    }
    const session = item.kind === "session" && retained.report.sessions.find(({ id }) => id === item.id);
    element("cockpit-detail-type").textContent = lanes.find(({ key }) => key === item.lane)!.label;
    element("cockpit-detail-title").innerHTML = session ? sessionName(session) : text(item.title);
    const pending = session ? retained.report.questions.filter(({ sessionId }) => sessionId === session.id) : [];
    element("cockpit-detail-body").innerHTML = `<p class="detail-note">${forgeText(item.note)}</p>` +
      (session ? sessionDetails(session) : `<p>No worker assigned. ${itemReference(item)}</p>`) +
      (pending.length ? `<ul class="detail-questions">${pending.map((question) =>
        `<li><a href="#decisions/${text(question.id)}">${text(cardLabel(question.title))}</a></li>`).join("")}</ul>` : "");
    if (!detail.open) detail.showModal();
  });

  function filterReport(report: FactoryReport): FactoryReport {
    const field = (kind: string, status: string, search: (string | undefined)[], detail?: { device?: string; archived?: boolean; finished?: boolean }): FilterRow => ({
      kind, status, search: search.filter((value): value is string => value !== undefined), workstream: report.workstreamId,
      device: detail?.device && !unreported(detail.device) ? detail.device : "No device",
      archived: detail?.archived ?? false, finished: detail?.finished ?? false,
    });
    const sessionById = new Map(report.sessions.map((session) => [session.id, session]));
    const sessions = report.sessions.map((session) => ({ value: session, row: field("session", session.state,
      [session.name, session.activity, session.next, session.harness, session.host, session.reference && "#" + session.reference.number],
      { device: session.host, archived: isArchived(session), finished: session.state === "done" }) }));
    const tickets = (report.queue ?? []).map((ticket) => ({ value: ticket, row: field("ticket", "queued",
      ["#" + ticket.number, ticket.title, ticket.next], { device: ticket.sessionId ? sessionById.get(ticket.sessionId)?.host : undefined }) }));
    const questions = report.questions.map((question) => ({ value: question, row: field("question", "open",
      [question.title, question.reason], { device: question.sessionId ? sessionById.get(question.sessionId)?.host : undefined }) }));
    const deliveries = report.deliveries.map((delivery) => ({ value: delivery, row: field("delivery", "delivered",
      [delivery.title, delivery.source], { finished: true }) }));
    const runs = (report.recordedRuns ?? []).map((run) => ({ value: run, row: field("run", run.state, [run.title, run.evidence],
      { device: run.device, finished: run.state === "done" || run.state === "cancelled" }) }));
    const rows = [...sessions, ...tickets, ...questions, ...deliveries, ...runs].map(({ row }) => row);
    const unique = (key: "status" | "kind" | "device" | "workstream") => [...new Set(rows.map((row) => row[key]))].sort();
    values.statuses = unique("status");
    values.kinds = unique("kind");
    values.devices = unique("device");
    values.workstreams = currentView === "runs" ? historyWorkstreams : unique("workstream");
    const matches = <T>(entries: { value: T; row: FilterRow }[]) => entries.filter(({ row }) => matchesFilters(row, preferences, currentView)).map(({ value }) => value);
    const visible = matches(sessions);
    return { ...report, sessions: visible, questions: matches(questions), deliveries: matches(deliveries), recordedRuns: matches(runs),
      ...(report.queue ? { queue: matches(tickets) } : {}) };
  }

  function drawFilters(report: HubReport) {
    hideFinished.checked = preferences.hideFinished ?? currentView !== "runs";
    archive.value = preferences.archive;
    const focused = document.activeElement as HTMLElement | null;
    const open = new Set([...facetControls.querySelectorAll<HTMLDetailsElement>("details[open]")].map((node) => node.dataset.facet));
    facetControls.innerHTML = facets.map((facet) => {
      const selected = preferences[facet];
      const labels = facet === "kinds" ? kindLabels : facet === "statuses" ? statusLabels : facet === "workstreams" ? { [report.workstreamId]: report.source } : {};
      return `<details data-facet="${facet}"${open.has(facet) ? " open" : ""}><summary id="facet-${facet}">${names[facet]}${selected ? " · " + selected.length : ""}</summary>
        <div class="facet-options"><div class="facet-actions"><button type="button" data-action="all">All</button><button type="button" data-action="clear">Clear</button></div>
        ${values[facet].map((value, index) => `<label><input id="facet-${facet}-${index}" type="checkbox" data-value="${text(value)}"${selected === null || selected.includes(value) ? " checked" : ""}> ${text(labels[value] ?? value)}</label>`).join("")}</div></details>`;
    }).join("");
    chips.innerHTML = facets.flatMap((facet) => {
      const selected = preferences[facet];
      if (!selected) return [];
      const label = `${names[facet]} · ${selected.length ? selected.length + " selected" : "none selected"}`;
      return `<button type="button" data-clear-facet="${facet}" aria-label="Remove ${names[facet]} filter">${label} ×</button>`;
    }).join("");
    chips.hidden = !chips.childElementCount;
    if (focused && focused.id.startsWith("facet-") && !focused.isConnected) document.getElementById(focused.id)?.focus();
  }

  function saveFilters() {
    try { localStorage.setItem(filterKey, JSON.stringify(preferences)); } catch { /* Filters still work without storage. */ }
    if (retained?.report) renderReport(retained.report);
  }

  function renderReport(original: FactoryReport) {
    const [fragment] = window.location.hash.slice(1).split("/");
    currentView = views.find((view) => fragment === view) ?? "overview";
    const focused = document.activeElement;
    const report = filterReport(original);
    referenceRepository = original.referenceRepository === config.repository ? original.referenceRepository : undefined;
    references = new Map(referenceRepository ? original.references?.map((reference) => [reference.number, reference]) : undefined);
    if (referenceRepository) {
      for (const { reference } of report.sessions) {
        if (reference && !references.has(reference.number)) references.set(reference.number, reference);
      }
    }
    if (currentView === "runs") {
      renderHistory(original);
      if (!config.preview) void loadHistory();
    }
    drawFilters(original);
    const active = report.sessions.filter((session) => !isArchived(session) && session.state === "active");
    const blocked = report.sessions.find((session) => !isArchived(session) && session.state === "blocked");
    const lead = blocked ?? active[0];
    element("workstream-title").textContent = report.source;
    element("cockpit-workspace").textContent = report.source;
    const observed = element("snapshot-date");
    observed.hidden = false;
    observed.innerHTML = `Reported <time datetime="${text(report.observedAt)}">${text(dateTime.format(new Date(report.observedAt)))}</time>`;
    element("workstream-description").textContent = config.preview ? "GitHub ledger preview" : "Reported by the orchestrator";
    element("progress-copy").innerHTML = forgeText(lead?.activity ?? "No active work is reported.");
    element("progress-active").innerHTML = active.map(sessionName).join(" · ") || "No active sessions.";
    element("progress-blockers").innerHTML = forgeText(blocked?.blockers.map(blockerLabel).join(" · ") || "No reported blockers.");
    element("progress-next").innerHTML = forgeText(lead?.next ?? "No next step is recorded.");
    element("built-outcomes").innerHTML = history(report.deliveries, true);
    element("unlinked-outcomes").innerHTML = history(report.decisions);
    const coverage = element("history-coverage");
    coverage.hidden = false;
    coverage.textContent = report.historyCoverage === "complete" ? "Complete recorded history" :
      report.historyRange ? "Incomplete history · " + report.historyRange.start + " to " + report.historyRange.end :
      report.historyCoverage === "unknown" ? "Incomplete history · Coverage unknown" : "Incomplete history";
    metrics(report);
    renderQuestions(report, original);
    renderQueue(report);
    items = workItems(report);
    renderOverview(original);
    renderBoard();
    renderCanvas(report);
    renderOtherViews(report);
    applyView();
    rendered = original;
    if (focused && !focused.isConnected && document.activeElement === document.body) {
      if (currentView === "overview" || currentView === "list") focusQueueHeading();
      else nav.querySelector<HTMLElement>('[aria-current="page"]')?.focus({ preventScroll: true });
    }
  }

  function renderStatus() {
    const node = element("read-status");
    const labels = { empty: "Empty", unavailable: "Unavailable", fresh: config.preview ? "Source reachable" : "Fresh", stale: "Stale" };
    const messages = {
      empty: "This workstream has no published report.",
      unavailable: "The dashboard could not load a report.",
      fresh: "",
      stale: config.preview ? "Showing the last successful GitHub read." : "Showing the last report. Native chat links are disabled.",
    };
    node.innerHTML = `<strong class="report-state ${state}">${labels[state]}</strong>`
      + (messages[state] ? `<span>${messages[state]}</span>` : "")
      + (lastReadAt ? `<span>Last read <time datetime="${text(lastReadAt)}">${text(dateTime.format(new Date(lastReadAt)))}</time></span>` : "");
    element("workstream-questions").setAttribute("data-report-state", state);
    element("workstream-view").hidden = !retained?.report;
    updateAttention();
    updateLinks();
    updateDelivery();
  }

  function expire() {
    window.clearTimeout(staleTimer);
    freshness = undefined;
    linksConfirmed = false;
    state = "stale";
    renderStatus();
  }

  function budgetLeft(sample: NonNullable<typeof freshness>) {
    const elapsed = Math.max(0, performance.now() - sample.elapsedStart, Date.now() - sample.wallStart);
    return sample.remainingMs - elapsed;
  }

  async function check() {
    window.clearTimeout(refreshTimer);
    if (freshness && budgetLeft(freshness) <= 0) expire();
    const current = ++sequence;
    const elapsedStart = performance.now();
    const wallStart = Date.now();
    try {
      const response = await fetch(config.scope + "/view", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error("Unavailable");
      const next = await response.json() as PrivateView;
      if (current !== sequence) return;
      lastReadAt = new Date().toISOString();
      const different = next.revision !== retained?.revision || next.storeId !== retained?.storeId;
      retained = next;
      state = next.state;
      const sample = { remainingMs: next.remainingMs, elapsedStart, wallStart };
      const remaining = budgetLeft(sample);
      window.clearTimeout(staleTimer);
      if (state === "fresh" && remaining <= 0) state = "stale";
      linksConfirmed = state === "fresh";
      freshness = linksConfirmed ? sample : undefined;
      if (linksConfirmed) staleTimer = window.setTimeout(expire, Math.min(remaining, 0x7fffffff));
      if (next.report && different) renderReport(next.report);
      else if (currentView === "runs" && !config.preview) void loadHistory();
      if (!config.preview) void loadAttention(current);
      renderStatus();
    } catch {
      if (current !== sequence) return;
      window.clearTimeout(staleTimer);
      freshness = undefined;
      state = retained?.report ? "stale" : "unavailable";
      linksConfirmed = false;
      renderStatus();
    } finally {
      if (current === sequence && document.visibilityState === "visible") refreshTimer = window.setTimeout(check, Math.max(0, 15_000 - (performance.now() - elapsedStart)));
    }
  }

  function resume() {
    linksConfirmed = false;
    updateLinks();
    if (document.visibilityState === "visible") void check();
  }

  facetControls.addEventListener("change", (event) => {
    if (!(event.target instanceof HTMLInputElement)) return;
    const facet = event.target.closest("details")?.dataset.facet as Facet | undefined;
    const value = event.target.dataset.value;
    if (!facet || value === undefined) return;
    preferences[facet] = toggleValue(preferences[facet], value, values[facet]);
    saveFilters();
  });
  facetControls.addEventListener("click", (event) => {
    if (!(event.target instanceof HTMLButtonElement)) return;
    const facet = event.target.closest("details")?.dataset.facet as Facet | undefined;
    if (!facet || !event.target.dataset.action) return;
    preferences[facet] = event.target.dataset.action === "all" ? null : [];
    saveFilters();
    document.getElementById("facet-" + facet)?.focus();
  });
  search.addEventListener("input", () => { preferences.query = search.value; saveFilters(); });
  hideFinished.addEventListener("change", () => { preferences.hideFinished = hideFinished.checked; saveFilters(); });
  archive.addEventListener("change", () => {
    if (archive.value === "all" || archive.value === "archived" || archive.value === "current") preferences.archive = archive.value;
    saveFilters();
  });
  reset.addEventListener("click", () => { preferences = { ...defaultFilters }; search.value = ""; saveFilters(); });
  chips.addEventListener("click", (event) => {
    const facet = event.target instanceof HTMLButtonElement ? event.target.dataset.clearFacet as Facet | undefined : undefined;
    if (!facet) return;
    preferences[facet] = null;
    saveFilters();
    document.getElementById("facet-" + facet)?.focus();
  });
  document.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("[data-open-inbox]")) {
      event.preventDefault();
      window.location.hash = "decisions";
      preferences = { ...defaultFilters, hideFinished: preferences.hideFinished }; search.value = ""; saveFilters();
    }
  });
  window.addEventListener("hashchange", () => {
    if (detail.open) detail.close();
    if (retained?.report) renderReport(retained.report);
    applyView(true);
  });
  applyView();
  window.addEventListener("focus", resume);
  window.addEventListener("pageshow", resume);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") resume();
    else {
      ++sequence;
      window.clearTimeout(refreshTimer);
      linksConfirmed = false;
      updateLinks();
    }
  });
  if (!config.preview) void listWorkstreams();
  resume();

  async function listWorkstreams() {
    try {
      const response = await fetch("/api/v1/workstreams", { signal: AbortSignal.timeout(6000), cache: "no-store" });
      if (!response.ok) return;
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object" || !("workstreams" in payload) || !Array.isArray(payload.workstreams)) return;
      const valid = payload.workstreams.filter((entry): entry is { workspace: string; workstream: string } =>
        Boolean(entry && typeof entry.workspace === "string" && typeof entry.workstream === "string"));
      historyWorkstreams = valid.filter((entry) => entry.workspace === workspace).map(({ workstream }) => workstream);
      if (retained?.report && currentView === "runs") renderReport(retained.report);
      if (valid.length < 2) return;
      const select = element("workspace-choice") as HTMLSelectElement;
      for (const { workspace, workstream } of valid) {
        const option = new Option(`${workspace} / ${workstream}`, new URLSearchParams({ workspace, workstream }).toString());
        option.selected = config.scope === `/api/v1/${workspace}/${workstream}`;
        select.add(option);
      }
      element("workspace-selector").hidden = false;
      select.addEventListener("change", () => { window.location.assign(`/?${select.value}${window.location.hash}`); });
    } catch { /* The selected workspace remains available when the switcher cannot load. */ }
  }
}

const hubConfig = (window as Window & { workstreamHub?: BrowserConfig }).workstreamHub;
if (hubConfig) privateDashboard(hubConfig);
else void refresh();
