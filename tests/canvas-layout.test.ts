import { expect, test } from "bun:test";
import { cameraAt, mapBounds, placeRelationshipLabel, relationshipCurve, ringPoint, zoomAt } from "../src/canvas-layout";

test("radial slots spread early nodes and remain distinct through the full graph budget", () => {
  const points = Array.from({ length: 80 }, (_, index) => ringPoint(index));
  expect(new Set(points.map(({ x, y }) => `${x}/${y}`)).size).toBe(80);
  expect(points.slice(0, 3).map(({ x }) => Math.sign(x))).toEqual([0, 1, -1]);
  expect(points.slice(6, 12).every((point) => points.slice(0, 6).every((inner) => {
    const distanceToSpoke = Math.abs(point.x * inner.y - point.y * inner.x) / Math.hypot(point.x, point.y);
    return distanceToSpoke > 32;
  }))).toBe(true);
  const bounds = mapBounds(points);
  expect(points.every(({ x, y }) => x > bounds.x && x < bounds.x + bounds.width && y > bounds.y && y < bounds.y + bounds.height)).toBe(true);
});

test("zoom preserves the world point under the pointer and reciprocal labels remain distinct", () => {
  const before = cameraAt({ x: 35, y: 75 }, { x: 800, y: 500 }, .75);
  const cursor = { x: 160, y: 90 };
  const after = zoomAt(before, cursor, 2);
  expect((cursor.x - before.x) / before.scale).toBeCloseTo((cursor.x - after.x) / after.scale);
  expect((cursor.y - before.y) / before.scale).toBeCloseTo((cursor.y - after.y) / after.scale);
  const left = { x: -130, y: 85 };
  const right = { x: 160, y: -18 };
  expect(relationshipCurve(left, right, 30, 30, 34).label).not.toEqual(relationshipCurve(right, left, 30, 30, 34).label);
});

test("relationship labels clear node titles or defer to the inspector when space runs out", () => {
  const { label } = relationshipCurve({ x: 0, y: 0 }, { x: 0, y: -150 }, 35, 30, 11);
  const title = { x: -79, y: -120, width: 158, height: 36 };
  const placed = placeRelationshipLabel(label, 77, [title]);
  expect(placed?.point).not.toEqual(label);
  expect(placed?.box.y).toBeGreaterThanOrEqual(title.y + title.height);
  const next = placeRelationshipLabel(label, 77, [title, placed!.box]);
  expect(next).toBeUndefined();
  const crowded = { x: -200, y: -250, width: 400, height: 500 };
  expect(placeRelationshipLabel(label, 77, [crowded])).toBeUndefined();
});
