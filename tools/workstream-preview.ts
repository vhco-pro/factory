// Run with `bun tools/workstream-preview.ts [port] [https://device.tailnet.ts.net]`.
// Open http://127.0.0.1:4317/. An authenticated GitHub CLI adds current forge states.
import { join } from "node:path";
import { githubSource } from "../plugins/vh-adlc/scripts/workstream/github";
import type { ForgeReference } from "../plugins/vh-adlc/scripts/workstream/ledger";
import { prepareMarkdownReport } from "../plugins/vh-adlc/scripts/workstream/markdown-ledger";
import { previewHistoryReader } from "./workstream-preview-history";

const assets = join(import.meta.dir, "../plugins/vh-adlc/scripts/workstream");
const owner = "michielvha";
const repo = "vh-adlc";
const repository = `https://github.com/${owner}/${repo}`;
const scope = "/api/v1/local/mac";
const ledgerUrl = `${repository}/issues/179`;
const source = githubSource(`${owner}/${repo}#179`, { markdown: true });
const readHistory = previewHistoryReader(ledgerUrl);
const gh = Bun.which("gh");
const maxReferenceChecks = 64;
const port = Number(process.argv[2] ?? "4317");
const tailnetArgument = process.argv[3];
const tailnetUrl = tailnetArgument ? URL.parse(tailnetArgument) : null;
if (process.argv.length > 4 || !Number.isInteger(port) || port < 1 || port > 65_535 ||
    (tailnetArgument !== undefined && (!tailnetUrl || tailnetArgument !== tailnetUrl.origin ||
      tailnetUrl.protocol !== "https:" || !/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(tailnetUrl.hostname)))) {
  throw new Error("Use `bun tools/workstream-preview.ts [port] [https://device.tailnet.ts.net]` with a port from 1 to 65535.");
}

type Report = ReturnType<typeof prepareMarkdownReport>;

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

async function checkReferences(report: Report): Promise<ForgeReference[]> {
  if (!gh) throw new Error("GitHub CLI is unavailable");
  const numbers = [...new Set([
    ...(report.queue ?? []).map(({ number }) => number),
    ...report.sessions.flatMap(({ reference }) => reference ? [reference.number] : []),
    ...(report.references ?? []).map(({ number }) => number),
  ])].slice(0, maxReferenceChecks);
  if (!numbers.length) return [];

  const selections = numbers.map((number) =>
    `ref${number}: issueOrPullRequest(number:${number}) { __typename ... on Issue { number state } ... on PullRequest { number state isDraft } }`);
  const query = `query PreviewReferences { repository(owner:"${owner}",name:"${repo}") {
    nameWithOwner isPrivate ${selections.join("\n")}
  } }`;
  const request = Bun.spawn([gh, "api", "graphql", "--hostname", "github.com", "-f", "query=" + query], {
    stdout: "pipe", stderr: "ignore", timeout: 8_000,
  });
  const [stdout] = await Promise.all([new Response(request.stdout).text(), request.exited]);
  if (!stdout) throw new Error("GitHub reference check failed");
  const envelope = record(JSON.parse(stdout));
  const checkedRepo = record(record(envelope?.data)?.repository);
  if (checkedRepo?.nameWithOwner !== `${owner}/${repo}` || checkedRepo.isPrivate !== false) {
    throw new Error("Expected the public ledger repository");
  }

  // GraphQL can return valid fields alongside errors for missing references.
  return numbers.flatMap((number): ForgeReference[] => {
    const node = record(checkedRepo["ref" + number]);
    if (node?.number !== number) return [];
    const { state, __typename: kind, isDraft } = node;
    if (kind === "Issue" && (state === "OPEN" || state === "CLOSED")) {
      return [{ number, kind: "issue", state: state === "OPEN" ? "open" : "closed" }];
    }
    if (kind !== "PullRequest") return [];
    if (state === "MERGED") return [{ number, kind: "pull-request", state: "merged" }];
    if (state === "CLOSED") return [{ number, kind: "pull-request", state: "closed" }];
    if (state === "OPEN" && typeof isDraft === "boolean") return [{ number, kind: "pull-request", state: isDraft ? "draft" : "open" }];
    return [];
  });
}

let snapshot: { report: Report; revision: number; checkedAt: number } | undefined;
let refresh: Promise<void> | undefined;
let nextCheck = 0;
let failed = false;

