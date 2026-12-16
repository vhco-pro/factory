import { expect, test } from "bun:test";
import { historyTimeline, ownerHolds } from "../src/history";

const same = { id: "source-1", workstreams: ["desktop", "linux"], note: "Shared source text" };

test("one observation shares its note without changing row order or expanding its disclosure scope", () => {
  const rows = [
    { id: "a", time: "2026-12-15", observation: same },
    { id: "b", time: "2026-12-13", observation: same },
    { id: "c", time: "2026-12-14" },
  ];
  const authorized = new Set(["desktop", "linux"]);
  expect(historyTimeline(rows, authorized).map(({ row, note }) => [row.id, note]))
    .toEqual([["a", "Shared source text"], ["c", undefined], ["b", undefined]]);
  expect(historyTimeline(rows, new Set(["desktop"]))[0].note).toBeUndefined();
  expect(historyTimeline([{ ...rows[0], observation: { ...same, workstreams: [] } }], authorized)[0].note).toBeUndefined();
});

test("source-recorded owner holds are retained without converting tickets to decisions", () => {
  const holds = ownerHolds([{ number: 31, title: "Preview", next: "Reviewed draft awaits acceptance" },
    { number: 32, title: "Ordinary work", next: "Implement the frontend" }]);
  expect(holds.map(({ number }) => number)).toEqual([31]);
});

test("timestamp precision sorts by the actual instant rather than the spelling", () => {
  expect(historyTimeline([{ id: "a", time: "2026-12-15T00:00:00Z" }, { id: "b", time: "2026-12-15T00:00:00.500Z" }],
    new Set()).map(({ row }) => row.id)).toEqual(["b", "a"]);
});

test("a later publication corrects a shared note without adding a duplicate", () => {
  const scope = new Set(same.workstreams);
  const rows = [
    { id: "original", time: "2026-12-15", observedAt: "2026-12-15T12:00:00Z", observation: same },
    { id: "correction", time: "2026-12-14", observedAt: "2026-12-16T12:00:00Z",
      observation: { ...same, note: "Corrected source text" } },
  ];
  const notes = historyTimeline(rows, scope);
  expect(notes.map(({ note }) => note)).toEqual(["Corrected source text", undefined]);
  expect(historyTimeline([rows[0]], scope, rows)[0].note).toBe("Corrected source text");
});
