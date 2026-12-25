// A. Brief: a reading page in the order the owner asks the questions.
import { ago, askCard, badge, edgeStates, esc, groups, historyList, icon, kinds, meta, mount, reference, waitGroups, type Group, type Item, type Model } from "../shared";

export function strip(model: Model) {
  let x = 0;
  const total = Math.max(1, model.total);
  const parts = (Object.keys(groups) as Group[]).map((group) => {
    const width = model.groups[group].length / total * 100;
    const part = width ? `<rect class="strip-${group}" x="${x + 0.3}" y="0" width="${Math.max(0, width - 0.6)}" height="6" rx="1.2"/>` : "";
    x += width;
    return part;
  }).join("");
  const text = (Object.keys(groups) as Group[]).map((group) => model.groups[group].length + " " + groups[group].toLowerCase()).join(", ");
  return `<svg class="strip" viewBox="0 0 100 6" preserveAspectRatio="none" role="img" aria-label="${model.total} work items: ${text}">${parts}</svg>`;
}

export function tally(model: Model, href: (group: Group) => string) {
  return `<nav class="tally" aria-label="At a glance"><ul>${(Object.keys(groups) as Group[]).map((group) => {
    const count = group === "you" ? Math.max(model.asks.length, model.groups.you.length) : model.groups[group].length;
    return `<li><a class="tally-cell k-${group}${count ? "" : " is-zero"}" href="${href(group)}" data-key="tally-${group}">
      <span class="tally-count">${count}</span><span class="tally-label">${icon(kinds[group].icon)}${groups[group]}</span></a></li>`;
  }).join("")}</ul></nav>`;
}

export function decisions(model: Model, heading = "h3") {
  const waiting = model.groups.you.filter(({ asks }) => !asks.length);
  return model.asks.map((ask) => askCard(ask, model, heading)).join("")
    + waiting.map((item) => `<article class="row k-you" id="row-${esc(item.id)}"><p class="row-top">${badge(item.kind)}${reference(item)}</p>
      <${heading}>${esc(item.title)}</${heading}><p class="row-activity">${esc(item.activity)}</p>
      ${item.owner ? `<p class="row-next"><strong>From you.</strong> ${esc(item.owner)}</p>` : ""}</article>`).join("")
    || `<p class="calm">${icon("done")}Nothing needs you right now.</p>`;
}

