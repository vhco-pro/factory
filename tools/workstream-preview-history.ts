import { createHash } from "node:crypto";
import { workstreamHistorySnapshot } from "../plugins/vh-adlc/scripts/workstream/markdown-ledger";

export function previewHistoryReader(ledgerUrl: string, fetchArchive: (url: string, init?: RequestInit) => Promise<Response> = fetch) {
  const ledger = new URL(ledgerUrl);
  const match = /^\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)$/.exec(ledger.pathname);
  if (ledger.origin !== "https://github.com" || !match) throw new Error("Use a canonical GitHub ledger URL");
  const issueApi = `https://api.github.com/repos/${match[1]}/issues/${match[2]}`;
  const commentApi = `https://api.github.com/repos/${match[1]}/issues/comments/`;
  let retained: { id: string; digest: string; body: string } | undefined;

  return async (markdown: string) => {
    const history = workstreamHistorySnapshot(markdown);
    if (!history) return;
    const comments = history.urls.flatMap((href) => {
      if (!href.startsWith(ledgerUrl + "#")) return [];
      const id = /^#issuecomment-([1-9]\d*)$/.exec(href.slice(ledgerUrl.length))?.[1];
      return id && Number.isSafeInteger(Number(id)) ? [id] : [];
    });
    if (comments.length !== 1) throw new Error("Preview history needs one archive comment on its ledger issue");
    const [id] = comments;
    if (retained?.id === id && retained.digest === history.digest) return retained.body;
    const response = await fetchArchive(commentApi + id, {
      headers: { Accept: "application/vnd.github.raw+json" },
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status !== 200 || response.redirected) throw new Error("Could not read the GitHub history archive");
    const archive: unknown = await response.json();
    if (!archive || typeof archive !== "object" || !("issue_url" in archive) || archive.issue_url !== issueApi ||
        !("id" in archive) || archive.id !== Number(id) || !("body" in archive) || typeof archive.body !== "string") {
      throw new Error("GitHub returned an unrelated or invalid history archive");
    }
    if (createHash("sha256").update(archive.body).digest("hex") !== history.digest) {
      throw new Error("History snapshot digest does not match");
    }
    retained = { id, digest: history.digest, body: archive.body };
    return retained.body;
  };
}
