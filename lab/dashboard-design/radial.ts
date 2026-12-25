// The Rings canvas: Factory's radial Canvas kept, with the look reworked. The
// focus sits in the middle and its neighbours sit in four sectors by meaning,
// so a position says what a neighbour is before any label is read. A sector
// shows its most pressing members and folds the rest into one count. Curves
// come from relationshipCurve in src/canvas-layout.ts.
import { relationshipCurve, type Point } from "../../src/canvas-layout";
import { edgeStates, esc, icon, kinds, type EdgeState, type Item, type Kind, type Model } from "./shared";

type Side = "top" | "left" | "right" | "bottom";
export type Orb = { select: string; title: string; kind: Kind | "outside"; glyph: string; word: string; line: EdgeState | "text" | "ask" | "member"; toCenter: boolean };
export type Sector = { side: Side; caption: string; orbs: Orb[]; rest: number; restLabel: string };
export type Ring = { center: { title: string; glyph: string; kind: Kind | "stream"; word: string }; sectors: Sector[] };

const orbOf = (item: Item, line: Orb["line"], toCenter: boolean): Orb => ({ select: item.id, title: (item.ref ? item.ref + " " : "") + item.title,
  kind: item.kind, glyph: item.type === "session" ? "session" : kinds[item.kind].icon, word: line === "member" || line === "ask" ? kinds[item.kind].label : edgeStates[line].label, line, toCenter });

/** The workstream view: entry points by what they need. */
export function streamRing(model: Model, limit: number): Ring {
  const sector = (side: Side, caption: string, items: Item[]): Sector => ({ side, caption, orbs: items.slice(0, limit).map((item) => orbOf(item, "member", false)),
    rest: Math.max(0, items.length - limit), restLabel: "more in the list" });
  return { center: { title: model.report.source, glyph: "stream", kind: "stream", word: "Workstream" }, sectors: [
    sector("top", "Needs you", model.groups.you), sector("left", "Blocked", model.groups.blocked),
    sector("right", "Running", model.groups.running), sector("bottom", "Queued", model.groups.queued)] };
}

