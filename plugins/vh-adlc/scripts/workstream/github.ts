import { randomUUID } from "node:crypto";
import type { WorkstreamSource } from "./reader";

export function githubSource(target: string, options: { token?: string; markdown?: boolean;
  fetchIssue?: (url: string, init?: RequestInit) => Promise<Response> } = {}):
  Pick<WorkstreamSource, "ledgerUrl" | "readLedger" | "pollIntervalMs"> &
  Required<Pick<WorkstreamSource, "readLedgerForReply">> {
  const match = /^([a-z0-9-]+)\/([a-z0-9_.-]+)#([1-9]\d*)$/i.exec(target);
  if (!match || [".", ".."].includes(match[2]) || !Number.isSafeInteger(Number(match[3]))) {
    throw new Error("Use a GitHub issue in the form OWNER/REPO#ISSUE");
  }
  const repo = `${match[1]}/${match[2]}`;
  const number = Number(match[3]);
  const repositoryUrl = `https://api.github.com/repos/${repo}`;
  const issueUrl = `${repositoryUrl}/issues/${number}`;
  const fetchIssue = options.fetchIssue ?? fetch;

  async function loadIssue(fresh: boolean) {
    const url = new URL(issueUrl);
    if (fresh) url.searchParams.set("_vh_reply", randomUUID());
    const result = await fetchIssue(url.href, {
      ...(fresh ? { cache: "no-store" as const } : {}),
      headers: {
        Accept: "application/vnd.github+json",
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...(fresh ? { "Cache-Control": "no-cache, no-store" } : {}),
      },
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    const age = result.headers.get("age");
    if (!result.ok || (fresh && (result.status !== 200 || result.redirected || (age !== null && !/^0+$/.test(age))))) {
      throw new Error("GitHub issue unavailable");
    }
    const issue: unknown = await result.json();
    if (!issue || typeof issue !== "object" || !("body" in issue) || typeof issue.body !== "string"
      || !("number" in issue) || issue.number !== number || "pull_request" in issue
      || !("repository_url" in issue) || typeof issue.repository_url !== "string"
      || issue.repository_url.toLowerCase() !== repositoryUrl.toLowerCase()) {
      throw new Error("GitHub returned a different ledger or an invalid issue");
    }
    if (!options.markdown) return issue.body;
    if (!("title" in issue) || typeof issue.title !== "string" || !("updated_at" in issue) || typeof issue.updated_at !== "string") {
      throw new Error("GitHub issue metadata is missing");
    }
    return { body: issue.body, title: issue.title, updatedAt: issue.updated_at };
  }

  return {
    ledgerUrl: `https://github.com/${repo}/issues/${number}`,
    // One ordinary public GET per 90 seconds per reader stays below GitHub's hourly anonymous limit.
    pollIntervalMs: 90_000,
    readLedger: () => loadIssue(false),
    readLedgerForReply: () => loadIssue(true),
  };
}
