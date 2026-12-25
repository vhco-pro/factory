// E2. The shipped dashboard with the same additions as E, spread over its own
// pages so Overview stays light. Overview: a compact Needs you, one line to the
// Canvas and the last three history entries. Canvas: the Flow map and the
// radial view in place of today's canvas. Runs: the full history timeline.
import { injectRuns, mountCanvas, overview, overviewExtras, start, state } from "../overlay";
import { esc, icon, reference, type Ask, type Model } from "../shared";

const canvasPage = document.getElementById("cockpit-canvas")!;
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
  overviewExtras(current, columns, next);
}

function injectCanvas(current: Model) {
  if (canvasPage.querySelector("[data-e]")) return;
  canvas = mountCanvas(canvasPage, "afterbegin", current);
  // The shipped page's links to one item, "#canvas/ticket%3A438", keep working.
  const linked = decodeURIComponent(location.hash.match(/^#canvas\/(.+)$/)?.[1] ?? "");
  if (linked) canvas.select(linked);
}

document.documentElement.classList.add("lab-e", "lab-e2");
window.addEventListener("hashchange", () => {
  const linked = decodeURIComponent(location.hash.match(/^#canvas\/(.+)$/)?.[1] ?? "");
  if (linked && linked !== state.focus) canvas?.select(linked);
});
start((current) => { injectOverview(current); injectCanvas(current); injectRuns(current); },
  () => { for (const node of document.querySelectorAll("#workstream-view [data-e]")) node.remove(); },
  ["cockpit-overview", "cockpit-canvas", "cockpit-runs"]);
