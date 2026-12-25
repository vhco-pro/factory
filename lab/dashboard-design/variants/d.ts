// D. Desk: the combined design. Decisions in full and first, the counts as links
// and the history rail come from the Brief. The Flow canvas replaces a blocked
// list and comes from the Flow. The inspector that groups relationships by
// meaning, with the evidence on each, and takes over the rail when something is
// selected comes from the Rings.
import { buildGraph, graphHtml, wireGraph } from "../graph";
import { esc, historyList, icon, inspector, mount, type Model } from "../shared";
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
          <h2 id="chains-title">What waits on what<span class="count">${chained}</span></h2>
          ${graph.nodes.size ? `<p class="hint"><span class="hint-wide">Read left to right.</span><span class="hint-narrow">Read top to bottom.</span> Each arrow runs from what must happen first to what it unblocks. Select a box for its status, evidence and next step.</p>
          ${graphHtml(graph)}` : `<p class="calm">${icon("done")}No work item waits on a decision or on other work.</p>`}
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
  let opener: HTMLElement | null = null;
  const pane = inspector(root, model, "(min-width: 72rem)", (id) => { mark(id); card.hidden = false; });
  root.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-pane-close]")) {
      card.hidden = true;
      mark("");
      for (const button of root.querySelectorAll("[aria-pressed=true]")) button.setAttribute("aria-pressed", "false");
      opener?.focus();
      return;
    }
    const target = event.target.closest<HTMLElement>("[data-select]");
    if (!target) return;
    if (!target.closest("[data-pane]")) opener = target;
    const key = target.dataset.select!;
    if (key.startsWith("ask~")) {
      // A decision box leads to its full card above, which is already on the page.
      const ask = root.querySelector<HTMLElement>(`[data-ask="${CSS.escape(key.slice(4))}"]`);
      mark(key);
      ask?.setAttribute("tabindex", "-1");
      ask?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      ask?.focus({ preventScroll: true });
    } else if (key.includes("~")) pane.select(key, true, specialDetail(key, graph, model));
  });
}

const bone = (name: string) => `<div class="bone bone-${name}"></div>`;
if (document.documentElement.dataset.variant === "d") mount({
  render,
  skeleton: `<div class="desk">${bone("s")}<div class="desk-grid"><div class="desk-main">${bone("l")}${bone("l")}${bone("m")}</div><div class="desk-rail">${bone("l")}</div></div></div>`,
});
