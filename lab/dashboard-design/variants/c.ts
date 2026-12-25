// C. Flow: the whole workstream as a left-to-right dependency map.
import { buildGraph, graphHtml, outsideGraph, wireGraph, type Graph } from "../graph";
import { askCard, badge, edgeStates, esc, groups, historyList, inspector, mount, reference, waitRow, type Group, type Model } from "../shared";
import { tally } from "./a";

/** Detail for the boxes that are not work items: a decision and a stack of similar prerequisites. */
export function specialDetail(key: string, graph: Graph, model: Model) {
  const node = graph.nodes.get(key);
  if (node?.type === "ask") return askCard(node.ask, model);
  if (node?.type !== "stack") return "";
  return `<article class="detail"><p class="detail-top">${badge(edgeStates[node.state].tone)}</p>
    <h3 class="detail-title">${node.waits.length} prerequisites of ${esc(node.owner.ref)} ${esc(node.owner.title)}</h3>
    <p class="detail-activity">All recorded as ${edgeStates[node.state].label.toLowerCase()}. Open one for its evidence.</p>
    <ul class="rels stack-list">${node.waits.map((wait) => waitRow(wait, model)).join("")}</ul></article>`;
}

export function tray(model: Model, graph: Graph) {
  const loose = outsideGraph(model, graph);
  return (["blocked", "running", "queued", "done"] as Group[]).map((group) => {
    const rows = loose.filter((item) => item.group === group);
    if (!rows.length) return "";
    return `<div class="solo-group"><h3>${group === "blocked" ? "Stuck on their own" : groups[group]}<span class="count">${rows.length}</span></h3>
      <ul class="solo-list">${rows.map((item) => `<li><button type="button" class="solo k-${item.kind}" id="row-${esc(item.id)}" data-select="${esc(item.id)}" data-key="solo-${esc(item.id)}" aria-pressed="false">
        ${badge(item.kind)}<span class="solo-name">${esc(item.title)}</span>${reference(item)}</button></li>`).join("")}</ul></div>`;
  }).join("") || '<p class="quiet">Every open work item is part of a chain above.</p>';
}

function render(model: Model, root: HTMLElement) {
  const graph = buildGraph(model);
  root.innerHTML = `<div class="map">
    ${tally(model, (group) => group === "you" || group === "blocked" ? "#chains" : "#solo")}
    <div class="map-grid">
      <div class="map-main">
        <section class="canvas" id="chains" aria-labelledby="chains-title" tabindex="-1">
          <h2 id="chains-title">What waits on what</h2>
          ${graph.nodes.size ? `<p class="hint"><span class="hint-wide">Read left to right.</span><span class="hint-narrow">Read top to bottom.</span> Each arrow runs from what must happen first to what it unblocks. Select a box for its detail and evidence.</p>
          ${graphHtml(graph)}` : `<p class="quiet">No work item waits on a decision or on other work.</p>`}
        </section>
        <section class="solo-section" id="solo" aria-labelledby="solo-title" tabindex="-1"><h2 id="solo-title">Waiting on nothing</h2>${tray(model, graph)}</section>
      </div>
      <aside class="map-side">
        <section class="pane" aria-label="Selected item" data-pane></section>
        <section class="map-history" aria-labelledby="history-title"><h2 id="history-title">History</h2>${historyList(model, 5)}</section>
      </aside>
    </div>
  </div>`;
  const mark = wireGraph(root, graph);
  const pane = inspector(root, model, "(min-width: 72rem)", mark);
  root.addEventListener("click", (event) => {
    const key = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-select*="~"]')?.dataset.select : undefined;
    if (key) pane.select(key, true, specialDetail(key, graph, model));
  });
  const first = model.asks.find(({ item }) => item);
  if (first) pane.select("ask~" + first.id, false, askCard(first, model));
  else pane.select((model.groups.blocked[0] ?? model.groups.running[0] ?? model.items[0]).id, false);
}

const bone = (name: string) => `<div class="bone bone-${name}"></div>`;
if (document.documentElement.dataset.variant === "c") mount({
  render,
  skeleton: `<div class="map">${bone("s")}<div class="map-grid"><div class="map-main">${bone("xl")}${bone("m")}</div><div class="map-side">${bone("l")}</div></div></div>`,
});
