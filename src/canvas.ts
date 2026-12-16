import { canvasLabel, canvasNeighborhood, canvasRelationships, type CanvasEdge, type CanvasGraph, type CanvasNode } from "./canvas-model";
import { facets, matchesFilters, readFilters, type Filters } from "./filters";

const escape = (value: string) => value.replace(/[&<>"']/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const name = (node: CanvasNode) => canvasLabel(node.title) || node.title;
const title = (node: CanvasNode) => escape(name(node));
const edgeState = { blocked: "Blocking", "base-available": "Base available", satisfied: "Satisfied",
  unverified: "Status unverified", conflict: "Conflicting records" };
const nodeState: Record<string, string> = { "awaiting-owner": "Awaiting owner", done: "Finished", active: "In progress",
  open: "Open decision", workstream: "Workstream", reference: "Referenced work item", unknown: "Status unknown" };
const relation = (edge: CanvasEdge, focus: string) => edge.kind === "depends-on" ? edge.from === focus ? "Depends on" :
  edge.state === "blocked" ? "Blocks" : "Prerequisite for" : edge.kind === "decision-for" ? edge.from === focus ? "Decision for" : "Decision" :
  edge.kind === "run-for" ? edge.from === focus ? "Run for" : "Run" : edge.from === focus ? "Belongs to" : "Work item";
const link = (label: string, href: string) => `<a href="${escape(href)}" target="_blank" rel="noreferrer">${label}</a>`;
const mobileWidth = "(max-width: 959px)";
const spacing = 115;
const box = 205;

type Options = {
  scope: string;
  setFilters(filters: Filters): void;
  evidence(node: CanvasNode): string;
};

export function setupCanvas(pane: HTMLElement, options: Options) {
  let graph: CanvasGraph | undefined;
  let filters: Filters;
  let nodes = new Map<string, CanvasNode>();
  let selected = "";
  let layoutFocus = "";
  let selectedEdge = "";
  let listMode = matchMedia(mobileWidth).matches;
  let relationshipLimit = 12;
  let searchLimit = 20;
  let zoom = 100;
  let preset = "";
  let graphShown = false;
  let geometryKey = "";
  const width = 935;
  let height = 480;
  let expanded = new Set<string>();
  let slots = new Map<string, { side: number; row: number }>();
  let returnTo: (() => HTMLElement | null) | undefined;
  let back: { id: string; filters: Filters }[] = [];
  let drag: { pointer: number; x: number; y: number; left: number; top: number } | undefined;
  const narrow = matchMedia(mobileWidth);

  pane.innerHTML = `<header class="explorer-heading"><div><p data-canvas-crumb class="explorer-crumb"></p><h2 id="canvas-title" tabindex="-1">Dependency explorer</h2></div>
    <div class="explorer-controls"><button class="cockpit-button" data-canvas-action="root">Workstream view</button>
    <div role="group" aria-label="Canvas view"><button class="cockpit-button" data-canvas-action="graph">Graph</button><button class="cockpit-button" data-canvas-action="list">List</button></div>
    <button class="cockpit-button explorer-details" data-canvas-action="details" aria-haspopup="dialog">Details</button></div></header>
    <div data-canvas-results class="explorer-search-results" hidden></div>
    <div class="explorer-frame"><div class="explorer-body"><div class="explorer-scale" role="group" aria-label="Canvas zoom">
    <button class="cockpit-button" data-canvas-action="out" aria-label="Zoom out">−</button><output data-canvas-zoom>100%</output>
    <button class="cockpit-button" data-canvas-action="in" aria-label="Zoom in">+</button><button class="cockpit-button" data-canvas-action="fit">Fit</button>
    <button class="cockpit-button" data-canvas-action="reset">Reset view</button><small data-canvas-overview hidden>Overview scale. Read labels in List or Details.</small></div>
    <div class="explorer-viewport" tabindex="0" role="region" aria-label="Workstream graph"><div data-canvas-graph></div></div><div class="explorer-list" data-canvas-list hidden></div></div>
    <aside class="explorer-inspector" aria-label="Canvas inspector"></aside></div>
    <p class="sr-only" data-canvas-status role="status"></p>
    <dialog class="explorer-drawer" aria-label="Canvas inspector"><button class="cockpit-button" data-canvas-action="close" autofocus>Close details</button><div data-canvas-drawer></div></dialog>`;
  const one = <T extends HTMLElement>(selector: string) => pane.querySelector<T>(selector)!;
  const viewport = one(".explorer-viewport");
  const paneGraph = one("[data-canvas-graph]");
  const paneList = one("[data-canvas-list]");
  const results = one("[data-canvas-results]");
  const inspector = one("aside");
  const dialog = one<HTMLDialogElement>("dialog");
  const status = one("[data-canvas-status]");

  const rowMatches = (node: CanvasNode, query = "") => node.id === graph?.root || matchesFilters(node.row, { ...filters, query }, "canvas");
  const button = (node: CanvasNode, label = name(node), action = "node") =>
    `<button type="button" class="cockpit-button" data-canvas-action="${action}" data-canvas-id="${escape(node.id)}"${action === "node" ? ` aria-pressed="${node.id === selected}"` : ""}>${escape(label)}</button>`;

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
    const rows = relationships.slice(0, relationshipLimit).map((edge) => {
      const peer = nodes.get(edge.from === selected ? edge.to : edge.from)!;
      const blocked = blockingFilters(peer);
      return `<li><button type="button" class="explorer-relation" data-canvas-action="edge" data-canvas-id="${escape(edge.id)}" aria-pressed="${selectedEdge === edge.id}">
        <span>${relation(edge, selected)}</span><strong>${title(peer)}</strong></button>${blocked.length ? `<small>Hidden by ${escape(blocked.join(", "))}</small>` : ""}</li>`;
    }).join("");
    const active = graph?.edges.find(({ id }) => id === selectedEdge);
    let evidence = "";
    if (active) {
      const peer = nodes.get(active.to === selected ? active.from : active.to)!;
      const sources = active.source ? [active.source, ...active.otherSources ?? []] : [];
      const neighboring = active.from !== selected && active.to !== selected;
      const from = nodes.get(active.from)!;
      evidence = `<section class="explorer-evidence"><h4>${neighboring ? `${title(from)} · ` : ""}${relation(active, neighboring ? active.from : selected)} ${title(peer)}</h4>
        ${active.state ? `<p>${edgeState[active.state]}</p>` : ""}
        ${sources.map((source, index) => `<p>${escape(source.excerpt)}</p><p>${link(index === 0 ? "Dependency source" : "Other recorded source", source.url)}</p>`).join("")}
        ${!sources.length && from.source ? `<p>${link("Work item source", from.source)}</p>` : ""}
        ${button(peer, rowMatches(peer) ? `Focus ${name(peer)}` : `Clear blocking filters and focus ${name(peer)}`, rowMatches(peer) ? "node" : "reveal")}
        ${rowMatches(peer) ? button(peer, `Show ${name(peer)} in graph`, "expand") : ""}</section>`;
    }
    const decisionPeers = relationships.filter((edge) => edge.kind === "decision-for").flatMap((edge) => {
      const node = nodes.get(edge.from);
      return node?.questionId && node.id !== selected ? [node] : [];
    });
    const question = focused.questionId ?? decisionPeers[0]?.questionId;
    const decisionLink = question ? `<a href="#decisions/${encodeURIComponent(question)}">Open decision</a>` :
      focused.hold ? `<a href="#decisions/hold-${focused.hold}">Open decision</a>` : "";
    return `${last ? button(last, `Back to ${name(last)}`, "back") : ""}<h3 tabindex="-1" data-canvas-heading>${title(focused)}</h3>
      <p class="explorer-node-status" data-state="${escape(focused.status)}">${escape(nodeState[focused.status] ?? focused.status)}</p>
      ${focused.note ? `<p class="explorer-note">${escape(canvasLabel(focused.note))}</p>` : ""}
      ${decisionLink ? `<p>${decisionLink}</p>` : ""}${options.evidence(focused)}
      ${evidence}${focused.blockers?.length ? `<section><h4>Reported blockers</h4><ul>${focused.blockers.map((label) => `<li>${escape(canvasLabel(label))}</li>`).join("")}</ul></section>` : ""}
      ${rows ? `<section><h4>Relationships</h4><ul class="explorer-relationships">${rows}</ul>
        ${relationships.length > relationshipLimit ? `<button type="button" class="cockpit-button" data-canvas-action="more">Show more relationships</button>` : ""}</section>` : ""}
      ${focused.source ? `<p class="explorer-source">${link("Open source", focused.source)}</p>` : ""}`;
  }

  function position(node: CanvasNode, focus: string, edges: CanvasEdge[]) {
    if (node.id === layoutFocus) return { x: 355, y: 58 };
    let slot = slots.get(node.id);
    if (!slot) {
      const role = edges.find(({ from, to, kind }) => kind === "depends-on" && (from === focus && to === node.id || to === focus && from === node.id));
      const side = role?.from === focus ? 0 : 1;
      const used = new Set([...slots.values()].filter((value) => value.side === side).map(({ row }) => row));
      let row = 0;
      while (used.has(row)) row++;
      slot = { side, row };
      slots.set(node.id, slot);
    }
    return { x: slot.side === 0 ? 20 : 705, y: 58 + slot.row * spacing };
  }

  function scale() {
    const svg = paneGraph.querySelector("svg");
    svg?.setAttribute("width", String(Math.round(width * zoom / 100)));
    svg?.setAttribute("height", String(Math.round(height * zoom / 100)));
    svg?.classList.toggle("explorer-overview-map", zoom < 66);
    one("[data-canvas-overview]").hidden = zoom >= 66;
    one("[data-canvas-zoom]").textContent = `${zoom}%`;
  }

  function drawGraph(visible: Set<string>) {
    if (!graph) return;
    const neighborhood = canvasNeighborhood(graph, selected, visible, expanded);
    const key = `${selected}/${[...expanded].join("/")}/${neighborhood.nodes.map(({ id, title, status }) => `${id}/${title}/${status}`).join("/")}/${neighborhood.edges.map(({ id, state }) => `${id}/${state}`).join("/")}`;
    if (geometryKey !== key) {
      geometryKey = key;
      const coordinates = new Map(neighborhood.nodes.map((node) => [node.id, position(node, selected, neighborhood.edges)]));
      height = Math.max(435, ...[...coordinates.values()].map(({ y }) => y + spacing));
      const pair = new Set(neighborhood.edges.map(({ from, to }) => `${from}\n${to}`));
      const lines = neighborhood.edges.map((edge) => {
        const from = coordinates.get(edge.from)!;
        const to = coordinates.get(edge.to)!;
        const right = from.x < to.x;
        const sameColumn = from.x === to.x;
        const reciprocal = pair.has(`${edge.to}\n${edge.from}`);
        const clockwise = edge.from < edge.to;
        const rightSide = !reciprocal || clockwise;
        const x1 = from.x + (sameColumn ? rightSide ? box : 0 : right ? box : 0);
        const x2 = to.x + (sameColumn ? rightSide ? box : 0 : right ? 0 : box);
        const offset = reciprocal && !sameColumn ? clockwise ? 15 : -15 : 0;
        const y1 = from.y + 38 + offset;
        const y2 = to.y + 38 + offset;
        const bend = sameColumn ? x1 + (rightSide ? 16 : -16) : (x1 + x2) / 2;
        const label = edge.kind === "depends-on" ? "Depends on" : edge.kind === "decision-for" ? "Decision for" : edge.kind === "run-for" ? "Run for" : "Belongs to";
        return `<g data-canvas-action="edge" data-canvas-id="${escape(edge.id)}" data-incident="${edge.from === selected || edge.to === selected}">
          <path d="M${x1} ${y1} C${bend} ${y1},${bend} ${y2},${x2} ${y2}" marker-end="url(#explorer-arrow)"/>
          <text x="${sameColumn ? rightSide ? bend - 3 : bend + 3 : bend}" y="${(y1+y2)/2 - 7}" text-anchor="${sameColumn ? rightSide ? "end" : "start" : "middle"}">${label}</text></g>`;
      });
      paneGraph.innerHTML = `<svg class="explorer-map" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
        <defs><marker id="explorer-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5 0 10z"/></marker></defs>
        <g class="explorer-edges" aria-hidden="true">${lines.join("")}</g>${neighborhood.nodes.map((node) => {
          const point = coordinates.get(node.id)!;
          return `<foreignObject x="${point.x}" y="${point.y}" width="${box}" height="76"><button class="explorer-node" data-canvas-id="${escape(node.id)}" data-canvas-action="node" tabindex="${node.id === selected ? "0" : "-1"}"
            aria-pressed="${node.id === selected}" aria-label="${escape(nodeState[node.status] ?? node.status)} ${title(node)}" type="button" title="${title(node)}"><span>${escape(nodeState[node.status] ?? node.status)}</span><strong>${title(node)}</strong></button></foreignObject>`;
        }).join("")}</svg>`;
      scale();
    }
    const edge = graph.edges.find(({ id }) => id === selectedEdge);
    for (const item of paneGraph.querySelectorAll<HTMLElement>("[data-canvas-id]")) {
      const id = item.dataset.canvasId;
      item.classList.toggle("explorer-highlight", Boolean(edge && (edge.id === id || edge.from === id || edge.to === id)));
    }
  }

  function draw(focusHeading = false) {
    const focused = nodes.get(selected);
    if (!graph || !focused) {
      results.hidden = true;
      paneGraph.replaceChildren();
      paneList.replaceChildren();
      inspector.replaceChildren();
      one("[data-canvas-drawer]").replaceChildren();
      if (dialog.open) dialog.close();
      geometryKey = "";
      return;
    }
    const root = nodes.get(graph.root);
    one("[data-canvas-crumb]").textContent = `Workstreams / ${root?.title ?? "Workstream"}${focused.id !== graph.root ? ` / ${name(focused)}` : ""}`;
    const visible = new Set(graph.nodes.filter((node) => rowMatches(node)).map(({ id }) => id));
    const relationships = canvasRelationships(graph, selected);
    viewport.hidden = listMode;
    paneList.hidden = !listMode;
    one(".explorer-scale").hidden = listMode;
    one('[data-canvas-action="graph"]').setAttribute("aria-pressed", String(!listMode));
    one('[data-canvas-action="list"]').setAttribute("aria-pressed", String(listMode));
    drawGraph(visible);
    if (!listMode && !graphShown) {
      graphShown = true;
      requestAnimationFrame(() => {
        if (pane.hidden || viewport.hidden) { graphShown = false; return; }
        zoom = Math.min(100, Math.max(50, Math.floor(viewport.clientWidth / width * 100)));
        scale();
        viewport.scrollLeft = Math.max(0, (355 + box / 2) * zoom / 100 - viewport.clientWidth / 2);
      });
    }
    if (listMode) {
      const page = canvasNeighborhood(graph, selected, visible, expanded);
      const neighboring = page.edges.filter((edge) => edge.from !== selected && edge.to !== selected);
      paneList.innerHTML = `<h3>Shown work items</h3><ul>${page.nodes.map((node) => `<li>${button(node)}<small>${escape(nodeState[node.status] ?? node.status)}</small></li>`).join("")}</ul>
        ${neighboring.length ? `<h3>Relationships between neighbors</h3><ul>${neighboring.map((edge) =>
          `<li><button class="cockpit-button" data-canvas-action="edge" data-canvas-id="${escape(edge.id)}" aria-pressed="${selectedEdge === edge.id}">${title(nodes.get(edge.from)!)} · ${relation(edge, edge.from)} ${title(nodes.get(edge.to)!)}</button></li>`).join("")}</ul>` : ""}`;
    }
    const markup = inspectMarkup(focused, relationships);
    const active = document.activeElement as HTMLElement | null;
    const remembered = active?.dataset.canvasAction && active.dataset.canvasId ? [active.dataset.canvasAction, active.dataset.canvasId] : undefined;
    if (inspector.innerHTML !== markup) inspector.innerHTML = markup;
    const drawer = one("[data-canvas-drawer]");
    if (dialog.open && drawer.innerHTML !== markup) drawer.innerHTML = markup;
    const matches = filters.query.trim() ? graph.nodes.filter((node) => node.id !== graph!.root &&
      matchesFilters(node.row, { ...filters, kinds: null, statuses: null, workstreams: null, devices: null, archive: "all", hideFinished: false }, "canvas")) : [];
    results.hidden = !filters.query.trim();
    results.innerHTML = results.hidden ? "" : `<h3>Canvas search results <small>${matches.length}</small></h3>${matches.length ? `<ul>${matches.slice(0, searchLimit).map((node) => {
      const blocked = blockingFilters(node);
      return `<li>${rowMatches(node) ? button(node) : `<strong>${title(node)}</strong><small>Hidden by ${escape(blocked.join(", "))}</small>${button(node, `Clear blocking filters and focus ${name(node)}`, "reveal")}`}</li>`;
    }).join("")}</ul>` : "<p>No work matches this search.</p>"}${matches.length > searchLimit ? '<button class="cockpit-button" data-canvas-action="more-results">Show more results</button>' : ""}`;
    const target = dialog.open ? dialog : inspector;
    if (focusHeading) target.querySelector<HTMLElement>("[data-canvas-heading]")?.focus({ preventScroll: true });
    else if (active && !active.isConnected && remembered) {
      target.querySelector<HTMLElement>(`[data-canvas-action="${CSS.escape(remembered[0])}"][data-canvas-id="${CSS.escape(remembered[1])}"]`)?.focus({ preventScroll: true });
    }
  }

  function focus(id: string, push = true) {
    if (!nodes.has(id) || id === selected) return;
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
    status.textContent = `Selected ${name(nodes.get(id)!)}`;
  }

  function openDetails(opener: HTMLElement) {
    if (!narrow.matches || dialog.open || !nodes.has(selected)) return;
    const zone = opener.closest<HTMLElement>("[data-canvas-list], [data-canvas-results], [data-canvas-graph]");
    const id = opener.dataset.canvasId;
    returnTo = () => opener.isConnected && !opener.closest("[hidden]") ? opener :
      (id && zone && !zone.closest("[hidden]") ? zone.querySelector<HTMLElement>(`[data-canvas-id="${CSS.escape(id)}"]`) : null) ??
      one('[data-canvas-action="details"]');
    dialog.showModal();
    draw();
  }

  pane.addEventListener("click", (event) => {
    const trigger = (event.target as Element).closest<HTMLElement>("[data-canvas-action]");
    if (!trigger || !graph) return;
    const { canvasAction: action, canvasId: id } = trigger.dataset;
    const node = id && nodes.get(id);
    if (action === "node" && node) {
      const zone = trigger.closest<HTMLElement>("[data-canvas-list], [data-canvas-results], [data-canvas-graph]");
      focus(node.id);
      if (narrow.matches && !dialog.open) {
        const opener = trigger.isConnected ? trigger : zone?.querySelector<HTMLElement>(`[data-canvas-action="node"][data-canvas-id="${CSS.escape(node.id)}"]`);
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
      selectedEdge = id;
      draw();
      if (narrow.matches && !dialog.open) openDetails(one('[data-canvas-action="details"]'));
      const area = dialog.open ? dialog : inspector;
      area.querySelector<HTMLElement>(".explorer-evidence button")?.focus({ preventScroll: true });
    } else if (action === "expand" && node) {
      expanded.add(node.id);
      draw();
      if (paneGraph.querySelector(`[data-canvas-id="${CSS.escape(node.id)}"]`)) status.textContent = `Showing ${name(node)}`;
      else status.textContent = "Graph capacity reached. Focus this item to show its neighborhood.";
      (dialog.open ? dialog : inspector).querySelector<HTMLElement>(".explorer-evidence [data-canvas-action=expand]")?.focus({ preventScroll: true });
    } else if (action === "more") {
      const old = relationshipLimit;
      relationshipLimit += 12;
      draw();
      (dialog.open ? dialog : inspector).querySelectorAll<HTMLElement>(".explorer-relation")[old]?.focus({ preventScroll: true });
    } else if (action === "more-results") { searchLimit += 20; draw(); }
    else if (action === "root") focus(graph.root);
    else if (action === "graph" || action === "list") { listMode = action === "list"; draw(); }
    else if (action === "details") openDetails(trigger);
    else if (action === "close") dialog.close();
    else if (action === "fit" || action === "reset" || action === "in" || action === "out") {
      if (action === "fit") zoom = Math.min(100, Math.max(1, Math.floor(Math.min(viewport.clientWidth / width, viewport.clientHeight / height) * 100)));
      else if (action === "reset") zoom = 100;
      else zoom = Math.min(175, Math.max(25, zoom + (action === "in" ? 15 : -15)));
      scale();
      if (action === "fit" || action === "reset") viewport.scrollTo(Math.max(0, (355 + box / 2) * zoom / 100 - viewport.clientWidth / 2), 0);
    }
  });

  dialog.addEventListener("close", () => {
    if (!pane.hidden) returnTo?.()?.focus();
    returnTo = undefined;
  });
  narrow.addEventListener("change", () => { if (!narrow.matches && dialog.open) dialog.close(); });
  viewport.addEventListener("keydown", (event) => {
    const keys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const;
    const delta = keys[event.key as keyof typeof keys];
    if (!delta) return;
    event.preventDefault();
    if (event.target === viewport) { viewport.scrollBy(delta[0] * 60, delta[1] * 60); return; }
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
  viewport.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0 || (event.target as Element).closest("[data-canvas-action]")) return;
    drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener("pointermove", (event) => {
    if (drag?.pointer === event.pointerId) viewport.scrollTo(drag.left + drag.x - event.clientX, drag.top + drag.y - event.clientY);
  });
  viewport.addEventListener("lostpointercapture", () => { drag = undefined; });

  return {
    render(next: CanvasGraph | undefined, currentFilters: Filters) {
      graph = next;
      if (filters?.query !== currentFilters.query) searchLimit = 20;
      filters = currentFilters;
      nodes = new Map(graph?.nodes.map((node) => [node.id, node]));
      const fragment = window.location.hash.split("/")[1];
      let requested = "";
      try { requested = fragment ? decodeURIComponent(fragment) : ""; } catch { /* Invalid addresses are treated as absent. */ }
      if (requested !== preset || !nodes.has(selected) || !rowMatches(nodes.get(selected)!)) {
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
      }
      draw();
    },
    restore(entry: unknown) {
      if (!entry || typeof entry !== "object" || !("factoryCanvas" in entry) || entry.factoryCanvas !== options.scope ||
        !("filters" in entry) || !location.hash.startsWith("#canvas")) return;
      options.setFilters(readFilters(JSON.stringify(entry.filters)));
    },
    close() { if (dialog.open) dialog.close(); },
  };
}
