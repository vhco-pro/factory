import { canvasLabel, canvasNeighborhood, canvasRelationships, type CanvasEdge, type CanvasGraph, type CanvasNode } from "./canvas-model";
import { facets, matchesFilters, readFilters, type Filters } from "./filters";
import { cameraAt, centered, mapBounds, placeRelationshipLabel, relationshipCurve, ringPoint, zoomAt, type Camera, type Point } from "./canvas-layout";

const escape = (value: string) => value.replace(/[&<>"']/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const name = (node: CanvasNode) => canvasLabel(node.title) || node.title;
const title = (node: CanvasNode) => escape(name(node));
const reference = (node: CanvasNode) => node.target?.match(/\/(issues|pull)\/([1-9]\d*)$/u);
const edgeState = { blocked: "Blocking", "base-available": "Base available", satisfied: "Satisfied",
  unverified: "Status unverified", conflict: "Conflicting records" };
const nodeState: Record<string, string> = { "awaiting-owner": "Awaiting owner", done: "Finished", active: "In progress",
  open: "Open decision", workstream: "Workstream", reference: "Referenced work item", unknown: "Status unknown",
  queued: "Queued", blocked: "Blocked", recorded: "Recorded", cancelled: "Cancelled" };
const relation = (edge: CanvasEdge, focus: string) => edge.kind === "depends-on" ? edge.from === focus ? "Depends on" :
  edge.state === "blocked" ? "Blocks" : "Prerequisite for" : edge.kind === "decision-for" ? edge.from === focus ? "Decision for" : "Decision" :
  edge.kind === "run-for" ? edge.from === focus ? "Run for" : "Run" :
  edge.kind === "session-for" ? edge.from === focus ? "Tracks" : "Session for" : edge.from === focus ? "Belongs to" : "Work item";
const link = (label: string, href: string) => `<a href="${escape(href)}" target="_blank" rel="noreferrer">${label}</a>`;
const mobileWidth = "(max-width: 959px)";
const glyph = (type: string) => `<svg class="explorer-glyph" aria-hidden="true"><use href="#icon-${type}"></use></svg>`;
const actionIcon = (action: string, label: string, icon: string, extraClass = "") =>
  `<button type="button" class="explorer-icon ${extraClass}" data-canvas-action="${action}" aria-label="${label}" title="${label}">${glyph(icon)}</button>`;
const categories: Record<string, { label: string; icon: string }> = {
  workstream: { label: "Workstream", icon: "canvas" }, ticket: { label: "Work item", icon: "issue-open" },
  session: { label: "Session", icon: "terminal" }, question: { label: "Decision", icon: "message-circle-question-mark" },
  run: { label: "Run", icon: "circle-play" },
};
function nodeIcon(node: CanvasNode) {
  if (node.row.kind === "ticket" && reference(node)?.[1] === "pull") return "branch";
  return categories[node.row.kind]?.icon ?? "issue-open";
}
const radius = (node: CanvasNode, selected: boolean) => node.row.kind === "workstream" ? 35 : selected ? 33 : 25;
const relationshipGroups = ["Blocked by", "Blocks", "Dependencies", "Decisions", "Work item", "Sessions", "Runs", "Workstream", "Work in this stream", "Hidden by filters"];

function relationshipGroup(edge: CanvasEdge, peer: CanvasNode, focus: string) {
  if (edge.kind === "depends-on") return edge.state === "blocked" ? edge.from === focus ? "Blocked by" : "Blocks" : "Dependencies";
  if (edge.kind === "session-for") return edge.from === focus ? "Work item" : "Sessions";
  if (edge.kind === "decision-for" || peer.row.kind === "question" || peer.hold) return "Decisions";
  if (edge.kind === "run-for" || peer.row.kind === "run") return "Runs";
  return peer.row.kind === "workstream" ? "Workstream" : "Work in this stream";
}

type Options = {
  scope: string;
  setFilters(filters: Filters): void;
  formatNote(note: string): string;
  mountDecision(id: string, host: HTMLElement): void;
  mountRehearsal?(host: HTMLElement): void;
  unmountDecision(): void;
};

export function setupCanvas(pane: HTMLElement, options: Options) {
  let graph: CanvasGraph | undefined;
  let filters: Filters;
  let nodes = new Map<string, CanvasNode>();
  let selected = "";
  let layoutFocus = "";
  let selectedEdge = "";
  let listMode = false;
  let relationshipLimit = 12;
  let searchLimit = 20;
  let searchOpen = true;
  let camera: Camera = { x: 0, y: 0, scale: 1 };
  let preset = "";
  let graphShown = false;
  let geometryKey = "";
  let coordinates = new Map<string, Point>();
  let visibleEdges: CanvasEdge[] = [];
  let highlighted = "";
  let bounds = mapBounds([]);
  let expanded = new Set<string>();
  let slots = new Map<string, number>();
  let returnTo: (() => HTMLElement | null) | undefined;
  let back: { id: string; filters: Filters }[] = [];
  const pointers = new Map<number, Point>();
  const narrow = matchMedia(mobileWidth);
  let decisionHost: HTMLElement | undefined;
  let decisionOpener: HTMLElement | undefined;
  let traceCamera: Camera | undefined;
  const decisionPanel = `<div class="explorer-inline" hidden><button type="button" class="explorer-action" data-canvas-action="close-decision">${glyph("arrow")} Back to item</button><div data-canvas-decision></div></div>`;

  pane.innerHTML = `<header class="explorer-heading"><div class="explorer-location"><h2 id="canvas-title" class="sr-only" tabindex="-1">Dependency explorer</h2>
    ${actionIcon("root", "Workstream view", "canvas")}<span data-canvas-crumb class="explorer-crumb"></span><span data-canvas-item class="explorer-crumb-item" hidden>${glyph("chevron")}<span></span></span></div>
    <div class="explorer-controls"><div role="group" aria-label="Canvas view">${actionIcon("graph", "Graph", "canvas")}${actionIcon("list", "List", "list-todo")}</div>
    ${options.mountRehearsal ? actionIcon("rehearsal", "Test a reply", "message-circle-question-mark") : ""}
    <button type="button" class="explorer-details" data-canvas-action="details" aria-haspopup="dialog">${glyph("side-panel")} Details</button></div></header>
    <p class="explorer-reply-status" data-canvas-reply role="status" hidden></p>
    <div data-canvas-filter-slot></div>
    <div class="explorer-search-anchor"><div data-canvas-results class="explorer-search-results" hidden></div></div>
    <div class="explorer-frame"><div class="explorer-body"><div class="explorer-viewport" tabindex="0" role="region" aria-label="Workstream graph"><div data-canvas-graph></div></div>
    <div class="explorer-map-header"><div class="explorer-neighborhood"><span data-canvas-count></span>
    <button type="button" class="explorer-icon" data-canvas-action="expand-nearby" aria-label="Expand neighbors" title="Expand neighbors" hidden>${glyph("plus")}</button></div></div>
    <div class="explorer-scale" role="group" aria-label="Canvas zoom">
    ${actionIcon("out", "Zoom out", "minus")}<output data-canvas-zoom>100%</output>${actionIcon("in", "Zoom in", "plus")}
    <span class="explorer-scale-divider" aria-hidden="true"></span>${actionIcon("fit", "Fit", "fit")}${actionIcon("reset", "Center", "center")}</div>
    <small class="explorer-scale-hint" data-canvas-overview title="Zoom in or use List to read labels" hidden>Overview scale</small>
    <button type="button" class="explorer-trace" data-canvas-trace data-canvas-action="edge" hidden></button>
    <button class="explorer-minimap" data-canvas-action="minimap" aria-label="Overview map. Click to center this area" type="button"><svg data-canvas-minimap aria-hidden="true"></svg></button>
    <div class="explorer-list" data-canvas-list hidden></div></div>
    <aside class="explorer-inspector" aria-label="Canvas inspector"><div data-canvas-inspector></div>${decisionPanel}</aside></div>
    <p class="sr-only" data-canvas-status role="status"></p>
    <dialog class="explorer-drawer" aria-label="Canvas inspector"><div class="explorer-drawer-controls">
      <button type="button" class="explorer-icon explorer-close" data-canvas-action="close" aria-label="Close details" title="Close details" autofocus>${glyph("close")}</button></div><div data-canvas-drawer></div>${decisionPanel}</dialog>`;
  const one = <T extends HTMLElement>(selector: string) => pane.querySelector<T>(selector)!;
  const viewport = one(".explorer-viewport");
  const paneGraph = one("[data-canvas-graph]");
  const paneList = one("[data-canvas-list]");
  const results = one("[data-canvas-results]");
  const inspector = one("aside");
  const inspectorBody = one("[data-canvas-inspector]");
  const dialog = one<HTMLDialogElement>("dialog");
  const status = one("[data-canvas-status]");

  const rowMatches = (node: CanvasNode, query = "") => node.id === graph?.root || matchesFilters(node.row, { ...filters, query }, "canvas");
  const entryButton = (node: CanvasNode) => {
    const state = escape(nodeState[node.status] ?? node.status);
    return `<button type="button" class="explorer-entry" data-canvas-id="${escape(node.id)}" data-canvas-action="node" aria-pressed="${node.id === selected}"
      aria-label="${title(node)}" aria-description="${state}">${glyph(nodeIcon(node))}<strong>${title(node)}</strong><small>${state}</small>${glyph("chevron")}</button>`;
  };

  function blockingFilters(node: CanvasNode) {
    const fields = { kinds: node.row.kind, statuses: node.row.status, workstreams: node.row.workstream, devices: node.row.device };
    return [...facets.filter((facet) => filters[facet] && !filters[facet]?.includes(fields[facet])).map((facet) =>
      ({ kinds: "type", statuses: "status", workstreams: "workstream", devices: "device" })[facet]),
    ...(node.row.finished && (filters.hideFinished ?? true) ? ["Hide finished"] : []),
    ...((filters.archive === "archived" && !node.row.archived || filters.archive === "current" && node.row.archived) ? ["archive scope"] : [])];
  }

  function reveal(node: CanvasNode) {
    const next = { ...filters };
    const fields = { kinds: node.row.kind, statuses: node.row.status, workstreams: node.row.workstream, devices: node.row.device };
    for (const facet of facets) if (next[facet] && !next[facet]?.includes(fields[facet])) next[facet] = null;
    if (node.row.finished && (next.hideFinished ?? true)) next.hideFinished = false;
    if (node.row.archived && next.archive === "current" || !node.row.archived && next.archive === "archived") next.archive = "all";
    return next;
  }

  function inspectMarkup(focused: CanvasNode, relationships: CanvasEdge[]) {
    const previous = back.at(-1);
    const last = previous && nodes.get(previous.id);
    const peers = relationships.map((edge) => {
      const peer = nodes.get(edge.from === selected ? edge.to : edge.from)!;
      const blocked = blockingFilters(peer);
      return { edge, peer, blocked, group: blocked.length ? "Hidden by filters" : relationshipGroup(edge, peer, selected) };
    }).sort((a, b) => relationshipGroups.indexOf(a.group) - relationshipGroups.indexOf(b.group));
    const counts = new Map<string, number>();
    for (const { group } of peers) counts.set(group, (counts.get(group) ?? 0) + 1);
    const groups = new Map<string, string[]>();
    for (const { edge, peer, blocked, group } of peers.slice(0, relationshipLimit)) {
      const caption = relation(edge, selected);
      const membership = edge.kind === "belongs-to" || edge.kind === "session-for";
      const decision = !blocked.length && (peer.questionId || (peer.hold && `hold-${peer.hold}`));
      const rowAction = decision ? "decision" : membership ? blocked.length ? "reveal" : "node" : "edge";
      const rowLabel = rowAction === "reveal" ? `Clear blocking filters and focus ${title(peer)}` : membership ? `View ${title(peer)}` : `${caption} ${title(peer)}`;
      const state = edge.state && edgeState[edge.state];
      const detail = blocked.length ? `Hidden by ${escape(blocked.join(", "))}` :
        state && group !== "Blocked by" && group !== "Blocks" ? state :
        group === "Dependencies" ? caption : "";
      const rows = groups.get(group) ?? [];
      rows.push(`<li><button type="button" class="explorer-relation" data-canvas-action="${rowAction}" data-canvas-id="${escape(decision || (membership ? peer.id : edge.id))}"${membership || decision ? "" : ` aria-pressed="${selectedEdge === edge.id}"`}
        aria-label="${rowLabel}" title="${title(peer)}"${detail ? ` aria-description="${detail}"` : ""}>
        ${glyph(nodeIcon(peer))}<span><strong>${title(peer)}</strong>${detail ? `<small data-state="${edge.state ?? ""}">${detail}</small>` : ""}</span>${glyph("chevron")}</button></li>`);
      groups.set(group, rows);
    }
    const rows = [...groups].map(([group, entries]) => `<section class="explorer-group"><h4>${group} <span aria-label="${counts.get(group)} relationships">${counts.get(group)}</span></h4>
      <ul class="explorer-relationships">${entries.join("")}</ul></section>`).join("");
    const active = graph?.edges.find(({ id }) => id === selectedEdge);
    let evidence = "";
    if (active) {
      const peer = nodes.get(active.to === selected ? active.from : active.to)!;
      const sources = active.source ? [active.source, ...active.otherSources ?? []] : [];
      const neighboring = active.from !== selected && active.to !== selected;
      const from = nodes.get(active.from)!;
      const canFocus = rowMatches(peer);
      const focusLabel = canFocus ? `Focus ${name(peer)}` : `Clear blocking filters and focus ${name(peer)}`;
      const focusText = canFocus ? "Focus item" : "Clear filters and focus";
      evidence = `<section class="explorer-evidence"><div class="explorer-evidence-top">${glyph("branch")}
        <h4>${neighboring ? `${title(from)} · ` : ""}${relation(active, neighboring ? active.from : selected)} ${title(peer)}</h4></div>
        ${active.state ? `<p class="explorer-status" data-state="${active.state}">${edgeState[active.state]}</p>` : ""}
        ${sources.map((source, index) => `<figure><blockquote>${escape(source.excerpt)}</blockquote><figcaption>
          ${link(index === 0 ? "Dependency source" : "Other recorded source", source.url)}<time datetime="${escape(source.checkedAt)}">Checked ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(source.checkedAt))}</time></figcaption></figure>`).join("")}
        ${!sources.length ? `<p class="explorer-muted">No separate relationship source recorded.${from.source ? ` ${link("Work item source", from.source)}` : ""}</p>` : ""}
        <div class="explorer-actions"><button type="button" class="explorer-action" data-canvas-action="${canFocus ? "node" : "reveal"}" data-canvas-id="${escape(peer.id)}"
          aria-label="${escape(focusLabel)}">${focusText} ${glyph("arrow")}</button>${!listMode && active.kind === "depends-on" && coordinates.has(active.from) && coordinates.has(active.to) ?
            `<button type="button" class="explorer-action" data-canvas-action="trace" aria-pressed="${Boolean(traceCamera)}">${traceCamera ? "Show all paths" : "Isolate path"}</button>` : ""}${canFocus && !coordinates.has(peer.id) ?
            `<button type="button" class="explorer-action" data-canvas-action="expand" data-canvas-id="${escape(peer.id)}" aria-label="Show ${title(peer)} in graph">Add to graph ${glyph("plus")}</button>` : ""}</div></section>`;
    }
    const decisionPeers = relationships.filter((edge) => edge.kind === "decision-for").flatMap((edge) => {
      const node = nodes.get(edge.from);
      return node?.questionId && node.id !== selected ? [node] : [];
    });
    const question = focused.questionId ?? decisionPeers[0]?.questionId;
    const inboxId = question ?? (focused.hold ? `hold-${focused.hold}` : "");
    const decisionLink = inboxId ? `<button type="button" class="explorer-action explorer-primary" data-canvas-action="decision" data-canvas-id="${escape(inboxId)}">${glyph("message-circle-question-mark")} Review decision</button>` : "";
    const category = categories[focused.row.kind] ?? categories.ticket;
    const itemKey = reference(focused);
    const itemLabel = itemKey ? `${itemKey[1] === "pull" ? "PR" : "Issue"} #${itemKey[2]}` : "";
    const sourceLabel = itemLabel && focused.source === focused.target ? itemLabel : focused.row.kind === "workstream" ? "Open ledger" : "Open source";
    const tracked = peers.find(({ edge, blocked }) => edge.kind === "session-for" && edge.from === selected && !blocked.length)?.peer;
    const trackedLink = tracked ? `<button type="button" class="explorer-action" data-canvas-action="node" data-canvas-id="${escape(tracked.id)}">View work item ${glyph("arrow")}</button>` : "";
    const activeNote = (dialog.open ? dialog : inspector).querySelector<HTMLDetailsElement>(".explorer-note[open]");
    const root = focused.id === graph?.root;
    const meaningful = (value: string | undefined) => value && !/^(?:unknown|none(?: reported)?|not (?:recorded|reported)|see the open decisions in the ledger)[.!]?$/iu.test(value.trim());
    const facts = [ ["Next step", focused.next], ["Needs from you", focused.owner] ].flatMap(([label, value]) =>
      value && meaningful(value) ? [`<div><dt>${label}</dt><dd>${options.formatNote(value)}</dd></div>`] : []);
    return `<header class="explorer-inspector-head">${last ? `<button type="button" class="explorer-back" data-canvas-action="back"
      data-canvas-id="${escape(last.id)}" aria-label="Back to ${title(last)}" title="Back to ${title(last)}">${glyph("arrow")}</button>` : ""}
      <div class="explorer-inspector-type">${glyph(nodeIcon(focused))} ${category.label}</div>
      <h3 tabindex="-1" data-canvas-heading>${root ? escape(name(focused).replace(/^Workstream:\s*/iu, "")) : title(focused)}</h3>
      <div class="explorer-meta">${root ? "" : `<span class="explorer-status" data-state="${escape(focused.status)}">${escape(nodeState[focused.status] ?? focused.status)}</span>`}
        ${focused.source ? `<a class="explorer-source" href="${escape(focused.source)}" target="_blank" rel="noreferrer">${sourceLabel} ${glyph("external")}</a>` : ""}</div></header>
      ${decisionLink || trackedLink ? `<div class="explorer-actions">${decisionLink}${trackedLink}</div>` : ""}
      ${evidence}${focused.blockers?.length ? `<section class="explorer-unresolved"><h4>Reported blockers</h4><ul>${focused.blockers.map((label) => `<li>${options.formatNote(label)}</li>`).join("")}</ul></section>` : ""}
      ${facts.length ? `<dl class="explorer-task">${facts.join("")}</dl>` : ""}${rows}${relationships.length > relationshipLimit ? `<button type="button" class="explorer-action" data-canvas-action="more">Show more relationships ${glyph("plus")}</button>` : ""}
      ${focused.note ? `<details class="explorer-note" data-note-id="${escape(focused.id)}"${activeNote?.dataset.noteId === focused.id ? " open" : ""}>
        <summary>${glyph("history")} Reported update</summary><p>${options.formatNote(focused.note)}</p></details>` : ""}`;
  }

  function position(id: string) {
    if (id === layoutFocus) return centered;
    if (!slots.has(id)) slots.set(id, slots.size);
    return ringPoint(slots.get(id)!);
  }

  const viewportSize = () => ({ x: viewport.clientWidth, y: viewport.clientHeight });

  function scale() {
    const scene = paneGraph.querySelector("[data-canvas-scene]");
    scene?.setAttribute("transform", `translate(${camera.x} ${camera.y}) scale(${camera.scale})`);
    viewport.style.setProperty("--graph-grid-x", `${camera.x}px`);
    viewport.style.setProperty("--graph-grid-y", `${camera.y}px`);
    const overview = camera.scale < .63;
    paneGraph.querySelector("svg")?.classList.toggle("explorer-overview-map", overview);
    one("[data-canvas-overview]").hidden = !overview;
    one("[data-canvas-zoom]").textContent = `${Math.round(camera.scale * 100)}%`;
    const area = pane.querySelector("[data-minimap-view]");
    const size = viewportSize();
    area?.setAttribute("x", String(-camera.x / camera.scale));
    area?.setAttribute("y", String(-camera.y / camera.scale));
    area?.setAttribute("width", String(size.x / camera.scale));
    area?.setAttribute("height", String(size.y / camera.scale));
    drawPath();
  }

  function recenter(all = false) {
    const size = viewportSize();
    if (!size.x || !size.y) return;
    const selectedPoint = coordinates.get(selected) ?? centered;
    if (all) {
      const target = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      const fit = Math.max(.12, Math.min(1.16, (size.x - 26) / bounds.width, (size.y - 56) / bounds.height));
      camera = cameraAt(target, size, fit);
    } else camera = cameraAt(selectedPoint, size, 1);
    scale();
  }

  function neighborhoodFor(visible: Set<string>) {
    return canvasNeighborhood(graph!, selected, visible, expanded, selected === graph!.root ? 13 : 30, selectedEdge);
  }

  function drawGraph(visible: Set<string>) {
    if (!graph) return;
    const neighborhood = neighborhoodFor(visible);
    visibleEdges = neighborhood.edges;
    const key = JSON.stringify([selected, layoutFocus, neighborhood.nodes.map(({ id, title, status }) => [id, title, status]),
      neighborhood.edges.map(({ id, state }) => [id, state])]);
    const adjacency = canvasRelationships(graph, selected).filter(({ from, to }) => visible.has(from === selected ? to : from));
    const available = new Set(adjacency.map(({ from, to }) => from === selected ? to : from)).size + 1;
    const shown = neighborhood.nodes.length;
    one("[data-canvas-count]").textContent = `${shown} shown${available > shown ? ` of ${available} nearby` : ""}`;
    one('[data-canvas-action="expand-nearby"]').hidden = available <= shown || shown >= 80;
    if (geometryKey !== key) {
      const focusedNode = document.activeElement?.closest<HTMLElement>(".explorer-node");
      const focusedId = focusedNode && paneGraph.contains(focusedNode) ? focusedNode.dataset.canvasId : "";
      geometryKey = key;
      highlighted = "";
      const displayed = new Set(neighborhood.nodes.map(({ id }) => id));
      for (const edge of adjacency) {
        const id = edge.from === selected ? edge.to : edge.from;
        if (displayed.has(id)) position(id);
      }
      coordinates = new Map(neighborhood.nodes.map(({ id }) => [id, position(id)]));
      bounds = mapBounds([...coordinates.values()]);
      const pairs = new Set(neighborhood.edges.map(({ from, to }) => `${from}\n${to}`));
      const occupied = neighborhood.nodes.flatMap((node) => {
        const { x, y } = coordinates.get(node.id)!;
        const r = radius(node, node.id === selected);
        return [
          { x: x - r - 3, y: y - r - 3, width: r * 2 + 6, height: r * 2 + 6 },
          { x: x - 79, y: y + r + 5, width: 158, height: 36 },
        ];
      });
      const labelPriority = (edge: CanvasEdge) => edge.kind === "belongs-to" ? 2 : edge.from === selected || edge.to === selected ? 0 : 1;
      const relationships = [...neighborhood.edges].sort((a, b) => labelPriority(a) - labelPriority(b)).map((edge) => {
        const from = coordinates.get(edge.from)!;
        const to = coordinates.get(edge.to)!;
        const bend = pairs.has(`${edge.to}\n${edge.from}`) ? 34 : edge.kind === "belongs-to" ? 0 : 11;
        const { path, label } = relationshipCurve(from, to, radius(nodes.get(edge.from)!, edge.from === selected) + 2,
          radius(nodes.get(edge.to)!, edge.to === selected) + 5, bend);
        const attrs = `data-canvas-action="edge" data-canvas-id="${escape(edge.id)}" data-kind="${edge.kind}" data-state="${edge.state ?? ""}" data-incident="${edge.from === selected || edge.to === selected}"`;
        const caption = relation(edge, edge.from);
        const placement = placeRelationshipLabel(label, caption.length * 7, occupied);
        if (placement && edge.kind !== "belongs-to") occupied.push(placement.box);
        return { line: `<g ${attrs}><path class="explorer-edge-hit" d="${path}"/><path class="explorer-edge-path" d="${path}" marker-end="url(#explorer-arrow)"/></g>`,
          label: placement ? `<text ${attrs} x="${placement.point.x}" y="${placement.point.y}" text-anchor="middle">${caption}</text>` : "" };
      });
      paneGraph.innerHTML = `<svg class="explorer-map${neighborhood.edges.length > 32 ? " explorer-crowded" : ""}" width="100%" height="100%" aria-label="Workstream map">
        <defs><marker id="explorer-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5 0 10z"/></marker></defs>
        <g data-canvas-scene><g class="explorer-edges" aria-hidden="true">${relationships.map(({ line }) => line).join("")}</g>${neighborhood.nodes.map((node) => {
          const point = coordinates.get(node.id)!;
          const active = node.id === selected;
          const tone = node.status === "blocked" ? "blocked" : node.status === "awaiting-owner" ? "attention" : node.row.kind;
          const state = escape(nodeState[node.status] ?? node.status);
          return `<foreignObject x="${point.x - 88}" y="${point.y - 42}" width="176" height="124"><button class="explorer-node" data-canvas-id="${escape(node.id)}" data-canvas-action="node" tabindex="${active ? "0" : "-1"}"
            data-tone="${tone}" data-kind="${node.row.kind}" aria-pressed="${active}" aria-label="${state} ${title(node)}" type="button" title="${categories[node.row.kind]?.label ?? "Work item"} · ${title(node)}">
            <span class="explorer-node-orb">${glyph(nodeIcon(node))}</span><strong>${title(node)}</strong></button></foreignObject>`;
        }).join("")}<g class="explorer-edge-labels" aria-hidden="true">${relationships.map(({ label }) => label).join("")}</g></g></svg>`;
      const mini = pane.querySelector("[data-canvas-minimap]")!;
      mini.setAttribute("viewBox", `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`);
      mini.setAttribute("preserveAspectRatio", "none");
      mini.innerHTML = neighborhood.nodes.map(({ id, row }) => {
        const point = coordinates.get(id)!;
        return `<circle cx="${point.x}" cy="${point.y}" r="${id === selected ? 15 : 10}" data-kind="${row.kind}"${id === selected ? ' class="selected"' : ""}/>`;
      }).join("") + '<rect data-minimap-view rx="6" />';
      if (focusedId) paneGraph.querySelector<HTMLElement>(`.explorer-node[data-canvas-id="${CSS.escape(focusedId)}"]`)?.focus({ preventScroll: true });
      scale();
    }
    drawPath();
  }

  function drawPath() {
    const showCaption = Boolean(traceCamera) || visibleEdges.length > 32 || camera.scale < .63;
    const selectedPath = visibleEdges.find(({ id }) => id === selectedEdge);
    const path = selectedPath ?? (showCaption ? visibleEdges.find(({ from, kind }) => from === selected && kind === "depends-on") ??
      visibleEdges.find(({ kind }) => kind === "depends-on") : undefined);
    const next = path?.id ?? "";
    if (highlighted !== next) {
      for (const item of paneGraph.querySelectorAll<HTMLElement>("[data-canvas-id]")) {
        const id = item.dataset.canvasId;
        item.classList.toggle("explorer-highlight", Boolean(path && (path.id === id || path.from === id || path.to === id)));
      }
      highlighted = next;
    }
    paneGraph.querySelector("svg")?.classList.toggle("explorer-isolated", Boolean(traceCamera && selectedPath));
    const trace = one("[data-canvas-trace]");
    const from = path && nodes.get(path.from);
    const to = path && nodes.get(path.to);
    trace.hidden = listMode || !showCaption || !path || !from || !to;
    trace.dataset.canvasId = next;
    const caption = from && to && path && !trace.hidden ? `${name(from)} ${relation(path, path.from).toLowerCase()} ${name(to)}` : "";
    if (trace.textContent !== caption) trace.textContent = caption;
    trace.title = caption ? "Read relationship evidence" : "";
  }

  function draw(focusHeading = false) {
    const focused = nodes.get(selected);
    if (!graph || !focused) {
      results.hidden = true;
      paneGraph.replaceChildren();
      visibleEdges = [];
      highlighted = "";
      paneList.replaceChildren();
      closeDecision();
      inspectorBody.replaceChildren();
      one("[data-canvas-drawer]").replaceChildren();
      if (dialog.open) dialog.close();
      geometryKey = "";
      return;
    }
    const root = nodes.get(graph.root);
    const workstream = root ? name(root).replace(/^Workstream:\s*/iu, "") : "Workstream";
    const crumb = one("[data-canvas-crumb]");
    crumb.textContent = workstream;
    crumb.title = workstream;
    const item = one("[data-canvas-item]");
    item.hidden = focused.id === graph.root;
    item.lastElementChild!.textContent = name(focused);
    item.title = name(focused);
    const visible = new Set(graph.nodes.filter((node) => rowMatches(node)).map(({ id }) => id));
    const relationships = canvasRelationships(graph, selected);
    viewport.hidden = listMode;
    paneList.hidden = !listMode;
    one(".explorer-scale").hidden = listMode;
    one(".explorer-map-header").hidden = listMode;
    one(".explorer-minimap").hidden = listMode;
    one('[data-canvas-action="graph"]').setAttribute("aria-pressed", String(!listMode));
    one('[data-canvas-action="list"]').setAttribute("aria-pressed", String(listMode));
    drawGraph(visible);
    if (!listMode && !graphShown) {
      graphShown = true;
      requestAnimationFrame(() => {
        if (pane.hidden || viewport.hidden) { graphShown = false; return; }
        recenter(shownCount() <= (narrow.matches ? 5 : 16));
      });
    }
    const listActive = listMode && document.activeElement instanceof HTMLElement && paneList.contains(document.activeElement) ? document.activeElement : undefined;
    if (listMode) {
      const page = neighborhoodFor(visible);
      const neighboring = page.edges.filter((edge) => edge.from !== selected && edge.to !== selected);
      paneList.innerHTML = `<h3>Work in view</h3><ul>${page.nodes.map((node) => `<li>${entryButton(node)}</li>`).join("")}</ul>
        ${neighboring.length ? `<h3>Relationships between neighbors</h3><ul>${neighboring.map((edge) =>
          `<li><button type="button" class="explorer-entry" data-canvas-action="edge" data-canvas-id="${escape(edge.id)}" aria-pressed="${selectedEdge === edge.id}">
            ${glyph("branch")}<strong>${title(nodes.get(edge.from)!)} · ${relation(edge, edge.from)} ${title(nodes.get(edge.to)!)}</strong>${glyph("chevron")}</button></li>`).join("")}</ul>` : ""}`;
      if (!focusHeading && listActive?.dataset.canvasId && listActive.dataset.canvasAction) {
        paneList.querySelector<HTMLElement>(`[data-canvas-action="${CSS.escape(listActive.dataset.canvasAction)}"][data-canvas-id="${CSS.escape(listActive.dataset.canvasId)}"]`)
          ?.focus({ preventScroll: true });
      }
    }
    const markup = inspectMarkup(focused, relationships);
    const active = document.activeElement as HTMLElement | null;
    const target = dialog.open ? dialog : inspector;
    const inspectorFocus = active && target.contains(active) ? active : undefined;
    if (inspectorBody.innerHTML !== markup) inspectorBody.innerHTML = markup;
    const drawer = one("[data-canvas-drawer]");
    if (dialog.open && drawer.innerHTML !== markup) drawer.innerHTML = markup;
    drawSearch();
    if (focusHeading) {
      target.scrollTop = 0;
      target.querySelector<HTMLElement>("[data-canvas-heading]")?.focus({ preventScroll: true });
    } else if (inspectorFocus && !inspectorFocus.isConnected) {
      const { canvasAction, canvasId } = inspectorFocus.dataset;
      let replacement: HTMLElement | undefined | null;
      if (canvasAction) {
        replacement = [...target.querySelectorAll<HTMLElement>("[data-canvas-action]")].find(({ dataset }) =>
          dataset.canvasAction === canvasAction && dataset.canvasId === canvasId);
      } else if (inspectorFocus instanceof HTMLAnchorElement) {
        const href = inspectorFocus.getAttribute("href");
        const links = [...target.querySelectorAll<HTMLAnchorElement>("a[href]")].filter((link) => link.getAttribute("href") === href);
        replacement = links.find((link) => link.textContent === inspectorFocus.textContent) ?? links[0];
      } else if (inspectorFocus.matches("summary")) {
        const note = inspectorFocus.closest<HTMLElement>("[data-note-id]")?.dataset.noteId;
        replacement = [...target.querySelectorAll<HTMLElement>("[data-note-id]")].find(({ dataset }) => dataset.noteId === note)?.querySelector("summary");
      }
      (replacement ?? target.querySelector<HTMLElement>("[data-canvas-heading]"))?.focus({ preventScroll: true });
    }
  }

  function drawSearch() {
    results.hidden = !searchOpen || !filters.query.trim() || !graph;
    if (results.hidden) { results.replaceChildren(); return; }
    const active = document.activeElement as HTMLElement | null;
    const focusedId = active && results.contains(active) ? active.dataset.canvasId : "";
    const matches = graph!.nodes.filter((node) => node.id !== graph!.root &&
      matchesFilters(node.row, { ...filters, kinds: null, statuses: null, workstreams: null, devices: null, archive: "all", hideFinished: false }, "canvas"));
    results.innerHTML = `<div class="explorer-search-head"><h3>Matches <small>${matches.length}</small></h3>${actionIcon("close-search", "Close search results", "close")}</div>
      ${matches.length ? `<ul>${matches.slice(0, searchLimit).map((node) => {
        const blocked = blockingFilters(node);
        return `<li>${rowMatches(node) ? entryButton(node) : `<div class="explorer-excluded"><strong>${title(node)}</strong><small>Hidden by ${escape(blocked.join(", "))}</small>
          <button type="button" class="explorer-action" data-canvas-action="reveal" data-canvas-id="${escape(node.id)}" aria-label="Clear blocking filters and focus ${title(node)}">Clear filters and focus ${glyph("arrow")}</button></div>`}</li>`;
      }).join("")}</ul>` : "<p>No work matches this search.</p>"}${matches.length > searchLimit ? '<button type="button" class="explorer-action" data-canvas-action="more-results">Show more results</button>' : ""}`;
    if (focusedId) results.querySelector<HTMLElement>(`[data-canvas-id="${CSS.escape(focusedId)}"]`)?.focus({ preventScroll: true });
  }

  function closeSearch() {
    if (results.hidden) return;
    one<HTMLInputElement>("#filter-search")?.focus({ preventScroll: true });
    searchOpen = false;
    drawSearch();
  }

  const shownCount = () => coordinates.size;

  function focus(id: string, push = true) {
    if (!nodes.has(id) || id === selected) return;
    closeDecision();
    clearTrace();
    searchOpen = false;
    if (push && selected) back.push({ id: selected, filters });
    if (back.length > 50) back.shift();
    selected = id;
    selectedEdge = "";
    relationshipLimit = 12;
    if (!paneGraph.querySelector(`.explorer-node[data-canvas-id="${CSS.escape(id)}"]`) && graph) {
      const mounted = new Set([...paneGraph.querySelectorAll<HTMLElement>(".explorer-node")].map((node) => node.dataset.canvasId));
      expanded = new Set();
      if (!canvasRelationships(graph, id).some(({ from, to }) => mounted.has(from === id ? to : from))) {
        slots = new Map();
        layoutFocus = id;
      }
    }
    preset = id;
    const state = { factoryCanvas: options.scope, filters };
    if (push) history.pushState(state, "", `#canvas/${encodeURIComponent(id)}`);
    else history.replaceState(state, "", `#canvas/${encodeURIComponent(id)}`);
    draw(true);
    const point = coordinates.get(id);
    const size = viewportSize();
    if (point && !listMode && (camera.x + point.x * camera.scale < 45 || camera.x + point.x * camera.scale > size.x - 45 ||
        camera.y + point.y * camera.scale < 45 || camera.y + point.y * camera.scale > size.y - 65)) {
      camera = cameraAt(point, size, Math.max(.73, camera.scale));
      scale();
    }
    status.textContent = `Selected ${name(nodes.get(id)!)}`;
  }

  function openDetails(opener: HTMLElement) {
    if (!narrow.matches || dialog.open || !nodes.has(selected)) return;
    const zone = opener.closest<HTMLElement>("[data-canvas-list], [data-canvas-results], [data-canvas-graph]");
    const id = opener.dataset.canvasId;
    returnTo = () => opener.isConnected && !opener.closest("[hidden]") ? opener :
      (id && zone && !zone.closest("[hidden]") ? zone.querySelector<HTMLElement>(`[data-canvas-id="${CSS.escape(id)}"]`) : null) ??
      (listMode ? paneList.querySelector<HTMLElement>(`[data-canvas-action="node"][data-canvas-id="${CSS.escape(selected)}"]`) : null) ??
      one('[data-canvas-action="details"]');
    dialog.showModal();
    draw();
  }

  function openDecision(id: string | undefined, trigger: HTMLElement) {
    if (narrow.matches && !dialog.open) openDetails(trigger);
    const area = dialog.open ? dialog : inspector;
    const host = area.querySelector<HTMLElement>("[data-canvas-decision]")!;
    if (decisionHost !== host) closeDecision();
    decisionHost = host;
    decisionOpener = trigger;
    host.parentElement!.hidden = false;
    area.querySelector<HTMLElement>("[data-canvas-inspector], [data-canvas-drawer]")!.hidden = true;
    if (id !== undefined) options.mountDecision(id, host);
    else options.mountRehearsal?.(host);
    area.scrollTop = 0;
    const heading = host.querySelector("h3");
    heading?.setAttribute("tabindex", "-1");
    (heading ?? host.parentElement!.querySelector("button"))?.focus({ preventScroll: true });
  }

  function closeDecision(restore = false) {
    if (!decisionHost) return;
    const area = decisionHost.closest("aside, dialog")!;
    decisionHost.parentElement!.hidden = true;
    area.querySelector<HTMLElement>("[data-canvas-inspector], [data-canvas-drawer]")!.hidden = false;
    options.unmountDecision();
    decisionHost.replaceChildren();
    decisionHost = undefined;
    if (restore) {
      const opener = decisionOpener;
      const replacement = opener?.dataset.canvasId && area.querySelector<HTMLElement>(
        `[data-canvas-action="decision"][data-canvas-id="${CSS.escape(opener.dataset.canvasId)}"]`);
      (opener?.isConnected ? opener : replacement || area.querySelector<HTMLElement>("[data-canvas-heading]"))?.focus({ preventScroll: true });
    }
    decisionOpener = undefined;
  }

  pane.addEventListener("click", (event) => {
    const target = event.target as Element;
    if (!results.hidden && !target.closest("[data-canvas-results], #factory-filters")) dismissSearch();
    const trigger = target.closest<HTMLElement>("[data-canvas-action]");
    if (!trigger || !graph) return;
    const { canvasAction: action, canvasId: id } = trigger.dataset;
    const node = id && nodes.get(id);
    if (action === "decision" && id) openDecision(id, trigger);
    else if (action === "rehearsal" && options.mountRehearsal) openDecision(undefined, trigger);
    else if (action === "close-decision") closeDecision(true);
    else if (action === "node" && node) {
      const zone = trigger.closest<HTMLElement>("[data-canvas-list], [data-canvas-results], [data-canvas-graph]");
      focus(node.id);
      if (zone === results && !results.hidden) {
        searchOpen = false;
        drawSearch();
        if (!narrow.matches) inspector.querySelector<HTMLElement>("[data-canvas-heading]")?.focus({ preventScroll: true });
      }
      if (narrow.matches && !dialog.open) {
        const selector = `[data-canvas-action="node"][data-canvas-id="${CSS.escape(node.id)}"]`;
        const opener = trigger.isConnected ? trigger : zone?.querySelector<HTMLElement>(selector) ??
          (listMode ? paneList.querySelector<HTMLElement>(selector) : null);
        openDetails(opener ?? one('[data-canvas-action="details"]'));
      }
    } else if (action === "reveal" && node) {
      const clearing = blockingFilters(node);
      const previous = { id: selected, filters };
      history.replaceState({ factoryCanvas: options.scope, filters }, "", location.href);
      options.setFilters(reveal(node));
      focus(node.id);
      if (back.length) back[back.length - 1] = previous;
      status.textContent = `Cleared ${clearing.join(", ")}. Selected ${name(node)}`;
    } else if (action === "back") {
      const last = back.pop();
      if (last && nodes.has(last.id)) {
        preset = last.id;
        options.setFilters(last.filters);
        focus(last.id, false);
      }
    } else if (action === "edge" && id) {
      closeDecision();
      clearTrace();
      const zone = trigger.closest<HTMLElement>("[data-canvas-list]");
      selectedEdge = id;
      draw();
      if (narrow.matches && !dialog.open) {
        const opener = trigger instanceof HTMLButtonElement && trigger.isConnected && !trigger.closest("[hidden]") ? trigger :
          zone?.querySelector<HTMLElement>(`[data-canvas-action="edge"][data-canvas-id="${CSS.escape(id)}"]`);
        openDetails(opener ?? one('[data-canvas-action="details"]'));
      }
      const area = dialog.open ? dialog : inspector;
      const evidence = area.querySelector<HTMLElement>(".explorer-evidence");
      evidence?.scrollIntoView({ block: "nearest" });
      evidence?.querySelector("button")?.focus({ preventScroll: true });
    } else if (action === "trace") {
      const edge = graph.edges.find((candidate) => candidate.id === selectedEdge);
      const from = edge && coordinates.get(edge.from);
      const to = edge && coordinates.get(edge.to);
      if (!from || !to) return;
      if (traceCamera) clearTrace();
      else {
        traceCamera = camera;
        const size = viewportSize();
        const path = mapBounds([from, to]);
        camera = cameraAt({ x: path.x + path.width / 2, y: path.y + path.height / 2 }, size,
          Math.max(.12, Math.min(1.16, (size.x - 26) / path.width, (size.y - 56) / path.height)));
      }
      draw();
      scale();
      (dialog.open ? dialog : inspector).querySelector<HTMLElement>('[data-canvas-action="trace"]')?.focus({ preventScroll: true });
    } else if (action === "expand" && node) {
      expanded.add(node.id);
      draw();
      if (paneGraph.querySelector(`[data-canvas-id="${CSS.escape(node.id)}"]`)) status.textContent = `Showing ${name(node)}`;
      else status.textContent = "Graph capacity reached. Focus this item to show its neighborhood.";
      (dialog.open ? dialog : inspector).querySelector<HTMLElement>(".explorer-evidence button")?.focus({ preventScroll: true });
    } else if (action === "more") {
      const old = relationshipLimit;
      relationshipLimit += 12;
      draw();
      (dialog.open ? dialog : inspector).querySelectorAll<HTMLElement>(".explorer-relation")[old]?.focus({ preventScroll: true });
    } else if (action === "more-results") {
      const old = searchLimit;
      searchLimit += 20;
      drawSearch();
      results.querySelectorAll<HTMLElement>("li button")[old]?.focus({ preventScroll: true });
    }
    else if (action === "close-search") closeSearch();
    else if (action === "expand-nearby") {
      const hidden = canvasRelationships(graph, selected).map(({ from, to }) => from === selected ? to : from)
        .filter((id) => !coordinates.has(id) && rowMatches(nodes.get(id)!));
      for (const id of new Set(hidden.slice(0, Math.min(12, 80 - shownCount())))) expanded.add(id);
      draw();
      status.textContent = `${shownCount()} items shown in the graph`;
    }
    else if (action === "root") { focus(graph.root); recenter(true); }
    else if (action === "graph" || action === "list") { clearTrace(); listMode = action === "list"; draw(); }
    else if (action === "details") openDetails(trigger);
    else if (action === "close") dialog.close();
    else if (action === "minimap") {
      if (event.detail === 0) { recenter(); return; }
      const map = pane.querySelector("[data-canvas-minimap]")!.getBoundingClientRect();
      const point = { x: bounds.x + (event.clientX - map.left) / map.width * bounds.width,
        y: bounds.y + (event.clientY - map.top) / map.height * bounds.height };
      camera = cameraAt(point, viewportSize(), camera.scale);
      scale();
    }
    else if (action === "fit" || action === "reset") recenter(action === "fit");
    else if (action === "in" || action === "out") {
      const size = viewportSize();
      camera = zoomAt(camera, { x: size.x / 2, y: size.y / 2 }, camera.scale * (action === "in" ? 1.28 : 1 / 1.28));
      scale();
    }
  });

  dialog.addEventListener("close", () => {
    closeDecision();
    if (!pane.hidden) returnTo?.()?.focus();
    returnTo = undefined;
  });
  narrow.addEventListener("change", () => { if (!narrow.matches && dialog.open) dialog.close(); });
  pane.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || dialog.open || results.hidden) return;
    event.preventDefault();
    closeSearch();
  });
  viewport.addEventListener("keydown", (event) => {
    const keys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const;
    const delta = keys[event.key as keyof typeof keys];
    if (!delta) return;
    event.preventDefault();
    if (event.target === viewport) {
      camera = { ...camera, x: camera.x - delta[0] * 60, y: camera.y - delta[1] * 60 };
      scale();
      return;
    }
    const before = (event.target as Element).getBoundingClientRect();
    const candidates = [...paneGraph.querySelectorAll<HTMLButtonElement>(".explorer-node")].flatMap((element) => {
      const after = element.getBoundingClientRect();
      const dx = after.x - before.x;
      const dy = after.y - before.y;
      const forward = dx * delta[0] + dy * delta[1];
      return forward > 1 ? [{ element, distance: Math.abs(dx) + Math.abs(dy) }] : [];
    }).sort((a, b) => a.distance - b.distance);
    candidates[0]?.element.focus();
  });
  function localPoint(event: MouseEvent) {
    const rect = viewport.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  viewport.addEventListener("wheel", (event) => {
    if (!graph) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode ? 22 : 1);
    camera = zoomAt(camera, localPoint(event), camera.scale * Math.exp(-delta * .0025));
    scale();
  }, { passive: false });
  viewport.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || (event.target as Element).closest("[data-canvas-action]")) return;
    if (pointers.size >= 2) return;
    pointers.set(event.pointerId, localPoint(event));
    viewport.setPointerCapture(event.pointerId);
    viewport.dataset.dragging = "";
  });
  viewport.addEventListener("pointermove", (event) => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const next = localPoint(event);
    const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const previousDistance = Math.hypot(before.x - other.x, before.y - other.y);
      const distance = Math.hypot(next.x - other.x, next.y - other.y);
      if (previousDistance > 1) camera = zoomAt(camera, { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 }, camera.scale * distance / previousDistance);
      camera = { ...camera, x: camera.x + (next.x - before.x) / 2, y: camera.y + (next.y - before.y) / 2 };
    } else camera = { ...camera, x: camera.x + next.x - before.x, y: camera.y + next.y - before.y };
    pointers.set(event.pointerId, next);
    scale();
  });
  viewport.addEventListener("lostpointercapture", (event) => {
    pointers.delete(event.pointerId);
    if (!pointers.size) delete viewport.dataset.dragging;
  });
  let lastSize: Point | undefined;
  new ResizeObserver(() => {
    const size = viewportSize();
    if (!size.x || !size.y) return;
    if (lastSize) camera = { ...camera, x: camera.x + (size.x - lastSize.x) / 2, y: camera.y + (size.y - lastSize.y) / 2 };
    lastSize = size;
    scale();
  }).observe(viewport);

  return {
    dismissSearch,
    openSearch() {
      if (!pane.hidden && graph && !searchOpen) { searchOpen = true; drawSearch(); }
    },
    render(next: CanvasGraph | undefined, currentFilters: Filters) {
      graph = next;
      if (filters?.query !== currentFilters.query) { searchLimit = 20; searchOpen = true; }
      filters = currentFilters;
      nodes = new Map(graph?.nodes.map((node) => [node.id, node]));
      const fragment = window.location.hash.split("/")[1];
      let requested = "";
      try { requested = fragment ? decodeURIComponent(fragment) : ""; } catch { /* Invalid addresses are treated as absent. */ }
      if (requested !== preset || !nodes.has(selected) || !rowMatches(nodes.get(selected)!)) {
        closeDecision();
        clearTrace();
        const nextId = nodes.get(requested);
        if (nextId && rowMatches(nextId)) selected = nextId.id;
        else selected = graph?.root ?? "";
        if (requested && requested !== selected) status.textContent = "The previous selection is unavailable under the current filters.";
        preset = requested;
        slots = new Map();
        layoutFocus = selected;
        expanded = new Set();
        selectedEdge = "";
        relationshipLimit = 12;
        graphShown = false;
      }
      draw();
    },
    restore(entry: unknown) {
      if (!entry || typeof entry !== "object" || !("factoryCanvas" in entry) || entry.factoryCanvas !== options.scope ||
        !("filters" in entry) || !location.hash.startsWith("#canvas")) return;
      options.setFilters(readFilters(JSON.stringify(entry.filters)));
    },
    close() { closeDecision(); if (dialog.open) dialog.close(); },
  };

  function dismissSearch() {
    if (!results.hidden) { searchOpen = false; drawSearch(); }
  }

  function clearTrace() {
    if (!traceCamera) return;
    camera = traceCamera;
    traceCamera = undefined;
    scale();
  }
}
