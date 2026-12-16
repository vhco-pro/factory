import { expect, test } from "bun:test";
import { historyGroups, ownerHolds } from "../src/history";

const same = { id: "source-1", workstreams: ["desktop", "linux"], note: "Shared source text" };

test("one observation groups its rows and reveals its note only when every workstream is visible", () => {
  const rows = [
    { id: "a", time: "2026-12-15", observation: same },
    { id: "b", time: "2026-12-15", observation: same },
    { id: "c", time: "2026-12-15" },
  ];
  const authorized = new Set(["desktop", "linux"]);
  expect(historyGroups(rows, authorized).map(({ rows, note }) => [rows.map(({ id }) => id), note]))
    .toEqual([[['a', 'b'], "Shared source text"], [['c'], undefined]]);
  expect(historyGroups(rows, new Set(["desktop"]))[0].note).toBeUndefined();
  expect(historyGroups([{ ...rows[0], observation: { ...same, workstreams: [] } }], authorized)[0].note).toBeUndefined();
});

test("source-recorded owner holds are retained without converting tickets to decisions", () => {
  const holds = ownerHolds([{ number: 31, title: "Preview", next: "Reviewed draft awaits acceptance" },
    { number: 32, title: "Ordinary work", next: "Implement the frontend" }]);
  expect(holds.map(({ number }) => number)).toEqual([31]);
});
