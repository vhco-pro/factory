import { parseArgs } from "node:util";
import { validateHubReport, maxHubReportBytes } from "./ledger";

export async function publishWorkstream(input: { origin: string; epoch: string; sequence: number; bytes: string; credential: string },
  fetchReport: (url: URL, init?: RequestInit) => Promise<Response> = fetch) {
  const { bytes, epoch, sequence, credential } = input;
  const origin = URL.parse(input.origin);
  if (!origin || origin.origin !== input.origin || origin.protocol !== "https:" || origin.username || origin.password) throw new Error("Provide the trusted Factory HTTPS origin");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(epoch) || !Number.isSafeInteger(sequence) || sequence <= 0) throw new Error("Provide a valid epoch and increasing sequence");
  if (!/^[a-zA-Z0-9_-]{24,160}$/.test(credential)) throw new Error("Invalid publisher credential");
  if (Buffer.byteLength(bytes) > maxHubReportBytes) throw new Error("Report exceeds the size limit");
  const parsed: unknown = JSON.parse(bytes);
  const source = parsed && typeof parsed === "object" && "command" in parsed && parsed.command === "prepare" &&
    "schemaVersion" in parsed && parsed.schemaVersion === 1 && "status" in parsed && parsed.status === "prepared" && "report" in parsed
    ? parsed.report : parsed;
  const report = validateHubReport(source);
  const endpoint = new URL(`/api/v1/${encodeURIComponent(report.workspaceId)}/${encodeURIComponent(report.workstreamId)}/reports`, origin);
  const response = await fetchReport(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { authorization: "Bearer " + credential, "content-type": "application/json" },
    body: JSON.stringify({ protocol: 1, epoch, sequence, report: source }) });
  if (response.status !== 201 && response.status !== 200) throw new Error(`Factory refused the report (${response.status})`);
  return { status: response.status, receipt: await response.json() as unknown };
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { origin: { type: "string" }, epoch: { type: "string" }, sequence: { type: "string" },
      report: { type: "string" }, credential: { type: "string" } }, args: Bun.argv.slice(2) });
    const { origin, epoch, sequence, report, credential } = values;
    if (!origin || !epoch || !sequence || !report || !credential) throw new Error("Use --origin, --epoch, --sequence, --report and --credential file");
    const result = await publishWorkstream({ origin, epoch, sequence: Number(sequence), bytes: await Bun.file(report).text(),
      credential: (await Bun.file(credential).text()).trim() });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not publish report");
    process.exitCode = 1;
  }
}
