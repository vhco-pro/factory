// B. Rings: Factory's radial Canvas, reworked, with a persistent inspector.
import { itemRing, ringHtml, streamRing, type Ring } from "../radial";
import { askCard, badge, esc, groups, historyList, icon, inspector, kinds, mount, reference, waitRow, type Group, type Model } from "../shared";
import { strip } from "./a";

function render(model: Model, root: HTMLElement) {
  let focus = "";
  root.innerHTML = `<div class="rings">
    <div class="rings-grid">
      <section class="canvas" aria-labelledby="canvas-title">
        <div class="canvas-bar"><h2 id="canvas-title" tabindex="-1">Canvas</h2><p class="crumb" data-crumb></p></div>
        ${strip(model)}
        <div data-canvas></div>
        <ul class="legend" aria-label="Line styles">${[["blocked", "Blocking"], ["conflict", "Sources disagree"], ["base-available", "Base available"], ["unverified", "Unverified"], ["satisfied", "Satisfied"]]
          .map(([line, label]) => `<li><svg class="legend-line" viewBox="0 0 34 8" aria-hidden="true"><path class="edge edge-${line}" d="M1 4H33"/></svg>${label}</li>`).join("")}</ul>
      </section>
      <aside class="pane" aria-label="Inspector" data-pane></aside>
    </div>
    <section class="rings-list" aria-labelledby="list-title"><h2 id="list-title">All work</h2><div class="list-columns">${(Object.keys(groups) as Group[]).map((group) =>
      `<div class="list-group k-${group}"><h3>${icon(kinds[group].icon)}${groups[group]}<span class="count">${model.groups[group].length}</span></h3>${model.groups[group].length
        ? `<ul>${model.groups[group].map((item) => `<li><button type="button" class="list-row" data-select="${esc(item.id)}" data-focus="${esc(item.id)}" data-key="list-${esc(item.id)}" aria-pressed="false">${reference(item)}<span>${esc(item.title)}</span></button></li>`).join("")}</ul>`
        : '<p class="quiet">None</p>'}</div>`).join("")}</div></section>
    <section class="rings-history" aria-labelledby="history-title"><h2 id="history-title">History</h2><div class="history-columns">${historyList(model, 9)}</div></section>
  </div>`;
  const canvas = root.querySelector<HTMLElement>("[data-canvas]")!;
  const crumb = root.querySelector<HTMLElement>("[data-crumb]")!;
  const portrait = window.matchMedia("(max-width: 47.99rem)");
  const pane = inspector(root, model, "(min-width: 72rem)");
  let ring: Ring;
  const overview = () => `<article class="detail"><p class="detail-top">${icon("stream")}<span>Workstream</span></p><h3 class="detail-title">${esc(model.report.source)}</h3>
    ${model.asks.length ? `<section class="rel-group"><h4>Decisions<span class="count">${model.asks.length}</span></h4>${model.asks.map((ask) => askCard(ask, model, "h4")).join("")}</section>` : ""}
    <section class="rel-group"><h4>Blocked<span class="count">${model.groups.blocked.length}</span></h4><ul class="rels">${model.groups.blocked.map((item) =>
      `<li class="rel k-${item.kind}"><button type="button" class="rel-line rel-button" data-select="${esc(item.id)}" data-focus="${esc(item.id)}">${icon(kinds[item.kind].icon)}<span class="rel-title">${reference(item)} ${esc(item.title)}</span><span class="rel-state">${kinds[item.kind].label}</span></button></li>`).join("") || '<li class="quiet">Nothing is blocked.</li>'}</ul></section></article>`;
  function draw(user: boolean) {
    const item = model.byId.get(focus);
    const limit = portrait.matches ? 2 : 5;
    ring = item ? itemRing(item, model, limit) : streamRing(model, portrait.matches ? 2 : 4);
    canvas.innerHTML = ringHtml(ring, portrait.matches, (id) => model.byId.has(id) && model.byId.get(id)!.type !== "reference");
    crumb.innerHTML = item ? `<button type="button" class="btn" data-home data-key="home">${icon("back")}${esc(model.report.source)}</button><span>${reference(item)} ${esc(item.title)}</span>` : `<span>${esc(model.report.source)}</span>`;
    if (item) pane.select(item.id, user);
    else pane.select("", false, overview());
    if (user) root.querySelector<HTMLElement>(item ? "[data-home]" : "#canvas-title")?.focus({ preventScroll: true });
  }
  root.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const rest = event.target.closest<HTMLElement>("[data-rest]");
    if (rest) {
      const item = model.byId.get(focus);
      const side = rest.dataset.rest;
      const rows = item && side === "left" ? `<ul class="rels">${item.waits.map((wait) => waitRow(wait, model)).join("")}</ul>` : "";
      pane.select("rest~", true, rows ? `<article class="detail"><h3 class="detail-title">Everything ${esc(item!.ref)} depends on</h3>${rows}</article>`
        : `<article class="detail"><h3 class="detail-title">More</h3><p class="detail-activity">The full list is under All work below the canvas.</p></article>`);
      return;
    }
    if (event.target.closest("[data-home]")) { focus = ""; draw(true); return; }
    const key = event.target.closest<HTMLElement>('[data-select^="ask~"]')?.dataset.select;
    const ask = key && model.asks.find(({ id }) => "ask~" + id === key);
    if (ask) { pane.select(key, true, askCard(ask, model)); return; }
    const target = event.target.closest<HTMLElement>("[data-focus]")?.dataset.focus;
    if (target && target !== focus) { focus = target; draw(true); }
  });
  const sheet = document.getElementById("sheet")!;
  sheet.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-select]")?.dataset.select : undefined;
    if (target && model.byId.has(target) && model.byId.get(target)!.type !== "reference") { focus = target; draw(false); }
  });
  portrait.onchange = () => draw(false);
  draw(false);
}

const bone = (name: string) => `<div class="bone bone-${name}"></div>`;
if (document.documentElement.dataset.variant === "b") mount({
  render,
  skeleton: `<div class="rings"><div class="rings-grid">${bone("xl")}<div class="pane">${bone("xl")}</div></div>${bone("m")}</div>`,
});
