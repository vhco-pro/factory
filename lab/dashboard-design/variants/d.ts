// D. Desk: the combined design. Decisions in full and first, the counts as links
// and the history rail come from the Brief. The Flow map comes from the Flow and
// is the default canvas. The radial canvas comes from the Rings and is a second
// view of the same data: a selection made in one is the selection in the other.
// The inspector that groups relationships by meaning, with the evidence on
// each, also comes from the Rings.
import { buildGraph, graphHtml, legendHtml, wireGraph } from "../graph";
import { itemRing, ringHtml, ringLines, streamRing } from "../radial";
import { esc, historyList, icon, inspector, mount, reference, waitRow, type Model } from "../shared";
import { decisions, tally } from "./a";
import { specialDetail, tray } from "./c";

function render(model: Model, root: HTMLElement) {
  const graph = buildGraph(model);
  const chained = [...graph.nodes.values()].filter((node) => node.type === "item" && node.item.type !== "reference").length;
  root.innerHTML = `<div class="desk">
    ${tally(model, (name) => name === "you" ? "#you" : name === "blocked" ? "#chains" : "#rest")}
    <div class="desk-grid">
      <div class="desk-main">
        <section id="you" aria-labelledby="you-title" tabindex="-1">
          <h2 id="you-title">Needs you<span class="count">${Math.max(model.asks.length, model.groups.you.length)}</span></h2>
          <div class="stack">${decisions(model)}</div>
        </section>
        <section class="canvas" id="chains" aria-labelledby="chains-title" tabindex="-1">
          <div class="canvas-bar">
            <h2 id="chains-title">What waits on what<span class="count">${chained}</span></h2>
            <div class="view-switch" role="group" aria-label="Canvas view">
              <button type="button" data-view="flow" data-key="view-flow" aria-pressed="true">Flow</button>
              <button type="button" data-view="radial" data-key="view-radial" aria-pressed="false">Radial</button>
            </div>
          </div>
          <div data-flow>
            ${graph.nodes.size ? `<p class="hint"><span class="hint-wide">Read left to right.</span><span class="hint-narrow">Read top to bottom.</span> Each arrow runs from what must happen first to what it unblocks. Select a box for its status, evidence and next step.</p>
            ${graphHtml(graph)}` : `<p class="calm">${icon("done")}No work item waits on a decision or on other work.</p>`}
          </div>
          <div data-radial hidden>
            <p class="hint">One item in the middle: decisions above, what it depends on <span class="hint-wide">to the left</span><span class="hint-narrow">next</span>, what it blocks <span class="hint-wide">to the right</span><span class="hint-narrow">under it</span>, its sessions and runs below. Select a neighbour to move there.</p>
            <p class="crumb" data-crumb></p>
            <div data-ring-host></div>
            <div data-legend></div>
          </div>
        </section>
        <section class="solo-section" id="rest" aria-labelledby="rest-title" tabindex="-1">
          <h2 id="rest-title">Waiting on nothing</h2>${tray(model, graph)}
          ${model.archived.length ? `<p class="quiet archived">${model.archived.length} archived: ${model.archived.map(({ title }) => esc(title)).join(", ")}</p>` : ""}
        </section>
      </div>
      <aside class="desk-rail">
        <section class="rail-card pane-card" aria-label="Inspector" data-pane-card hidden>
          <div class="pane-bar"><h2>Inspector</h2><button type="button" class="btn" data-pane-close>Close</button></div><div data-pane></div></section>
        <section class="rail-card" aria-labelledby="history-title"><h2 id="history-title">History</h2>${historyList(model, 6)}</section>
      </aside>
    </div>
  </div>`;
  const mark = wireGraph(root, graph);
  const card = root.querySelector<HTMLElement>("[data-pane-card]")!;
  const flow = root.querySelector<HTMLElement>("[data-flow]")!;
  const radial = root.querySelector<HTMLElement>("[data-radial]")!;
  const host = root.querySelector<HTMLElement>("[data-ring-host]")!;
  const portrait = window.matchMedia("(max-width: 47.99rem)");
  const focusable = (id: string) => model.byId.has(id) && model.byId.get(id)!.type !== "reference";
  // The one selection both canvases share. Empty means the workstream itself.
  let focus = "";
  let opener: HTMLElement | null = null;

  function drawRadial(moveFocus = false) {
    if (radial.hidden) return;
    const item = focusable(focus) ? model.byId.get(focus)! : undefined;
    const ring = item ? itemRing(item, model, portrait.matches ? 2 : 5) : streamRing(model, portrait.matches ? 2 : 4);
    host.innerHTML = ringHtml(ring, portrait.matches, focusable);
    radial.querySelector("[data-legend]")!.innerHTML = legendHtml(ringLines(ring));
    radial.querySelector("[data-crumb]")!.innerHTML = item
      ? `<button type="button" class="btn" data-home data-key="home">${icon("back")}${esc(model.report.source)}</button><span>${reference(item)} ${esc(item.title)}</span>`
      : `<span>${esc(model.report.source)}</span>`;
    if (moveFocus) host.querySelector<HTMLElement>("[data-ring]")?.focus({ preventScroll: true });
    document.getElementById("announce")!.textContent = "Radial view centred on " + (item ? item.title : model.report.source);
  }
  const pane = inspector(root, model, "(min-width: 72rem)", (id) => {
    mark(id);
    card.hidden = false;
    if (focusable(id) && id !== focus) { focus = id; drawRadial(true); }
  });
  function clear() {
    focus = "";
    card.hidden = true;
    mark("");
    for (const button of root.querySelectorAll('[aria-pressed="true"]:not([data-view])')) button.setAttribute("aria-pressed", "false");
    drawRadial(true);
  }
  root.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const view = event.target.closest<HTMLElement>("[data-view]")?.dataset.view;
    if (view) {
      flow.hidden = view !== "flow";
      radial.hidden = view !== "radial";
      for (const button of root.querySelectorAll<HTMLElement>("[data-view]")) button.setAttribute("aria-pressed", String(button.dataset.view === view));
      drawRadial();
      return;
    }
    if (event.target.closest("[data-home]")) return clear();
    if (event.target.closest("[data-pane-close]")) { clear(); if (opener?.isConnected) opener.focus(); return; }
    const rest = event.target.closest<HTMLElement>("[data-rest]");
    if (rest) {
      const item = model.byId.get(focus);
      pane.select("rest~", true, item && rest.dataset.rest === "left"
        ? `<article class="detail"><h3 class="detail-title">Everything ${esc(item.ref)} ${esc(item.title)} depends on</h3><ul class="rels stack-list">${item.waits.map((wait) => waitRow(wait, model)).join("")}</ul></article>`
        : `<article class="detail"><h3 class="detail-title">More work</h3><p class="detail-activity">The radial view shows the most pressing items of each kind. Flow and the lists under it show all of them.</p></article>`);
      return;
    }
    const target = event.target.closest<HTMLElement>("[data-select]");
    if (!target) return;
    if (!target.closest("[data-pane]") && !target.closest("[data-ring]")) opener = target;
    const key = target.dataset.select!;
    if (key.startsWith("ask~")) {
      // A decision leads to its full card above, which is already on the page.
      const ask = root.querySelector<HTMLElement>(`[data-ask="${CSS.escape(key.slice(4))}"]`);
      mark(key);
      ask?.setAttribute("tabindex", "-1");
      ask?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      ask?.focus({ preventScroll: true });
    } else if (key.includes("~")) pane.select(key, true, specialDetail(key, graph, model));
  });
  portrait.onchange = () => drawRadial();
}

const bone = (name: string) => `<div class="bone bone-${name}"></div>`;
if (document.documentElement.dataset.variant === "d") mount({
  render,
  skeleton: `<div class="desk">${bone("s")}<div class="desk-grid"><div class="desk-main">${bone("l")}${bone("l")}${bone("m")}</div><div class="desk-rail">${bone("l")}</div></div></div>`,
});
