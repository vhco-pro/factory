// Shared by the two variants that run on the shipped dashboard (E and E2): the
// read loop, the corrected counts, and the card that holds the Flow map with
// the radial canvas as its second view.
import { buildGraph, graphHtml, legendHtml, wireGraph } from "./graph";
import { itemRing, ringHtml, ringLines, streamRing } from "./radial";
import { canvasLabel } from "../../src/canvas-model";
import { askCard, buildModel, esc, historyList, icon, inspector, reference, waitRow, type Model } from "./shared";
import type { FactoryReport, PrivateView } from "../../src/view";
import { specialDetail } from "./variants/c";

export const overview = document.getElementById("cockpit-overview")!;
// What the owner has open survives the product's own redraw.
export const state: { view: "flow" | "radial"; focus: string } = { view: "flow", focus: "" };

/** The counts the page shows, from this workstream's report alone. The dashboard is per workstream. */
export function counts(current: Model) {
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

/** Adds the card with both canvases at `position` of `anchor`. `link` is the heading link, if the card is not on the Canvas page itself. */
export function mountCanvas(anchor: Element, position: InsertPosition, current: Model, link = "") {
  const graph = buildGraph(current);
  const { focus: initial } = state;
  anchor.insertAdjacentHTML(position, `<section class="panel overview-card e-canvas" data-e aria-labelledby="e-canvas-title">
    <div class="overview-heading"><h2 id="e-canvas-title">${icon("stream")} What waits on what</h2>
      <div class="view-switch" role="group" aria-label="Canvas view">
        <button type="button" data-view="flow" aria-pressed="${state.view === "flow"}">Flow</button>
        <button type="button" data-view="radial" aria-pressed="${state.view === "radial"}">Radial</button>
      </div>${link}</div>
    <div class="e-canvas-grid">
      <div class="e-body">
        <div data-flow ${state.view === "flow" ? "" : "hidden"}>${graph.nodes.size
          ? `<p class="hint"><span class="hint-wide">Read left to right.</span><span class="hint-narrow">Read top to bottom.</span> Each arrow runs from what must happen first to what it unblocks.</p>${graphHtml(graph)}`
          : '<p class="cockpit-empty">No work item waits on a decision or on other work.</p>'}</div>
        <div data-radial ${state.view === "radial" ? "" : "hidden"}>
          <p class="hint">One item in the middle: decisions above, what it depends on <span class="hint-wide">to the left</span><span class="hint-narrow">next</span>, what it blocks <span class="hint-wide">to the right</span><span class="hint-narrow">under it</span>, its sessions and runs below.</p>
          <p class="crumb" data-crumb></p><div data-ring-host></div><div data-legend></div>
        </div>
      </div>
      <aside class="e-pane" aria-label="Inspector" data-pane-card hidden>
        <div class="pane-bar"><h3>Inspector</h3><button type="button" class="btn" data-pane-close>Close</button></div><div data-pane></div></aside>
    </div></section>`);
  const canvas = anchor.parentElement!.querySelector<HTMLElement>(".e-canvas") ?? anchor.querySelector<HTMLElement>(".e-canvas")!;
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
    const item = focusable(state.focus) ? current.byId.get(state.focus)! : undefined;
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
    if (focusable(id) && id !== state.focus) { state.focus = id; drawRadial(true); }
  });
  function clear() {
    state.focus = "";
    card.hidden = true;
    mark("");
    for (const button of canvas.querySelectorAll('[aria-pressed="true"]:not([data-view])')) button.setAttribute("aria-pressed", "false");
    drawRadial(true);
  }
  canvas.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const chosen = event.target.closest<HTMLElement>("[data-view]")?.dataset.view;
    if (chosen === "flow" || chosen === "radial") {
      state.view = chosen;
      flow.hidden = state.view !== "flow";
      radial.hidden = state.view !== "radial";
      for (const button of canvas.querySelectorAll<HTMLElement>("[data-view]")) button.setAttribute("aria-pressed", String(button.dataset.view === state.view));
      drawRadial();
      return;
    }
    if (event.target.closest("[data-home]")) return clear();
    if (event.target.closest("[data-pane-close]")) { clear(); if (opener?.isConnected) opener.focus(); return; }
    const rest = event.target.closest<HTMLElement>("[data-rest]");
    if (rest) {
      const item = current.byId.get(state.focus);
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
      const ask = document.querySelector<HTMLElement>(`[data-ask="${CSS.escape(key.slice(4))}"]`);
      mark(key);
      if (!ask) {
        // On a page without the decision cards, the decision opens in the inspector instead.
        const found = current.asks.find(({ id }) => "ask~" + id === key);
        if (found) pane.select(key, true, askCard(found, current));
        return;
      }
      ask.setAttribute("tabindex", "-1");
      ask?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      ask?.focus({ preventScroll: true });
    } else if (key.includes("~")) pane.select(key, true, specialDetail(key, graph, current));
  });
  portrait.onchange = () => drawRadial();
  if (initial && focusable(initial)) pane.select(initial, false);
  drawRadial();
  return {
    /** Selects an item from outside, such as a link to one item. On a narrow screen that opens its detail. */
    select(id: string) { if (focusable(id)) pane.select(id, true); },
  };
}

/** Starts the read loop. `apply` runs after every read and whenever the product redraws one of `watch`. */
export function start(apply: (current: Model) => void, clear: () => void, watch: string[]) {
  const config = (window as unknown as { workstreamHub?: { scope: string } }).workstreamHub;
  if (!config) return;
  document.body.insertAdjacentHTML("beforeend", `<dialog id="sheet" class="sheet" aria-label="Details"><div class="sheet-bar"><button type="button" class="btn" data-close>Close</button></div><div data-sheet-body></div></dialog>
    <p class="sr" id="announce" role="status"></p>`);
  let model: Model | undefined;
  let signature = "";
  const run = () => { if (model) { apply(model); counts(model); } };
  async function read() {
    try {
      const response = await fetch(config!.scope + "/view", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      const payload = response.ok ? await response.json() as PrivateView : undefined;
      if (payload?.report) {
        const next = [payload.state, payload.revision, payload.report.observedAt].join("|");
        if (next !== signature) {
          signature = next;
          model = buildModel(payload as PrivateView & { report: FactoryReport });
          clear();
        }
        run();
      }
    } catch { /* The product's own status line reports a failed read. */ }
    window.setTimeout(read, 15_000);
  }
  // The product redraws its views and counts on its own schedule. Put the additions back when it does.
  for (const id of [...watch, "overview", "decision-count", "other-workstream-attention"]) {
    const node = document.getElementById(id);
    if (node) new MutationObserver(run).observe(node, { childList: true, ...(watch.includes(id) ? {} : { characterData: true, subtree: true }) });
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

/** Overview's two light additions: one line to the Canvas page, and the last three history entries. */
export function overviewExtras(current: Model, columns: Element, next: Element) {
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

const runsPage = document.getElementById("cockpit-runs")!;
/** Runs is where the shipped navigation keeps history, so the full timeline goes there. */
export function injectRuns(current: Model) {
  if (runsPage.querySelector("[data-e]") || !runsPage.querySelector(".cockpit-view-header")) return;
  runsPage.querySelector(".cockpit-view-header")!.insertAdjacentHTML("afterend", `<section class="panel overview-card e-history" data-e aria-labelledby="e-history-title">
    <div class="overview-heading"><h2 id="e-history-title">${icon("clock")} Timeline</h2><span class="e-row-for">Runs, deliveries and decisions together</span></div>
    <div class="e-body">${historyList(current, 12, "h3")}</div></section>`);
}

