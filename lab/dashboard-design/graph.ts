// The Flow canvas, used by the Flow and the Desk. It lays the workstream's
// dependency chains out left to right: a decision or prerequisite on the left,
// what it unblocks on the right. Boxes are real buttons in columns and the
// arrows are drawn from their measured positions, so the same markup runs top
// to bottom on a phone. A line's style carries the recorded state of the
// relationship, and a large fan-out of similar prerequisites is one stack.
import { edgeStates, esc, icon, kinds, reference, type Ask, type EdgeState, type Item, type Model, type Wait } from "./shared";

type Line = EdgeState | "text" | "ask";
export type GraphNode = { key: string; layer: number; before: { node: GraphNode; line: Line }[]; after: GraphNode[] } &
  ({ type: "item"; item: Item } | { type: "ask"; ask: Ask } | { type: "outside"; label: string } | { type: "stack"; state: EdgeState; waits: Wait[]; owner: Item });
export type Graph = ReturnType<typeof buildGraph>;

export function buildGraph(model: Model) {
  const nodes = new Map<string, GraphNode>();
  const node = (key: string, make: () => Record<string, unknown>) => {
    if (!nodes.has(key)) nodes.set(key, { key, layer: 0, before: [], after: [], ...make() } as GraphNode);
    return nodes.get(key)!;
  };
  const edge = (from: GraphNode, to: GraphNode, line: Line) => {
    if (from === to || to.before.some(({ node }) => node === from)) return;
    to.before.push({ node: from, line });
    from.after.push(to);
  };
  const itemNode = (item: Item) => node(item.id, () => ({ type: "item", item }));
  for (const ask of model.asks) if (ask.item) edge(node("ask~" + ask.id, () => ({ type: "ask", ask })), itemNode(ask.item), "ask");
  // A prerequisite that nothing else touches is a leaf. Four or more leaves in one state become a stack.
  const leaf = (wait: Wait) => wait.item !== undefined && !wait.item.waits.length && !wait.item.asks.length &&
    model.items.filter(({ waits }) => waits.some((other) => other.item === wait.item)).length === 1;
  for (const item of model.items) {
    if (item.archived || !item.waits.length) continue;
    const to = itemNode(item);
    const leaves = Map.groupBy(item.waits.filter(leaf), ({ state }) => state);
    for (const wait of item.waits) {
      const group = leaves.get(wait.state);
      if (group && group.length >= 4 && group.includes(wait)) {
        edge(node(`stack~${item.id}~${wait.state}`, () => ({ type: "stack", state: wait.state, waits: group, owner: item })), to, wait.state);
      } else edge(wait.item ? itemNode(wait.item) : node("x~" + wait.key, () => ({ type: "outside", label: wait.label })), to, wait.state);
    }
  }
  // Longest path from the left. A reported cycle stays visible and cannot loop: a box already on the path keeps its column.
  const depth = (current: GraphNode, path: Set<GraphNode>): number => {
    if (path.has(current)) return 0;
    path.add(current);
    const value = current.before.length ? 1 + Math.max(...current.before.map(({ node }) => depth(node, path))) : 0;
    path.delete(current);
    return value;
  };
  for (const current of nodes.values()) current.layer = depth(current, new Set());
  // Whatever waits on nothing sits right before what it unblocks, which keeps its arrow short.
  for (const current of nodes.values()) {
    if (!current.before.length && current.after.length) current.layer = Math.max(0, Math.min(...current.after.map(({ layer }) => layer)) - 1);
  }
  const layers: GraphNode[][] = [];
  for (const current of nodes.values()) (layers[current.layer] ??= []).push(current);
  const position = new Map<GraphNode, number>();
  const mean = (current: GraphNode, near: GraphNode[]) => {
    const placed = near.filter((other) => position.has(other));
    return placed.length ? placed.reduce((sum, other) => sum + position.get(other)!, 0) / placed.length : Number.MAX_SAFE_INTEGER;
  };
  const compact = layers.filter(Boolean);
  compact.forEach((layer, index) => {
    if (index) layer.sort((a, b) => mean(a, a.before.map(({ node }) => node)) - mean(b, b.before.map(({ node }) => node)));
    layer.forEach((current, row) => position.set(current, row));
  });
  return { nodes, layers: compact };
}

function box(current: GraphNode) {
  const relation = [current.before.length ? "waits on " + current.before.length : "", current.after.length ? "unblocks " + current.after.length : ""].filter(Boolean).join(" · ");
  let [kind, glyph, label, title, extra, select] = ["outside", "outside", "Reported, no verified link", "", "", ""];
  if (current.type === "ask") [kind, glyph, label, title, select] = ["you", "you", "Your decision", current.ask.title, current.key];
  else if (current.type === "outside") title = current.label;
  else if (current.type === "stack") {
    const state = edgeStates[current.state];
    [kind, glyph, label, select] = [state.tone, state.icon, `${current.waits.length} ${state.label.toLowerCase()}`, current.key];
    title = current.waits.slice(0, 2).map(({ label }) => label).join(", ") + ` and ${current.waits.length - 2} more`;
  } else {
    const { item } = current;
    [kind, glyph, label, title, select] = [item.kind, kinds[item.kind].icon, kinds[item.kind].label, item.title, item.id];
    extra = reference(item) + (item.harness ? `<span class="node-worker">${icon("session")}${esc(item.harness)}</span>` : "");
  }
  const tag = select ? "button" : "div";
  return `<li><${tag} ${select ? 'type="button" aria-pressed="false"' : ""} class="node k-${kind} node-${current.type}" ${current.type === "item" ? `id="row-${esc(current.key)}"` : ""}
    data-node="${esc(current.key)}" ${select ? `data-select="${esc(select)}" data-key="node-${esc(current.key)}"` : ""}>
    <span class="node-kind">${icon(glyph)}${label}${extra}</span>
    <span class="node-title">${esc(title)}</span>
    ${relation ? `<span class="node-relation">${relation}</span>` : ""}
  </${tag}></li>`;
}