/** One item in focus: what it waits on to the left, what it blocks to the right, decisions above, its workers and runs below. */
export function itemRing(item: Item, model: Model, limit: number): Ring {
  const order = ["blocked", "conflict", "text", "base-available", "unverified", "satisfied"];
  const waits = item.waits.toSorted((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  const shown = waits.slice(0, limit);
  const hidden = waits.slice(limit);
  const counts = Map.groupBy(hidden, ({ state }) => state);
  return { center: { title: (item.ref ? item.ref + " " : "") + item.title, glyph: kinds[item.kind].icon, kind: item.kind, word: kinds[item.kind].label }, sectors: [
    { side: "top", caption: "Decisions", rest: 0, restLabel: "", orbs: item.asks.map((ask) => ({ select: "ask~" + ask.id, title: ask.title, kind: "you", glyph: "you", word: "Your decision", line: "ask", toCenter: true })) },
    { side: "left", caption: "Depends on", rest: hidden.length, restLabel: [...counts].map(([state, rows]) => `${rows.length} ${edgeStates[state].label.toLowerCase()}`).join(", "),
      orbs: shown.map((wait) => wait.item ? { ...orbOf(wait.item, wait.state, false), kind: edgeStates[wait.state].tone, glyph: edgeStates[wait.state].icon }
        : { select: "", title: wait.label, kind: "outside", glyph: "outside", word: edgeStates[wait.state].label, line: wait.state, toCenter: false }) },
    { side: "right", caption: "Blocks", rest: Math.max(0, item.unblocks.length - limit), restLabel: "more", orbs: item.unblocks.slice(0, limit).map((next) => orbOf(next, "blocked", true)) },
    { side: "bottom", caption: "Sessions and runs", rest: 0, restLabel: "", orbs: [...item.sessions, ...item.runs].slice(0, limit).map((node) => ({ select: "", title: node.title,
      kind: node.status === "failed" ? "failed" : node.status === "active" ? "running" : "done", glyph: node.row.kind === "run" ? "run" : "session",
      word: node.row.kind === "run" ? "Run · " + node.status : "Session · " + node.status, line: "member", toCenter: true })) },
  ] };
}

/** Deterministic positions: each sector has fixed slots, so a neighbour never moves when another is added. */
function place(side: Side, index: number, count: number, box: Point, rows?: Record<Side, number>): Point {
  const offset = index - (count - 1) / 2;
  if (rows) return { x: box.x * (0.5 + offset * 0.46), y: rows[side] };
  if (side === "left" || side === "right") return { x: box.x * (side === "left" ? 0.3 : 0.7), y: box.y * (0.5 + offset * 0.1) };
  return { x: box.x * (0.5 + offset * 0.2), y: box.y * (side === "top" ? 0.085 : 0.85) };
}

export function ringHtml(ring: Ring, portrait: boolean, canFocus: (id: string) => boolean) {
  // On a phone the sectors are rows in a fixed order, and an empty sector takes no room.
  const filled = (side: Side) => ring.sectors.some((sector) => sector.side === side && (sector.orbs.length || sector.rest));
  const rows = { top: 0, left: 0, right: 0, bottom: 0 } as Record<Side, number>;
  let y = 70;
  for (const side of ["top", "left"] as Side[]) if (filled(side)) { rows[side] = y; y += 185; }
  const middle = y + 10;
  y += 215;
  for (const side of ["right", "bottom"] as Side[]) if (filled(side)) { rows[side] = y; y += 185; }
  const box = portrait ? { x: 360, y: y - 50 } : { x: 1000, y: 720 };
  const center = portrait ? { x: 180, y: middle } : { x: box.x / 2, y: box.y / 2 };
  const slots = portrait ? rows : undefined;
  let lines = "";
  let orbs = "";
  // The arrowhead is drawn as its own shape, turned along the end of the curve.
  const head = (path: string, line: string) => {
    const [, , cx, cy, x, y] = path.match(/-?[\d.]+/g)!.map(Number);
    const angle = Math.atan2(y - cy, x - cx) * 180 / Math.PI;
    return `<path class="edge-head edge-${line}" d="M0 0l-8-4v8z" transform="translate(${x} ${y}) rotate(${angle})"/>`;
  };
  for (const sector of ring.sectors) {
    // On a phone a row holds two neighbours and the rest is a button in the row's caption.
    const count = sector.orbs.length + (sector.rest && !portrait ? 1 : 0);
    if (!sector.orbs.length && !sector.rest && portrait) continue;
    const first = place(sector.side, 0, Math.max(1, count), box, slots);
    const row = portrait || sector.side === "top" || sector.side === "bottom";
    const captionAt = row ? { x: box.x / 2, y: first.y - (portrait ? 44 : 40) } : { x: first.x, y: first.y - 42 };
    const more = sector.rest && portrait ? `<button type="button" class="sector-more" data-rest="${sector.side}" data-key="rest-${sector.side}">+${sector.rest} more</button>` : "";
    orbs += `<span class="sector-caption${sector.orbs.length || sector.rest ? "" : " sector-empty"} ${row ? "sector-row" : "sector-" + sector.side}" style="left:${captionAt.x / box.x * 100}%;top:${captionAt.y / box.y * 100}%">${esc(sector.caption)}<span class="count">${sector.orbs.length + sector.rest}</span>${more}</span>`;
    sector.orbs.forEach((orb, index) => {
      const at = place(sector.side, index, count, box, slots);
      const [from, to] = orb.toCenter ? [at, center] : [center, at];
      const curve = relationshipCurve(from, to, orb.toCenter ? 30 : 46, orb.toCenter ? 46 : 30, orb.line === "member" ? 0 : 10);
      lines += `<path class="edge edge-${orb.line}" d="${curve.path}"/>${orb.line === "member" ? "" : head(curve.path, orb.line)}`;
      const inner = `<span class="orb-disc">${icon(orb.glyph)}</span><span class="orb-word">${esc(orb.word)}</span><span class="orb-title">${esc(orb.title)}</span>`;
      const style = `style="left:${at.x / box.x * 100}%;top:${at.y / box.y * 100}%"`;
      orbs += orb.select ? `<button type="button" class="orb orb-${sector.side} k-${orb.kind}" ${style} data-select="${esc(orb.select)}" ${canFocus(orb.select) ? `data-focus="${esc(orb.select)}"` : ""} data-key="orb-${esc(orb.select)}" aria-pressed="false">${inner}</button>`
        : `<span class="orb orb-${sector.side} k-${orb.kind}" ${style}>${inner}</span>`;
    });
    if (sector.rest && !portrait) {
      const at = place(sector.side, count - 1, count, box, slots);
      lines += `<path class="edge edge-member" d="${relationshipCurve(center, at, 46, 30, 0).path}"/>`;
      orbs += `<button type="button" class="orb orb-${sector.side} orb-rest k-unknown" style="left:${at.x / box.x * 100}%;top:${at.y / box.y * 100}%" data-rest="${sector.side}" data-key="rest-${sector.side}">
        <span class="orb-disc">+${sector.rest}</span><span class="orb-title">${esc(sector.restLabel)}</span></button>`;
    }
  }
  return `<div class="ring${portrait ? " ring-portrait" : ""}" style="aspect-ratio:${box.x}/${box.y}" data-ring tabindex="-1" role="group" aria-label="Radial canvas centred on ${esc(ring.center.title)}">
    <svg class="ring-lines" viewBox="0 0 ${box.x} ${box.y}" aria-hidden="true" focusable="false">
${lines}</svg>
    <span class="orb orb-center k-${ring.center.kind}" style="left:50%;top:${center.y / box.y * 100}%"><span class="orb-disc">${icon(ring.center.glyph)}</span><span class="orb-word">${esc(ring.center.word)}</span><span class="orb-title">${esc(ring.center.title)}</span></span>
    ${orbs}
  </div>`;
}

/** The line styles a ring uses, for the shared legend. */
export const ringLines = (ring: Ring) => new Set(ring.sectors.flatMap(({ orbs }) => orbs.map(({ line }) => line as string)).filter((line) => line !== "member"));
