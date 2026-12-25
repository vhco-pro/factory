// E3. The shipped dashboard with the owner's chosen set of additions. Overview:
// the full decision cards in Needs you, one line to the Canvas, and the last
// three history entries. Canvas: the shipped radial canvas exactly as it is,
// with the Flow map added as a third view beside Graph and List. Runs: the
// full timeline. Every styling and count fix is kept.
import { buildGraph, graphHtml, wireGraph } from "../graph";
import { injectRuns, overview, overviewExtras, start } from "../overlay";
import { askCard, type Model } from "../shared";

const canvasPage = document.getElementById("cockpit-canvas")!;
let flowOn = false;
let mark: (key: string) => void = () => {};

function injectOverview(current: Model) {
  const inbox = overview.querySelector(".overview-card.inbox");
  const columns = overview.querySelector(".overview-columns");
  const next = overview.querySelector(".next-steps");
  if (!inbox || !columns || !next || overview.querySelector("[data-e]")) return;
  inbox.insertAdjacentHTML("beforeend", `<div class="e-decisions" data-e>${current.asks.length
    ? current.asks.map((ask) => askCard(ask, current, "h3")).join("")
    : '<p class="cockpit-empty">Nothing needs you right now.</p>'}</div>`);
  overviewExtras(current, columns, next);
}

/** The key of the Flow box for what the shipped canvas has selected, which it keeps in the address. */
function selected(current: Model) {
  const id = decodeURIComponent(location.hash.match(/^#canvas\/(.+)$/)?.[1] ?? "");
  if (id.startsWith("question:")) return "ask~q-" + id.slice(9);
  return current.byId.has(id) ? id : "";
}

function showFlow(on: boolean) {
  flowOn = on;
  canvasPage.classList.toggle("e-flow", on);
  const own = canvasPage.querySelector("[data-e-flow]");
  // Write an attribute only when it changes: the observer below reacts to every write.
  if (own && own.getAttribute("aria-pressed") !== String(on)) own.setAttribute("aria-pressed", String(on));
  // The product marks Graph or List as pressed on every draw. While Flow shows, neither is.
  if (on) for (const button of canvasPage.querySelectorAll('[data-canvas-action="graph"], [data-canvas-action="list"]')) {
    if (button.getAttribute("aria-pressed") !== "false") button.setAttribute("aria-pressed", "false");
  }
}

function injectCanvas(current: Model) {
  const body = canvasPage.querySelector(".explorer-body");
  const graphButton = canvasPage.querySelector<HTMLElement>('[data-canvas-action="graph"]');
  if (!body || !graphButton) return;
  if (!canvasPage.querySelector("[data-e-flow]")) {
    // The Flow button is a copy of the product's own Graph button, in the same group.
    const button = graphButton.cloneNode(true) as HTMLElement;
    button.removeAttribute("data-canvas-action");
    button.dataset.eFlow = "";
    button.setAttribute("aria-label", "Flow");
    button.title = "Flow: what waits on what";
    button.querySelector("use")?.setAttribute("href", "#icon-arrow");
    graphButton.parentElement!.append(button);
    button.addEventListener("click", () => { showFlow(true); mark(selected(current)); });
    graphButton.parentElement!.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("[data-canvas-action]")) showFlow(false);
    });
    new MutationObserver(() => { if (flowOn) showFlow(true); }).observe(graphButton.parentElement!, { attributes: true, subtree: true, attributeFilter: ["aria-pressed"] });
  }
  if (body.querySelector("[data-e]")) return;
  const graph = buildGraph(current);
  body.insertAdjacentHTML("beforeend", `<div class="e-flow-map" data-e>${graph.nodes.size
    ? `<p class="hint"><span class="hint-wide">Read left to right.</span><span class="hint-narrow">Read top to bottom.</span> Each arrow runs from what must happen first to what it unblocks. Select a box to open it in the inspector.</p>${graphHtml(graph)}`
    : '<p class="cockpit-empty">No work item waits on a decision or on other work.</p>'}</div>`);
  const map = body.querySelector<HTMLElement>(".e-flow-map")!;
  mark = wireGraph(map, graph);
  map.addEventListener("click", (event) => {
    const key = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-select]")?.dataset.select : undefined;
    if (!key) return;
    // Selecting a box selects the same item in the product's canvas, so its own inspector shows it.
    const node = graph.nodes.get(key);
    const id = node?.type === "ask" ? (node.ask.id.startsWith("q-") ? "question:" + node.ask.id.slice(2) : node.ask.item?.id)
      : node?.type === "stack" ? node.owner.id : key;
    if (!id) return;
    mark(key);
    location.hash = "#canvas/" + encodeURIComponent(id);
  });
  showFlow(flowOn);
  if (flowOn) mark(selected(current));
}

document.documentElement.classList.add("lab-e", "lab-e3");
start((current) => { injectOverview(current); injectCanvas(current); injectRuns(current); },
  () => { for (const node of document.querySelectorAll("#workstream-view [data-e]")) node.remove(); },
  ["cockpit-overview", "cockpit-canvas", "cockpit-runs"]);
