import { bareLinks, markdownLinks } from "./forge";
import type { SourceEvidence } from "./context";
import type { FilterRow } from "./filters";

export type CanvasNode = { id: string; title: string; status: string; note?: string; source?: string;
  target?: string; questionId?: string; hold?: number; blockers?: string[]; next?: string; owner?: string; row: FilterRow };
export type CanvasEdge = { id: string; from: string; to: string; kind: "depends-on" | "decision-for" | "run-for" | "session-for" | "belongs-to";
  state?: "blocked" | "base-available" | "satisfied" | "unverified" | "conflict";
  source?: SourceEvidence; otherSources?: SourceEvidence[] };
export type CanvasGraph = { root: string; nodes: CanvasNode[]; edges: CanvasEdge[] };

export function canvasLabel(value: string) {
  let end = 0;
  let plain = "";
  for (const link of markdownLinks(value)) {
    plain += value.slice(end, link.index) + link.label;
    end = link.end;
  }
  const joined = plain + value.slice(end);
  return [...bareLinks(joined)].reduceRight((text, link) => text.slice(0, link.index) + text.slice(link.end), joined).trim();
}

const priority = (edge: CanvasEdge) => edge.state === "blocked" ? 0 : edge.kind === "depends-on" ? 1 : edge.kind === "belongs-to" ? 3 : 2;

export function canvasRelationships(graph: CanvasGraph, focus: string) {
  return graph.edges.filter(({ from, to }) => from === focus || to === focus).sort((a, b) => priority(a) - priority(b) || a.id.localeCompare(b.id));
}

export function canvasNeighborhood(graph: CanvasGraph, focus: string, visible: ReadonlySet<string>, expanded: ReadonlySet<string>, initialLimit = 30, selectedEdge?: string) {
  const ids = new Set([focus]);
  const adjacent = canvasRelationships(graph, focus);
  if (focus === graph.root) {
    const peers = new Map(graph.nodes.map((node) => [node.id, node]));
    const rank = (id: string) => {
      const peer = peers.get(id);
      return peer?.row.kind === "question" && peer.status === "open" ? 0 : peer?.status === "blocked" ? 1 :
        peer?.hold ? 2 : peer?.row.kind === "ticket" ? 3 : peer?.status === "active" ? 4 : 5;
    };
    const peer = (edge: CanvasEdge) => edge.from === focus ? edge.to : edge.from;
    adjacent.sort((a, b) => rank(peer(a)) - rank(peer(b)));
  }
  for (const edge of adjacent) {
    if (ids.size >= initialLimit) break;
    const id = edge.from === focus ? edge.to : edge.from;
    if (visible.has(id)) ids.add(id);
  }
  for (const id of expanded) {
    if (ids.size >= 80) break;
    if (visible.has(id)) ids.add(id);
  }
  const edgeLimit = expanded.size ? 160 : 60;
  const touchesFocus = (edge: CanvasEdge) => Number(edge.from === focus || edge.to === focus);
  const neighbors = graph.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to))
    .sort((a, b) => touchesFocus(b) - touchesFocus(a) || priority(a) - priority(b) || a.id.localeCompare(b.id));
  const edges = neighbors.slice(0, edgeLimit);
  if (selectedEdge && !edges.some(({ id }) => id === selectedEdge)) {
    const selected = neighbors.find(({ id }) => id === selectedEdge);
    if (selected) edges[edges.length - 1] = selected;
  }
  return { nodes: graph.nodes.filter(({ id }) => ids.has(id)), edges };
}
