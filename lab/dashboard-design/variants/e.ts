// E. The shipped dashboard, kept, with the lab's improvements all on Overview:
// decisions with every reply, History, and the Flow map with the radial canvas
// as its second view. Kept for comparison with E2, which spreads the same
// additions over the shipped pages. e.css holds the spacing and list fixes.
import { mountCanvas, overview, start } from "../overlay";
import { askCard, historyList, icon, type Model } from "../shared";

function inject(current: Model) {
  const columns = overview.querySelector(".overview-columns");
  const inbox = overview.querySelector(".overview-card.inbox");
  const next = overview.querySelector(".next-steps");
  if (!columns || !inbox || !next || overview.querySelector("[data-e]")) return;
  // Decisions go into the product's own Needs you card, in place of its three-line list.
  inbox.insertAdjacentHTML("beforeend", `<div class="e-decisions" data-e>${current.asks.length
    ? current.asks.map((ask) => askCard(ask, current, "h3")).join("")
    : '<p class="cockpit-empty">Nothing needs you right now.</p>'}</div>`);
  columns.insertAdjacentHTML("beforeend", `<section class="panel overview-card e-history" data-e aria-labelledby="e-history-title">
    <div class="overview-heading"><h2 id="e-history-title">${icon("clock")} History</h2><a href="#runs">Open runs ${icon("arrow")}</a></div>
    <div class="e-body">${historyList(current, 5, "h3")}</div></section>`);
  mountCanvas(next, "afterend", current, `<a href="#canvas">Open Canvas ${icon("arrow")}</a>`);
}

document.documentElement.classList.add("lab-e", "lab-e1");
start(inject, () => { for (const node of overview.querySelectorAll("[data-e]")) node.remove(); }, ["cockpit-overview"]);
