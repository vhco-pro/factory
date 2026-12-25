// E2. The shipped dashboard with the same additions as E, spread over its own
// pages so Overview stays light. Overview: a compact Needs you, one line to the
// Canvas and the last three history entries. Canvas: the Flow map and the
// radial view in place of today's canvas. Runs: the full history timeline.
import { canvasLabel } from "../../../src/canvas-model";
import { mountCanvas, overview, start, state } from "../overlay";
import { esc, historyList, icon, reference, type Ask, type Model } from "../shared";

const canvasPage = document.getElementById("cockpit-canvas")!;
const runsPage = document.getElementById("cockpit-runs")!;
let canvas: ReturnType<typeof mountCanvas> | undefined;

/** One decision as one row: what is asked, the recommended reply, and the button that copies it. */
function decisionRow(ask: Ask) {
  const choice = ask.options.find(({ recommended }) => recommended) ?? (ask.options.length === 1 || ask.options[0]?.draft ? ask.options[0] : undefined);
  const others = ask.options.length - (choice ? 1 : 0);
  const inbox = "#decisions/" + encodeURIComponent(ask.id.replace(/^q-/, ""));
  return `<li class="e-row">
    <div class="e-row-text"><a class="e-row-title" href="${esc(inbox)}">${esc(ask.title)}</a>
      <span class="e-row-for">${ask.item ? `${reference(ask.item)} ${esc(ask.item.title)}` : "Whole workstream"}${choice
        ? ` · ${choice.recommended ? "Recommended" : "Reply"}: <strong>${esc(choice.label)}</strong>${others ? `, ${others} other ${others === 1 ? "choice" : "choices"}` : ""}`
        : ` · ${ask.options.length} choices, none recommended`}</span></div>
    ${choice?.reply ? `<div class="e-row-reply"><code>${esc(choice.reply)}</code>
      <button type="button" class="btn" data-copy="${esc(choice.reply)}" aria-label="Copy the reply ${esc(choice.label)} for ${esc(ask.title)}">Copy reply</button></div>`
      : `<a class="btn e-row-open" href="${esc(inbox)}">Choose</a>`}
  </li>`;
}

function injectOverview(current: Model) {
  const inbox = overview.querySelector(".overview-card.inbox");
  const columns = overview.querySelector(".overview-columns");
  const next = overview.querySelector(".next-steps");
  if (!inbox || !columns || !next || overview.querySelector("[data-e]")) return;
  const rest = current.asks.length - 3;
  inbox.insertAdjacentHTML("beforeend", `<div data-e>${current.asks.length
    ? `<ul class="e-rows">${current.asks.slice(0, 3).map(decisionRow).join("")}</ul>
       <a class="e-more" href="#decisions">All decisions${rest > 0 ? `, ${rest} more` : ""} ${icon("arrow")}</a>`
    : '<p class="cockpit-empty">Nothing needs you right now.</p>'}</div>`);
  const blocked = current.groups.blocked.length;
  columns.insertAdjacentHTML("afterend", `<a class="panel e-line" data-e href="#canvas">${icon("stream")}<span>${blocked
    ? `<strong>${blocked} blocked ${blocked === 1 ? "item" : "items"}</strong>, see what waits on what` : "Nothing is blocked. See what waits on what"}</span>${icon("arrow")}</a>`);
  const latest = current.history.slice(0, 3);
  const words = { built: "Delivered", decision: "Decided", run: "Run" };
  next.insertAdjacentHTML("afterend", `<section class="panel overview-card e-recent" data-e aria-labelledby="e-recent-title">
    <div class="overview-heading"><h2 id="e-recent-title">${icon("clock")} Latest</h2><a href="#runs">Full history ${icon("arrow")}</a></div>
    ${latest.length ? `<ul class="e-rows">${latest.map((event) => `<li class="e-row"><div class="e-row-text"><span class="e-row-title">${esc(canvasLabel(event.title))}</span>
      <span class="e-row-for">${words[event.kind]}${event.kind === "run" && event.state ? " · " + esc(event.state) : ""}${event.time
        ? ` · <time datetime="${esc(event.time)}">${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(event.time))}</time>` : ""}</span></div></li>`).join("")}</ul>`
      : '<p class="cockpit-empty">Nothing has been delivered, decided or run yet.</p>'}</section>`);
}

function injectCanvas(current: Model) {
  if (canvasPage.querySelector("[data-e]")) return;
  canvas = mountCanvas(canvasPage, "afterbegin", current);
  // The shipped page's links to one item, "#canvas/ticket%3A438", keep working.
  const linked = decodeURIComponent(location.hash.match(/^#canvas\/(.+)$/)?.[1] ?? "");
  if (linked) canvas.select(linked);
}

function injectRuns(current: Model) {
  if (runsPage.querySelector("[data-e]") || !runsPage.querySelector(".cockpit-view-header")) return;
  runsPage.querySelector(".cockpit-view-header")!.insertAdjacentHTML("afterend", `<section class="panel overview-card e-history" data-e aria-labelledby="e-history-title">
    <div class="overview-heading"><h2 id="e-history-title">${icon("clock")} Timeline</h2><span class="e-row-for">Runs, deliveries and decisions together</span></div>
    <div class="e-body">${historyList(current, 12, "h3")}</div></section>`);
}

document.documentElement.classList.add("lab-e", "lab-e2");
window.addEventListener("hashchange", () => {
  const linked = decodeURIComponent(location.hash.match(/^#canvas\/(.+)$/)?.[1] ?? "");
  if (linked && linked !== state.focus) canvas?.select(linked);
});
start((current) => { injectOverview(current); injectCanvas(current); injectRuns(current); },
  () => { for (const node of document.querySelectorAll("#workstream-view [data-e]")) node.remove(); },
  ["cockpit-overview", "cockpit-canvas", "cockpit-runs"]);
