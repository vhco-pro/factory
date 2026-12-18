import { githubSource } from "./github";
import { prepareMarkdownReport } from "./markdown-ledger";
import { previewHistoryReader } from "./public-history";

export function publicLedger(target: string, fetchPublic: (url: string, init?: RequestInit) => Promise<Response> = fetch) {
  const source = githubSource(target, { markdown: true, fetchIssue: fetchPublic });
  const history = previewHistoryReader(source.ledgerUrl, fetchPublic);
  return async (fresh = false) => {
    const ledger = await (fresh ? source.readLedgerForReply() : source.readLedger());
    if (typeof ledger === "string") throw new Error("Expected issue metadata");
    const archive = await history(ledger.body);
    return prepareMarkdownReport(ledger.body, { workspaceId: "local", workstreamId: "mac", source: ledger.title,
      observedAt: ledger.updatedAt, ledgerUrl: source.ledgerUrl }, undefined, archive);
  };
}
