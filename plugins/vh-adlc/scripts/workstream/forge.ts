import type { ForgeReference } from "./ledger";

const markdownLinkClose = /^(?:[ \t]+(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\((?:\\.|[^()\\\r\n])*\)))?[ \t]*\)/;
const bareLinkOpen = /\b[a-z][a-z0-9+.-]*:\/\//gi;

function destinationBoundary(value: string, start: number, separator: RegExp) {
  let end = start;
  let depth = 0;
  for (; end < value.length; end++) {
    const character = value[end];
    if (separator.test(character)) break;
    if (character === "\\" && /[()<>\\]/.test(value[end + 1] ?? "")) end++;
    else if (character === "(") depth++;
    else if (character === ")") {
      if (!depth) break;
      depth--;
    }
  }
  return { end, depth };
}

export function* bareLinks(value: string) {
  if (!value.includes("://")) return;
  const links = new RegExp(bareLinkOpen);
  for (let match = links.exec(value); match; match = links.exec(value)) {
    const start = links.lastIndex;
    const { end } = destinationBoundary(value, start, /[\s<>"'\x60]/);
    if (end === start) continue;
    const href = value.slice(match.index, end).replace(/[.,;:!?}\]]+$/, "");
    if (href.length <= match[0].length) continue;
    links.lastIndex = match.index + href.length;
    yield { index: match.index, end: links.lastIndex, href };
  }
}

export function* markdownLinks(value: string) {
  if (!value.includes("](")) return;
  const labels: number[] = [];
  for (let position = 0; position < value.length; position++) {
    const character = value[position];
    if (character === "\\" && /[\[\]\\]/.test(value[position + 1] ?? "")) {
      position++;
      continue;
    }
    if (character === "\n" || character === "\r") labels.length = 0;
    if (character === "[") labels.push(position);
    if (character !== "]") continue;
    const labelStart = labels.pop();
    if (labelStart === undefined || position === labelStart + 1 || value[position + 1] !== "(") continue;
    let start = position + 2;
    while (/[ \t]/.test(value[start] ?? "")) start++;
    let end: number;
    let href: string;
    if (value[start] === "<") {
      const angle = /^<((?:\\.|[^<>\\\r\n])*)>/.exec(value.slice(start));
      if (!angle) continue;
      href = angle[1];
      end = start + angle[0].length;
    } else {
      const destination = destinationBoundary(value, start, /[\s<>]/);
      if (destination.depth) continue;
      end = destination.end;
      href = value.slice(start, end);
    }
    const close = markdownLinkClose.exec(value.slice(end));
    if (!href || !close) continue;
    const label = value.slice(labelStart + 1, position).replace(/\\([\[\]\\])/g, "$1");
    const index = value[labelStart - 1] === "!" && value[labelStart - 2] !== "\\" ? labelStart - 1 : labelStart;
    end += close[0].length;
    yield { index, end, label, href: href.replace(/\\([()<>\\])/g, "$1") };
    position = end - 1;
    labels.length = 0;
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
