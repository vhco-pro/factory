// E. The shipped dashboard, kept, with the lab's improvements added to it. This
// script runs on Factory's own page beside its own script: the sidebar, Board,
// Inbox, cards and VH Midnight look are the product's, untouched. It adds four
// things to Overview (decisions with their replies, History, the Flow map and
// the radial canvas as its second view) and corrects the counts. e.css holds
// the spacing and list fixes. NOTE.md maps each addition to the source change
// an implementation would make.
import { buildGraph, graphHtml, legendHtml, wireGraph } from "../graph";
import { itemRing, ringHtml, ringLines, streamRing } from "../radial";
import { askCard, buildModel, esc, historyList, icon, inspector, reference, waitRow, type Model } from "../shared";
import type { FactoryReport, PrivateView } from "../../../src/view";
import { specialDetail } from "./c";

const config = (window as unknown as { workstreamHub?: { scope: string } }).workstreamHub;
const overview = document.getElementById("cockpit-overview")!;
document.body.insertAdjacentHTML("beforeend", `<dialog id="sheet" class="sheet" aria-label="Details"><div class="sheet-bar"><button type="button" class="btn" data-close>Close</button></div><div data-sheet-body></div></dialog>
  <p class="sr" id="announce" role="status"></p>`);

let model: Model | undefined;
let signature = "";
// What the owner has open survives the product's own redraw of Overview.
let view: "flow" | "radial" = "flow";
let focus = "";

/** The counts the page shows, from this workstream's report alone. */
function counts(current: Model) {
  const set = (node: Element | null, value: number) => { if (node && node.textContent !== String(value)) node.textContent = String(value); };
  set(document.querySelector("#overview .metric.blocked dd"), current.groups.blocked.length);
  set(document.getElementById("overview-decision-count"), current.asks.length);
  const badge = document.getElementById("decision-count");
  set(badge, current.asks.length);
  if (badge && badge.hidden !== !current.asks.length) badge.hidden = !current.asks.length;
  const others = document.getElementById("other-workstream-attention");
  if (others && !others.hidden && !others.querySelector(".e-others-title")) {
    others.insertAdjacentHTML("afterbegin", `<h3 class="e-others-title">Other workstreams<span class="count">${others.querySelectorAll("li").length}</span></h3>`);
  }
}

