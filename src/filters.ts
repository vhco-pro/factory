export type Facet = "statuses" | "kinds" | "workstreams" | "devices";

export type Filters = Record<Facet, string[] | null> & {
  query: string;
  archive: "current" | "all" | "archived";
  hideFinished: boolean | null;
};

export type FilterRow = {
  status: string;
  kind: string;
  device: string;
  workstream: string;
  finished: boolean;
  archived: boolean;
  search: string[];
};

export const facets: Facet[] = ["statuses", "kinds", "workstreams", "devices"];
export const defaultFilters: Filters = { query: "", archive: "current", hideFinished: null,
  statuses: null, kinds: null, workstreams: null, devices: null };

export const reportDevice = (value: string | undefined) => value && !/^(?:unknown|(?:host |harness )?not recorded)$/iu.test(value) ? value : "No device";

export function readFilters(raw: string | null): Filters {
  try {
    const data: unknown = JSON.parse(raw ?? "null");
    if (!data || typeof data !== "object") return { ...defaultFilters };
    const record = data as Record<string, unknown>;
    const result = { ...defaultFilters };
    if (record.archive === "all" || record.archive === "archived") result.archive = record.archive;
    if (typeof record.hideFinished === "boolean") result.hideFinished = record.hideFinished;
    if (typeof record.query === "string") result.query = record.query.slice(0, 200);
    for (const facet of facets) {
      const values = record[facet];
      if (Array.isArray(values) && values.every((value) => typeof value === "string")) result[facet] = [...new Set(values)];
    }
    return result;
  } catch {
    return { ...defaultFilters };
  }
}

export function toggleValue(selected: string[] | null, value: string, values: readonly string[]): string[] | null {
  const changed = new Set(selected ?? values);
  if (!changed.delete(value)) changed.add(value);
  return values.every((item) => changed.has(item)) ? null : [...changed];
}

export function matchesFilters(row: FilterRow, filters: Filters, view: string) {
  if (row.finished && (filters.hideFinished ?? view !== "runs")) return false;
  if (filters.archive === "archived" && !row.archived || filters.archive === "current" && row.archived) return false;
  const fields: Record<Facet, string> = { kinds: row.kind, devices: row.device, statuses: row.status, workstreams: row.workstream };
  if (facets.some((facet) => filters[facet] !== null && !filters[facet]?.includes(fields[facet]))) return false;
  const query = filters.query.trim().toLowerCase();
  if (!query) return true;
  if (/^#\d+$/.test(query)) return row.search.some((value) => value.match(/#\d+/g)?.includes(query));
  return row.search.some((value) => value.toLowerCase().includes(query));
}
