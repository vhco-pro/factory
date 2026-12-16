import { expect, test } from "bun:test";
import { defaultFilters, matchesFilters, readFilters, toggleValue } from "../src/filters";

const candidate = { kind: "session", status: "done", workstream: "mac", device: "No device",
  finished: true, archived: false, search: ["Publish #18"] };

test("finished defaults differ in history, and saved overrides take precedence", () => {
  expect(matchesFilters(candidate, defaultFilters, "board")).toBe(false);
  expect(matchesFilters(candidate, defaultFilters, "runs")).toBe(true);
  expect(matchesFilters(candidate, { ...defaultFilters, hideFinished: true }, "runs")).toBe(false);
  expect(matchesFilters({ ...candidate, archived: true }, { ...defaultFilters, hideFinished: false }, "list")).toBe(false);
  expect(matchesFilters({ ...candidate, archived: true }, { ...defaultFilters, archive: "archived", hideFinished: false }, "list")).toBe(true);
});

test("facets match any selected value within their group and all groups together", () => {
  const filters = readFilters(JSON.stringify({ hideFinished: false, statuses: ["done", "active"], devices: ["No device"],
    workstreams: ["mac"], kinds: ["session"], query: "#18" }));
  expect(matchesFilters(candidate, filters, "overview")).toBe(true);
  expect(matchesFilters({ ...candidate, device: "another" }, filters, "overview")).toBe(false);
  expect(matchesFilters({ ...candidate, search: ["Publish #181"] }, filters, "overview")).toBe(false);
  expect(matchesFilters(candidate, { ...filters, kinds: [] }, "overview")).toBe(false);
  expect(toggleValue(null, "ticket", ["ticket", "session"])).toEqual(["session"]);
  expect(toggleValue(["session"], "ticket", ["ticket", "session"])).toBeNull();
});

test("malformed browser preferences fall back without widening explicit empty selections", () => {
  expect(readFilters("broken JSON")).toEqual(defaultFilters);
  expect(readFilters('{"kinds":[],"archive":"other","hideFinished":123}')).toEqual({ ...defaultFilters, kinds: [] });
});
