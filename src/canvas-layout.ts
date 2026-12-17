export type Point = { x: number; y: number };
export type Bounds = { x: number; y: number; width: number; height: number };
export type Camera = Point & { scale: number };

export const centered: Point = { x: 0, y: 0 };

// Spread early additions around a ring before filling the gaps. A slot never moves when filled later.
export function ringPoint(index: number): Point {
  let capacity = 6;
  let radius = 150;
  while (index >= capacity) {
    index -= capacity;
    capacity += 6;
    radius += 150;
  }
  const half = capacity / 2;
  const spoke = index < half ? index * 2 : (index - half) * 2 + 1;
  // Stagger the outer rings so their first spokes do not run through inner nodes.
  const phase = radius === 150 ? 0 : Math.PI / capacity;
  const angle = -Math.PI / 2 + phase + spoke * 2 * Math.PI / capacity;
  return { x: Math.round(Math.cos(angle) * radius * 1.28), y: Math.round(Math.sin(angle) * radius) };
}

export function mapBounds(points: Point[]): Bounds {
  if (!points.length) return { x: -120, y: -100, width: 240, height: 200 };
  const left = Math.min(...points.map(({ x }) => x)) - 94;
  const top = Math.min(...points.map(({ y }) => y)) - 54;
  return { x: left, y: top, width: Math.max(...points.map(({ x }) => x)) + 94 - left,
    height: Math.max(...points.map(({ y }) => y)) + 79 - top };
}

export function cameraAt(point: Point, viewport: Point, scale: number): Camera {
  return { x: viewport.x / 2 - point.x * scale, y: viewport.y / 2 - point.y * scale, scale };
}

export function zoomAt(camera: Camera, point: Point, desired: number): Camera {
  const scale = Math.max(.12, Math.min(2.6, desired));
  const factor = scale / camera.scale;
  return { x: point.x + (camera.x - point.x) * factor, y: point.y + (camera.y - point.y) * factor, scale };
}

export function placeRelationshipLabel(anchor: Point, width: number, occupied: Bounds[]) {
  for (const [dx, dy] of [[0, 0], [0, 16], [0, -16], [24, 0], [-24, 0], [32, 16], [-32, 16], [32, -16], [-32, -16]]) {
    const point = { x: anchor.x + dx, y: anchor.y + dy };
    const box = { x: point.x - width / 2 - 4, y: point.y - 14, width: width + 8, height: 20 };
    const overlaps = occupied.some((other) => box.x < other.x + other.width && box.x + box.width > other.x &&
      box.y < other.y + other.height && box.y + box.height > other.y);
    if (!overlaps) return { point, box };
  }
}

export function relationshipCurve(from: Point, to: Point, startRadius: number, endRadius: number, bend: number) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const start = { x: from.x + ux * startRadius - uy * bend * .22, y: from.y + uy * startRadius + ux * bend * .22 };
  const end = { x: to.x - ux * endRadius - uy * bend * .22, y: to.y - uy * endRadius + ux * bend * .22 };
  const middle = { x: (start.x + end.x) / 2 - uy * bend, y: (start.y + end.y) / 2 + ux * bend };
  return { path: `M${start.x} ${start.y} Q${middle.x} ${middle.y} ${end.x} ${end.y}`,
    label: { x: (middle.x + (start.x + end.x) / 2) / 2, y: (middle.y + (start.y + end.y) / 2) / 2 - 7 } };
}