/** One legend for both canvases: a sample of each line style in use, with its meaning. */
export function legendHtml(used: ReadonlySet<string>) {
  const items = (["ask", "blocked", "conflict", "base-available", "unverified", "satisfied", "text"] as Line[]).filter((line) => used.has(line)).map((line) =>
    `<li><svg class="legend-line" viewBox="0 0 34 8" aria-hidden="true"><path class="edge edge-${line}" d="M1 4H27"/><path class="edge-head edge-${line}" d="M33 4l-7-4v8z"/></svg>${
      line === "ask" ? "Waits for your decision" : edgeStates[line].label}</li>`).join("");
  return items ? `<ul class="legend" aria-label="Line styles">${items}</ul>` : "";
}

export function graphHtml(graph: Graph) {
  if (!graph.nodes.size) return "";
  return `<div class="graph" data-graph>
    <svg class="edges" aria-hidden="true" focusable="false"></svg>
    ${graph.layers.map((layer, index) => `<ol class="layer" aria-label="Step ${index + 1} of ${graph.layers.length}">${layer.map(box).join("")}</ol>`).join("")}
  </div>${legendHtml(new Set([...graph.nodes.values()].flatMap(({ before }) => before.map(({ line }) => line))))}`;
}

/** Draws the arrows and keeps them in place when the canvas resizes. Returns a function that marks a selection. */
export function wireGraph(root: HTMLElement, graph: Graph) {
  const canvas = root.querySelector<HTMLElement>("[data-graph]");
  if (!canvas) return () => {};
  const svg = canvas.querySelector<SVGSVGElement>("svg.edges")!;
  const element = new Map([...canvas.querySelectorAll<HTMLElement>("[data-node]")].map((button) => [button.dataset.node!, button]));
  let selected = "";
  function draw() {
    const frame = canvas!.getBoundingClientRect();
    const vertical = getComputedStyle(canvas!).flexDirection === "column";
    svg.setAttribute("viewBox", `0 0 ${frame.width} ${frame.height}`);
    let lane = 0;
    let quiet = "";
    let hot = "";
    for (const to of graph.nodes.values()) {
      for (const { node: from, line } of to.before) {
        const a = element.get(from.key)!.getBoundingClientRect();
        const b = element.get(to.key)!.getBoundingClientRect();
        const y1 = a.top - frame.top + a.height / 2;
        const y2 = b.top - frame.top + b.height / 2;
        const x2 = b.left - frame.left;
        let path: string;
        let head = `M${x2} ${y2}l-7-4v8z`;
        if (vertical) {
          // On a phone the arrows run down a margin on the left, like a branch graph.
          const x = Math.max(3, x2 - 10 - (lane++ % 3) * 7);
          path = `M${x2} ${y1}H${x + 6}Q${x} ${y1} ${x} ${y1 + (y2 > y1 ? 6 : -6)}V${y2 + (y2 > y1 ? -6 : 6)}Q${x} ${y2} ${x + 6} ${y2}H${x2 - 1}`;
        } else if (Math.abs(a.left - b.left) < 4) {
          // Two boxes in one column, as in a reported cycle: bracket them on the right.
          const x = b.right - frame.left;
          const out = 26 + (lane++ % 2) * 12;
          path = `M${x} ${y1}C${x + out} ${y1} ${x + out} ${y2} ${x + 1} ${y2}`;
          head = `M${x} ${y2}l7-4v8z`;
        } else {
          const x1 = a.right - frame.left;
          const bend = Math.max(18, Math.abs(x2 - x1) / 2);
          path = `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2 - 1} ${y2}`;
        }
        const lit = selected && (from.key === selected || to.key === selected);
        const markup = `<path class="edge edge-${line}${lit ? " edge-hot" : ""}" d="${path}"/><path class="edge-head edge-${line}${lit ? " edge-hot" : ""}" d="${head}"/>`;
        if (lit) hot += markup; else quiet += markup;
      }
    }
    svg.innerHTML = quiet + hot;
  }
  new ResizeObserver(draw).observe(canvas);
  draw();
  return (key: string) => {
    selected = key;
    for (const [id, button] of element) if (button.hasAttribute("aria-pressed")) button.setAttribute("aria-pressed", String(id === key));
    draw();
  };
}

/** Work items that take no part in any chain. */
export const outsideGraph = (model: Model, graph: Graph) => model.items.filter((item) => !item.archived && item.type !== "reference" && !graph.nodes.has(item.id));