/** The chain in one line: what this waits on, most pressing first, each with its recorded state. */
export function chainLine(item: Item) {
  const order = ["blocked", "conflict", "text", "base-available", "unverified", "satisfied"];
  const waits = item.waits.toSorted((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  if (!waits.length) return "";
  const chip = (wait: (typeof waits)[number]) => {
    const state = edgeStates[wait.state];
    const body = `${icon(state.icon)}<span>${wait.item?.ref ? esc(wait.item.ref) + " " : ""}${esc(wait.label)}</span><span class="chip-state">${state.label}</span>`;
    return wait.item && wait.item.type !== "reference" ? `<a class="chip k-${state.tone}" href="#row-${esc(wait.item.id)}" data-select="${esc(wait.item.id)}">${body}</a>` : `<span class="chip k-${state.tone}">${body}</span>`;
  };
  const shown = waits.slice(0, 4);
  const rest = waits.length - shown.length;
  return `<p class="row-waits"><span class="row-label">Waits on</span><span class="chips">${shown.map(chip).join("")}${rest ? `<span class="chip k-unknown">${rest} more</span>` : ""}</span></p>`;
}

function blockedRow(item: Item, model: Model) {
  return `<article class="row k-${item.kind}" id="row-${esc(item.id)}" tabindex="-1">
    <p class="row-top">${badge(item.kind)}${reference(item)}</p>
    <h3>${esc(item.title)}</h3>
    ${item.activity ? `<p class="row-activity">${esc(item.activity)}</p>` : ""}
    ${chainLine(item)}
    ${item.unblocks.length ? `<p class="row-next"><strong>Blocks.</strong> ${item.unblocks.map((next) => esc(next.ref + " " + next.title)).join(", ")}</p>` : ""}
    ${item.next ? `<p class="row-next"><strong>Then.</strong> ${esc(item.next)}</p>` : ""}
    ${meta(item, model.now)}
    ${item.waits.some(({ edge }) => edge) ? `<details class="more" data-keep="evidence-${esc(item.id)}"><summary>Evidence for each dependency</summary>${waitGroups(item, model)}</details>` : ""}
  </article>`;
}

const line = (item: Item, model: Model) => `<article class="line" id="row-${esc(item.id)}" tabindex="-1">
    <h3>${reference(item)} ${esc(item.title)}</h3>
    ${item.activity ? `<p class="row-activity">${esc(item.activity)}</p>` : ""}
    ${chainLine(item)}
    ${item.next ? `<p class="row-next"><strong>Next.</strong> ${esc(item.next)}</p>` : ""}
    ${meta(item, model.now)}
  </article>`;

export function finished(model: Model, heading = "h2") {
  const done = model.groups.done.map((item) => `<li id="row-${esc(item.id)}">${icon("done")}<span>${reference(item)} ${esc(item.title)}</span>
    ${item.checkedAt ? `<span class="quiet">${ago(item.checkedAt, model.now)}</span>` : ""}</li>`).join("");
  return `<details class="finished" data-keep="done"><summary><${heading} id="done-title">Finished<span class="count">${model.groups.done.length} of ${model.total}</span></${heading}></summary>
    ${done ? `<ul class="done-list">${done}</ul>` : '<p class="calm">Nothing has finished yet.</p>'}
    ${model.archived.length ? `<p class="quiet">${model.archived.length} archived: ${model.archived.map(({ title }) => esc(title)).join(", ")}</p>` : ""}</details>`;
}

function render(model: Model, root: HTMLElement) {
  const { groups: g } = model;
  const section = (group: Group, body: string, empty: string) => `<section id="${group}" aria-labelledby="${group}-title" tabindex="-1">
    <h2 id="${group}-title">${groups[group]}<span class="count">${group === "you" ? Math.max(model.asks.length, g.you.length) : g[group].length}</span></h2>
    ${body || `<p class="calm">${empty}</p>`}</section>`;
  root.innerHTML = `<div class="brief">
    <div class="brief-main">
      ${tally(model, (group) => "#" + group)}
      ${section("you", `<div class="stack">${decisions(model)}</div>`, "")}
      ${section("blocked", g.blocked.map((item) => blockedRow(item, model)).join(""), "Nothing is blocked.")}
      ${section("running", g.running.map((item) => line(item, model)).join(""), "Nothing is running.")}
      ${section("queued", g.queued.map((item) => line(item, model)).join(""), "The queue is empty.")}
      <section id="done" aria-labelledby="done-title" tabindex="-1">${finished(model)}</section>
    </div>
    <aside class="brief-rail" aria-label="Progress and history">
      <section class="rail-card"><h2>Progress</h2><p class="progress-figure"><strong>${g.done.length}</strong> of ${model.total} finished</p>${strip(model)}</section>
      <section class="rail-card"><h2>History</h2>${historyList(model, 6)}</section>
    </aside>
  </div>`;
  root.onclick = (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a.chip") : null;
    const target = link && document.getElementById(link.hash.slice(1));
    if (!target) return;
    event.preventDefault();
    target.closest("details")?.setAttribute("open", "");
    target.scrollIntoView({ block: "center" });
    target.focus({ preventScroll: true });
  };
}

const bone = (height: string) => `<div class="bone bone-${height}"></div>`;
if (document.documentElement.dataset.variant === "a") mount({
  render,
  skeleton: `<div class="brief"><div class="brief-main">${bone("s")}${bone("l")}${bone("l")}${bone("m")}</div><div class="brief-rail">${bone("m")}${bone("l")}</div></div>`,
});
