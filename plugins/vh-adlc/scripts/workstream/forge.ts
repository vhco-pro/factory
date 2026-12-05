import type { ForgeReference } from "./ledger";

const markdownLinkOpen = /!?\[((?:\\.|[^\]\\\r\n])+)\]\([ \t]*/g;
const markdownLinkClose = /^(?:[ \t]+(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\((?:\\.|[^()\\\r\n])*\)))?[ \t]*\)/;

export function* markdownLinks(value: string) {
  if (!value.includes("](")) return;
  const links = new RegExp(markdownLinkOpen);
  for (let match = links.exec(value); match; match = links.exec(value)) {
    const start = links.lastIndex;
    let end = start;
    let href: string;
    if (value[start] === "<") {
      const angle = /^<((?:\\.|[^<>\\\r\n])*)>/.exec(value.slice(start));
      if (!angle) continue;
      href = angle[1];
      end += angle[0].length;
    } else {
      let depth = 0;
      for (; end < value.length; end++) {
        const character = value[end];
        if (/[\s<>]/.test(character)) break;
        if (character === "\\" && /[()<>\\]/.test(value[end + 1] ?? "")) end++;
        else if (character === "(") depth++;
        else if (character === ")") {
          if (!depth) break;
          depth--;
        }
      }
      if (depth > 0) continue;
      href = value.slice(start, end);
    }
    const close = markdownLinkClose.exec(value.slice(end));
    if (!href || !close) continue;
    links.lastIndex = end + close[0].length;
    yield { index: match.index, end: links.lastIndex, label: match[1], href: href.replace(/\\([()<>\\])/g, "$1") };
  }
}

export function repositoryLink(repository: string | undefined, href: string) {
  if (!repository) return null;
  const base = URL.parse(repository);
  const url = URL.parse(href);
  if (!base || !url || url.origin !== base.origin || url.username || url.password ||
      !url.pathname.startsWith(base.pathname + "/")) return null;
  return url;
}

export function referenceAt(repository: string | undefined, href: string) {
  const url = repositoryLink(repository, href);
  const match = url && /^\/[^/]+\/[^/]+\/(issues|pull)\/([1-9]\d*)\/?$/.exec(url.pathname);
  const number = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(number)) return undefined;
  return match[1] === "pull" ? { kind: "pull-request" as const, number } : { kind: "issue" as const, number };
}

export function referenceUrl(repository: string, kind: ForgeReference["kind"], number: number) {
  return `${repository}/${kind === "pull-request" ? "pull" : "issues"}/${number}`;
}
