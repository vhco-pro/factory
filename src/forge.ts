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
    const { end } = destinationBoundary(value, start, /[\s<>"“”\x60]/);
    if (end === start) continue;
    let href = value.slice(match.index, end).replace(/[.,;:!?}\]]+$/, "");
    const opening = value[match.index - 1];
    if ((opening === "'" && href.endsWith("'")) || (opening === "‘" && href.endsWith("’"))) href = href.slice(0, -1);
    if (href.length <= match[0].length) continue;
    links.lastIndex = match.index + href.length;
    yield { index: match.index, end: links.lastIndex, href };
  }
}

export function* markdownLinks(value: string) {
  if (!value.includes("](")) return;
  const labels: number[] = [];
  const found: { index: number; end: number; label: string; href: string }[] = [];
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
    const images = found.filter((link) => link.index > labelStart && link.end <= position)
      .sort((left, right) => left.index - right.index);
    const parts: string[] = [];
    let labelTail = labelStart + 1;
    for (const image of images) {
      if (image.index < labelTail) continue;
      parts.push(value.slice(labelTail, image.index), image.label);
      labelTail = image.end;
    }
    parts.push(value.slice(labelTail, position));
    const label = parts.join("").replace(/\\([\[\]\\])/g, "$1");
    const image = value[labelStart - 1] === "!" && value[labelStart - 2] !== "\\";
    const index = image ? labelStart - 1 : labelStart;
    end += close[0].length;
    found.push({ index, end, label, href: href.replace(/\\([()<>\\])/g, "$1") });
    position = end - 1;
    // An image may be part of an enclosing link label. A link may not.
    if (!image) labels.length = 0;
  }
  let end = 0;
  for (const match of found.sort((left, right) => left.index - right.index)) {
    if (match.index < end) continue;
    end = match.end;
    yield match;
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
