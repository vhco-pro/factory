export type Observation = { id: string; workstreams: string[]; note: string };
export type RecordedRun = { id: string; title: string; state: "active" | "done" | "failed" | "cancelled";
  time?: string; evidence?: string; device?: string; detail?: string };

export function ownerHolds<T extends { number: number; title: string; next?: string }>(queue: readonly T[]) {
  return queue.filter(({ next }) => next && /\bawaits (?:owner )?(?:acceptance|approval)\b/i.test(next));
}

export function historyTimeline<T extends { id: string; time?: string; observation?: Observation }>(entries: T[], selected: ReadonlySet<string>) {
  const seen = new Set<string>();
  const time = (value: string | undefined) => {
    const instant = value ? Date.parse(value) : NaN;
    return Number.isFinite(instant) ? instant : Number.MIN_SAFE_INTEGER;
  };
  const sorted = entries.toSorted((left, right) => time(right.time) - time(left.time) || left.id.localeCompare(right.id));
  return sorted.map((row) => {
    const observation = row.observation;
    if (!observation?.workstreams.length || !observation.workstreams.every((stream) => selected.has(stream))) return { row, note: undefined };
    const key = JSON.stringify([observation.id, observation.workstreams.toSorted(), observation.note]);
    if (seen.has(key)) return { row, note: undefined };
    seen.add(key);
    return { row, note: observation.note };
  });
}
