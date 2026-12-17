import { canvasLabel, canvasNeighborhood, canvasRelationships, type CanvasEdge, type CanvasGraph, type CanvasNode } from "./canvas-model";
import { facets, matchesFilters, readFilters, type Filters } from "./filters";
import { cameraAt, centered, mapBounds, placeRelationshipLabel, relationshipCurve, ringPoint, zoomAt, type Camera, type Point } from "./canvas-layout";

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
const glyph = (type: string) => `<svg class="explorer-glyph" aria-hidden="true"><use href="#icon-${type}"></use></svg>`;
const categories: Record<string, { label: string; icon: string }> = {
  workstream: { label: "Workstream", icon: "canvas" }, ticket: { label: "Work item", icon: "issue-open" },
  session: { label: "Session", icon: "terminal" }, question: { label: "Decision", icon: "message-circle-question-mark" },
  run: { label: "Run", icon: "circle-play" },
};
const radius = (node: CanvasNode, selected: boolean) => node.row.kind === "workstream" ? 35 : selected ? 33 : 25;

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
  let listMode = false;
  let relationshipLimit = 12;
  let searchLimit = 20;
  let camera: Camera = { x: 0, y: 0, scale: 1 };
  let preset = "";
  let graphShown = false;
  let geometryKey = "";
  let coordinates = new Map<string, Point>();
  let bounds = mapBounds([]);
  let expanded = new Set<string>();
  let slots = new Map<string, number>();
  let returnTo: (() => HTMLElement | null) | undefined;
  let back: { id: string; filters: Filters }[] = [];
  const pointers = new Map<number, Point>();
  const narrow = matchMedia(mobileWidth);

  pane.innerHTML = `<header class="explorer-heading"><div><h2 id="canvas-title" tabindex="-1">Dependency explorer</h2><p data-canvas-crumb class="explorer-crumb"></p></div>
    <div class="explorer-controls"><button class="cockpit-button" data-canvas-action="root">${glyph("canvas")} Workstream view</button>
    <div role="group" aria-label="Canvas view"><button class="cockpit-button" data-canvas-action="graph">Graph</button><button class="cockpit-button" data-canvas-action="list">List</button></div>
    <button class="cockpit-button explorer-details" data-canvas-action="details" aria-haspopup="dialog">Details</button></div></header>
    <div data-canvas-results class="explorer-search-results" hidden></div>
    <div class="explorer-frame"><div class="explorer-body"><div class="explorer-viewport" tabindex="0" role="region" aria-label="Workstream graph"><div data-canvas-graph></div></div>
    <div class="explorer-map-header"><span data-canvas-count></span><button class="cockpit-button" data-canvas-action="expand-nearby" hidden>Expand neighbors</button></div>
    <div class="explorer-scale" role="group" aria-label="Canvas zoom">
    <button class="cockpit-button" data-canvas-action="out" aria-label="Zoom out">−</button><output data-canvas-zoom>100%</output>
    <button class="cockpit-button" data-canvas-action="in" aria-label="Zoom in">+</button><button class="cockpit-button" data-canvas-action="fit">Fit</button>
    <button class="cockpit-button" data-canvas-action="reset" title="Center the selected item">Center</button><small data-canvas-overview hidden>Overview scale. Read labels in List or Details.</small></div>
    <button class="explorer-minimap" data-canvas-action="minimap" aria-label="Overview map. Click to center this area" type="button"><svg data-canvas-minimap aria-hidden="true"></svg></button>
    <div class="explorer-list" data-canvas-list hidden></div></div>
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
    const peers = relationships.map((edge) => {
      const peer = nodes.get(edge.from === selected ? edge.to : edge.from)!;
      return { edge, peer, blocked: blockingFilters(peer) };
    }).sort((a, b) => Number(a.blocked.length > 0) - Number(b.blocked.length > 0));
    const rows = peers.slice(0, relationshipLimit).map(({ edge, peer, blocked }) => {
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
    const category = categories[focused.row.kind] ?? categories.ticket;
    const itemKey = focused.target?.match(/\/(issues|pull)\/([1-9]\d*)$/u);
    return `${last ? button(last, `Back to ${name(last)}`, "back") : ""}<div class="explorer-inspector-type">${glyph(category.icon)} ${itemKey ? `${itemKey[1] === "pull" ? "Pull request" : "Issue"} #${itemKey[2]}` : category.label}</div>
      <h3 tabindex="-1" data-canvas-heading>${title(focused)}</h3>
      <p class="explorer-node-status" data-state="${escape(focused.status)}">${escape(nodeState[focused.status] ?? focused.status)}</p>
      ${focused.note ? `<p class="explorer-note">${escape(canvasLabel(focused.note))}</p>` : ""}
      ${decisionLink ? `<p>${decisionLink}</p>` : ""}${options.evidence(focused)}
      ${evidence}${focused.blockers?.length ? `<section><h4>Reported blockers</h4><ul>${focused.blockers.map((label) => `<li>${escape(canvasLabel(label))}</li>`).join("")}</ul></section>` : ""}
      ${rows ? `<section><h4>Relationships</h4><ul class="explorer-relationships">${rows}</ul>
        ${relationships.length > relationshipLimit ? `<button type="button" class="cockpit-button" data-canvas-action="more">Show more relationships</button>` : ""}</section>` : ""}
      ${focused.source ? `<p class="explorer-source">${link("Open source", focused.source)}</p>` : ""}`;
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
    return canvasNeighborhood(graph!, selected, visible, expanded, selected === graph!.root ? 13 : 30);
  }

  function drawGraph(visible: Set<string>) {
    if (!graph) return;
    const neighborhood = neighborhoodFor(visible);
    const key = JSON.stringify([selected, layoutFocus, neighborhood.nodes.map(({ id, title, status }) => [id, title, status]),
      neighborhood.edges.map(({ id, state }) => [id, state])]);
    const adjacency = canvasRelationships(graph, selected).filter(({ from, to }) => visible.has(from === selected ? to : from));
    const available = new Set(adjacency.map(({ from, to }) => from === selected ? to : from)).size + 1;
    const shown = neighborhood.nodes.length;
    one("[data-canvas-count]").textContent = `${shown} shown${available > shown ? ` of ${available} nearby` : ""}`;
    one('[data-canvas-action="expand-nearby"]').hidden = available <= shown || shown >= 80;
    if (geometryKey !== key) {
      geometryKey = key;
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
      paneGraph.innerHTML = `<svg class="explorer-map" width="100%" height="100%" aria-label="Workstream map">
        <defs><marker id="explorer-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5 0 10z"/></marker></defs>
        <g data-canvas-scene><g class="explorer-edges" aria-hidden="true">${relationships.map(({ line }) => line).join("")}</g>${neighborhood.nodes.map((node) => {
          const point = coordinates.get(node.id)!;
          const active = node.id === selected;
          const group = categories[node.row.kind] ?? categories.ticket;
          const tone = node.status === "blocked" ? "blocked" : node.status === "awaiting-owner" ? "attention" : node.row.kind;
          const state = escape(nodeState[node.status] ?? node.status);
          return `<foreignObject x="${point.x - 88}" y="${point.y - 42}" width="176" height="124"><button class="explorer-node" data-canvas-id="${escape(node.id)}" data-canvas-action="node" tabindex="${active ? "0" : "-1"}"
            data-tone="${tone}" data-kind="${node.row.kind}" aria-pressed="${active}" aria-label="${state} ${title(node)}" type="button" title="${title(node)}">
            <span class="explorer-node-orb">${glyph(group.icon)}</span><strong>${title(node)}</strong></button></foreignObject>`;
        }).join("")}<g class="explorer-edge-labels" aria-hidden="true">${relationships.map(({ label }) => label).join("")}</g></g></svg>`;
      const mini = pane.querySelector("[data-canvas-minimap]")!;
      mini.setAttribute("viewBox", `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`);
      mini.setAttribute("preserveAspectRatio", "none");
      mini.innerHTML = neighborhood.nodes.map(({ id, row }) => {
        const point = coordinates.get(id)!;
        return `<circle cx="${point.x}" cy="${point.y}" r="${id === selected ? 15 : 10}" data-kind="${row.kind}"${id === selected ? ' class="selected"' : ""}/>`;
      }).join("") + '<rect data-minimap-view rx="6" />';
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
    if (listMode) {
      const page = neighborhoodFor(visible);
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

  const shownCount = () => coordinates.size;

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
      const zone = trigger.closest<HTMLElement>("[data-canvas-list]");
      selectedEdge = id;
      draw();
      if (narrow.matches && !dialog.open) {
        const opener = zone?.querySelector<HTMLElement>(`[data-canvas-action="edge"][data-canvas-id="${CSS.escape(id)}"]`);
        openDetails(opener ?? one('[data-canvas-action="details"]'));
      }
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
    else if (action === "expand-nearby") {
      const hidden = canvasRelationships(graph, selected).map(({ from, to }) => from === selected ? to : from)
        .filter((id) => !coordinates.has(id) && rowMatches(nodes.get(id)!));
      for (const id of new Set(hidden.slice(0, Math.min(12, 80 - shownCount())))) expanded.add(id);
      draw();
      status.textContent = `${shownCount()} items shown in the graph`;
    }
    else if (action === "root") { focus(graph.root); recenter(true); }
    else if (action === "graph" || action === "list") { listMode = action === "list"; draw(); }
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
    if (!pane.hidden) returnTo?.()?.focus();
    returnTo = undefined;
  });
  narrow.addEventListener("change", () => { if (!narrow.matches && dialog.open) dialog.close(); });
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
        graphShown = false;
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
