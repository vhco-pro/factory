export type Observation = { id: string; workstreams: string[]; note: string };
export type RecordedRun = { id: string; title: string; state: "active" | "done" | "failed" | "cancelled";
  time?: string; evidence?: string; device?: string; detail?: string };

export function ownerHolds<T extends { number: number; title: string; next?: string }>(queue: readonly T[]) {
  return queue.filter(({ next }) => next && /\bawaits (?:owner )?(?:acceptance|approval)\b/i.test(next));
}

export function historyGroups<T extends { id: string; time?: string; observation?: Observation }>(entries: T[], selected: ReadonlySet<string>) {
  const groups = new Map<string, { rows: T[]; note?: string }>();
  const sorted = entries.toSorted((left, right) => (right.time ?? "").localeCompare(left.time ?? "") || left.id.localeCompare(right.id));
  for (const [index, row] of sorted.entries()) {
    const observation = row.observation;
    const visible = Boolean(observation?.workstreams.length && observation.workstreams.every((stream) => selected.has(stream)));
    const key = observation ? JSON.stringify([observation.id, observation.workstreams.toSorted(), observation.note]) : `row:${index}`;
    const group = groups.get(key) ?? { rows: [], ...(visible ? { note: observation?.note } : {}) };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()];
}