function updateReport() {
  if (refresh) return refresh;
  if (Date.now() < nextCheck) return;
  refresh = (async () => {
    try {
      // The ledger read uses the public GitHub API without credentials.
      const ledger = await source.readLedger();
      if (typeof ledger === "string") throw new Error("Expected Markdown issue metadata");
      const checkedAt = Date.now();
      const context = { workspaceId: "local", workstreamId: "mac", source: "Mac workstream",
        observedAt: ledger.updatedAt, ledgerUrl };
      const history = await readHistory(ledger.body);
      const markdownReport = prepareMarkdownReport(ledger.body, context, undefined, history);
      const observations = await checkReferences(markdownReport).catch(() => {
        console.warn("∅ Skipped GitHub state check. Showing states recorded in the ledger.");
        return [];
      });
      const report = observations.length ? prepareMarkdownReport(ledger.body, context, observations, history) : markdownReport;
      const previousRevision = snapshot?.revision ?? 0;
      const unchanged = snapshot && JSON.stringify(report) === JSON.stringify(snapshot.report);
      snapshot = { report, revision: unchanged ? previousRevision : previousRevision + 1, checkedAt };
      failed = false;
      console.log(new Date(checkedAt).toISOString(), JSON.stringify({ issue: ledgerUrl, updatedAt: ledger.updatedAt,
        revision: snapshot.revision, sessions: report.sessions.length, questions: report.questions.length,
        decisions: report.decisions.length, deliveries: report.deliveries.length, queue: report.queue?.length ?? 0,
        forgeChecked: observations.length }));
    } catch (error) {
      failed = true;
      console.error("✗ Could not refresh the ledger.", error instanceof Error ? error.message : "GitHub unavailable");
    } finally {
      nextCheck = Date.now() + (source.pollIntervalMs ?? 90_000);
      refresh = undefined;
    }
  })();
  return refresh;
}

const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; form-action 'none'; object-src 'none'; base-uri 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

function asset(bytes: string | Blob, type: string) {
  return new Response(bytes, { headers: { ...headers, "Content-Type": type + "; charset=utf-8" } });
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request, server) {
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    const host = request.headers.get("host");
    const expectedOrigin = host === server.url.host ? server.url.origin :
      tailnetUrl && host === tailnetUrl.host && request.headers.get("x-forwarded-proto") === "https" ? tailnetUrl.origin : null;
    if (!expectedOrigin || (origin !== null && origin !== expectedOrigin) ||
        (site !== null && site !== "same-origin" && site !== "none")) {
      return new Response("Forbidden", { status: 403, headers });
    }
    if (request.method !== "GET") return new Response("Read-only preview", { status: 405, headers: { ...headers, Allow: "GET" } });
    switch (new URL(request.url).pathname) {
      case "/": {
        const html = await Bun.file(join(assets, "index.html")).text();
        const marker = "<!-- private dashboard configuration -->";
        if (!html.includes(marker)) return new Response("Dashboard configuration is missing", { status: 503, headers });
        return asset(html.replace(marker, '<script src="/dashboard-config.js"></script>'), "text/html");
      }
      case "/dashboard.css":
        return asset(Bun.file(join(assets, "dashboard.css")), "text/css");
      case "/dashboard.js": {
        const result = await Bun.build({ entrypoints: [join(assets, "dashboard.ts")], target: "browser", throw: false });
        if (result.success && result.outputs.length === 1) return asset(result.outputs[0], "text/javascript");
        console.error("✗ Dashboard build failed.", ...result.logs);
        return new Response("Dashboard build failed", { status: 503, headers });
      }
      case "/dashboard-config.js":
        return asset(`window.workstreamHub = ${JSON.stringify({ scope, repository, ledger: ledgerUrl, preview: true })};`,
          "text/javascript");
      case scope + "/view": {
        if (!snapshot) await updateReport();
        else void updateReport();
        if (!snapshot) return Response.json({ reason: "ledger_unavailable" }, { status: 503, headers });
        const remainingMs = failed ? 0 : Math.max(0, 3 * 60_000 - (Date.now() - snapshot.checkedAt));
        return Response.json({ schemaVersion: 1, storeId: "public-ledger-preview", grantId: null,
          revision: snapshot.revision, report: snapshot.report, remainingMs, pairings: [],
          state: remainingMs ? "fresh" : "stale" }, { headers });
      }
      default:
        return new Response("Not found", { status: 404, headers });
    }
  },
});

console.log(server.url.href);
void updateReport();