function inject(current: Model) {
  const columns = overview.querySelector(".overview-columns");
  const inbox = overview.querySelector(".overview-card.inbox");
  const next = overview.querySelector(".next-steps");
  if (!columns || !inbox || !next || overview.querySelector("[data-e]")) return;
  const graph = buildGraph(current);
  // Decisions go into the product's own Needs you card, in place of its three-line list.
  inbox.insertAdjacentHTML("beforeend", `<div class="e-decisions" data-e>${current.asks.length
    ? current.asks.map((ask) => askCard(ask, current, "h3")).join("")
    : '<p class="cockpit-empty">Nothing needs you right now.</p>'}</div>`);
  columns.insertAdjacentHTML("beforeend", `<section class="panel overview-card e-history" data-e aria-labelledby="e-history-title">
    <div class="overview-heading"><h2 id="e-history-title">${icon("clock")} History</h2><a href="#runs">Open runs ${icon("arrow")}</a></div>
    <div class="e-body">${historyList(current, 5, "h3")}</div></section>`);
  next.insertAdjacentHTML("afterend", `<section class="panel overview-card e-canvas" data-e aria-labelledby="e-canvas-title">
    <div class="overview-heading"><h2 id="e-canvas-title">${icon("stream")} What waits on what</h2>
      <div class="view-switch" role="group" aria-label="Canvas view">
        <button type="button" data-view="flow" aria-pressed="${view === "flow"}">Flow</button>
        <button type="button" data-view="radial" aria-pressed="${view === "radial"}">Radial</button>
      </div><a href="#canvas">Open Canvas ${icon("arrow")}</a></div>
    <div class="e-canvas-grid">
      <div class="e-body">
        <div data-flow ${view === "flow" ? "" : "hidden"}>${graph.nodes.size
          ? `<p class="hint"><span class="hint-wide">Read left to right.</span><span class="hint-narrow">Read top to bottom.</span> Each arrow runs from what must happen first to what it unblocks.</p>${graphHtml(graph)}`
          : '<p class="cockpit-empty">No work item waits on a decision or on other work.</p>'}</div>
        <div data-radial ${view === "radial" ? "" : "hidden"}>
          <p class="hint">One item in the middle: decisions above, what it depends on <span class="hint-wide">to the left</span><span class="hint-narrow">next</span>, what it blocks <span class="hint-wide">to the right</span><span class="hint-narrow">under it</span>, its sessions and runs below.</p>
          <p class="crumb" data-crumb></p><div data-ring-host></div><div data-legend></div>
        </div>
      </div>
      <aside class="e-pane" aria-label="Inspector" data-pane-card hidden>
        <div class="pane-bar"><h3>Inspector</h3><button type="button" class="btn" data-pane-close>Close</button></div><div data-pane></div></aside>
    </div></section>`);
  const canvas = overview.querySelector<HTMLElement>(".e-canvas")!;
  const card = canvas.querySelector<HTMLElement>("[data-pane-card]")!;
  const flow = canvas.querySelector<HTMLElement>("[data-flow]")!;
  const radial = canvas.querySelector<HTMLElement>("[data-radial]")!;
  const host = canvas.querySelector<HTMLElement>("[data-ring-host]")!;
  const portrait = window.matchMedia("(max-width: 47.99rem)");
  const focusable = (id: string) => current.byId.has(id) && current.byId.get(id)!.type !== "reference";
  const mark = wireGraph(canvas, graph);
  let opener: HTMLElement | null = null;
  function drawRadial(moveFocus = false) {
    if (radial.hidden) return;
    const item = focusable(focus) ? current.byId.get(focus)! : undefined;
    const ring = item ? itemRing(item, current, portrait.matches ? 2 : 5) : streamRing(current, portrait.matches ? 2 : 4);
    host.innerHTML = ringHtml(ring, portrait.matches, focusable);
    radial.querySelector("[data-legend]")!.innerHTML = legendHtml(ringLines(ring));
    radial.querySelector("[data-crumb]")!.innerHTML = item
      ? `<button type="button" class="btn" data-home>${icon("back")}${esc(current.report.source)}</button><span>${reference(item)} ${esc(item.title)}</span>` : `<span>${esc(current.report.source)}</span>`;
    if (moveFocus) host.querySelector<HTMLElement>("[data-ring]")?.focus({ preventScroll: true });
    document.getElementById("announce")!.textContent = "Radial view centred on " + (item ? item.title : current.report.source);
  }
  const pane = inspector(canvas, current, "(min-width: 80rem)", (id) => {
    mark(id);
    card.hidden = false;
    if (focusable(id) && id !== focus) { focus = id; drawRadial(true); }
  });
  function clear() {
    focus = "";
    card.hidden = true;
    mark("");
    for (const button of canvas.querySelectorAll('[aria-pressed="true"]:not([data-view])')) button.setAttribute("aria-pressed", "false");
    drawRadial(true);
  }
  canvas.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const chosen = event.target.closest<HTMLElement>("[data-view]")?.dataset.view;
    if (chosen === "flow" || chosen === "radial") {
      view = chosen;
      flow.hidden = view !== "flow";
      radial.hidden = view !== "radial";
      for (const button of canvas.querySelectorAll<HTMLElement>("[data-view]")) button.setAttribute("aria-pressed", String(button.dataset.view === view));
      drawRadial();
      return;
    }
    if (event.target.closest("[data-home]")) return clear();
    if (event.target.closest("[data-pane-close]")) { clear(); if (opener?.isConnected) opener.focus(); return; }
    const rest = event.target.closest<HTMLElement>("[data-rest]");
    if (rest) {
      const item = current.byId.get(focus);
      pane.select("rest~", true, item && rest.dataset.rest === "left"
        ? `<article class="detail"><h3 class="detail-title">Everything ${esc(item.ref)} ${esc(item.title)} depends on</h3><ul class="rels stack-list">${item.waits.map((wait) => waitRow(wait, current)).join("")}</ul></article>`
        : `<article class="detail"><h3 class="detail-title">More work</h3><p class="detail-activity">The radial view shows the most pressing items of each kind. Flow, Board and List show all of them.</p></article>`);
      return;
    }
    const target = event.target.closest<HTMLElement>("[data-select]");
    if (!target) return;
    if (!target.closest("[data-pane]") && !target.closest("[data-ring]")) opener = target;
    const key = target.dataset.select!;
    if (key.startsWith("ask~")) {
      // A decision leads to its card in Needs you, which is already on the page.
      const ask = overview.querySelector<HTMLElement>(`[data-ask="${CSS.escape(key.slice(4))}"]`);
      mark(key);
      ask?.setAttribute("tabindex", "-1");
      ask?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      ask?.focus({ preventScroll: true });
    } else if (key.includes("~")) pane.select(key, true, specialDetail(key, graph, current));
  });
  portrait.onchange = () => drawRadial();
  if (focusable(focus)) pane.select(focus, false);
  drawRadial();
}

function apply() {
  if (!model) return;
  inject(model);
  counts(model);
}

async function read() {
  try {
    const response = await fetch(config!.scope + "/view", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const payload = response.ok ? await response.json() as PrivateView : undefined;
    if (payload?.report) {
      const next = [payload.state, payload.revision, payload.report.observedAt].join("|");
      if (next !== signature) {
        signature = next;
        model = buildModel(payload as PrivateView & { report: FactoryReport });
        for (const node of overview.querySelectorAll("[data-e]")) node.remove();
      }
      apply();
    }
  } catch { /* The product's own status line reports a failed read. */ }
  window.setTimeout(read, 15_000);
}

if (config) {
  document.documentElement.classList.add("lab-e");
  // The product redraws Overview and its counts on its own schedule. Put the additions back when it does.
  new MutationObserver(apply).observe(overview, { childList: true });
  for (const id of ["overview", "decision-count", "other-workstream-attention"]) {
    const node = document.getElementById(id);
    if (node) new MutationObserver(apply).observe(node, { childList: true, characterData: true, subtree: true });
  }
  document.addEventListener("click", async (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-copy]") : null;
    if (!button) return;
    const original = button.textContent;
    try {
      await navigator.clipboard.writeText(button.dataset.copy ?? "");
      button.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(button.previousElementSibling!);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      button.textContent = "Selected";
    }
    document.getElementById("announce")!.textContent = "Reply ready to paste: " + button.dataset.copy;
    window.setTimeout(() => { button.textContent = original; }, 2000);
  });
  void read();
}
