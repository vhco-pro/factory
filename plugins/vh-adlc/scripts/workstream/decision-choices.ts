import { markdownLinks } from "./forge";

type Choice = { label: string; detail: string; recommended?: boolean; authorization?: string; reply?: string; replyChannel?: string };
type DecisionChoices = { context: string; choices: Choice[]; replyProblem?: "malformed" | "ambiguous"; recommendation?: string };

// A fence is closed only by a matching, sufficiently long delimiter with no info string.
export function* linesOutsideMarkdownFences(lines: string[]) {
  let fence: string | undefined;
  for (const line of lines) {
    const marker = /^ {0,3}(\x60{3,}|~{3,})([^\r\n]*)\r?$/.exec(line);
    if (!fence) {
      // Another backtick in the info string makes this a non-fence line.
      if (!marker || (marker[1][0] === "\x60" && marker[2].includes("\x60"))) {
        yield line;
        continue;
      }
      fence = marker[1];
    } else if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && /^[ \t]*$/.test(marker[2])) {
      fence = undefined;
    }
    yield undefined;
  }
}

function maskMarkdownFences(body: string) {
  const lines = body.split("\n");
  return [...linesOutsideMarkdownFences(lines)]
    .map((line, index) => line ?? lines[index].replace(/[^\r]/g, " "))
    .join("\n");
}

export const codeSpan = /(?<!\x60)(\x60+)(?!\x60)(?:[^\r\n]|\r?\n(?![ \t]*\r?\n))*?(?<!\x60)\1(?!\x60)/g;
const wordCharacter = String.raw`[\p{L}\p{M}\p{N}_]`;
const doubleQuotedText = /(?:\\["\\]|\\(?!["\\])|[^"\\\r\n])+/;
export const quotedNote = new RegExp(
  `"(?:${doubleQuotedText.source})?"|“[^”]*”|‘(?:[^’]|’(?=${wordCharacter}))*’(?!${wordCharacter})|` +
  `(?<!${wordCharacter})'(?:[^']|'(?=${wordCharacter}))*'(?!${wordCharacter})`, "gu");
const literalSpan = new RegExp(codeSpan.source + "|" + quotedNote.source, quotedNote.flags);
const choiceMark = /(?:^|\n[ \t]*|(?<=[.!?;]) +)(?:(?:[-*+]|\d{1,9}[.)])[ \t]+\*\*([^*\n]+)\*\*[ \t]*:?|(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(?:\*\*([A-Z])(?::\*\*|\*\*:)|([A-Z]|Narrow|Keep going|Replace|Park|Others):))/g;
const replyPrefix = /(?:\*\*)?\bReply(?:[ \t]+in[ \t]+(?:"([^"\r\n]+)"|“([^”\r\n]+)”|\x60([^\x60\r\n]+)\x60))?(?:\*\*)?:(?:\*\*)?\s*/;
const replySuffix = /(?:\*\*)?\.?(?=[\s,;!?]|$)/;
const codeReply = /(?<delimiter>\x60+)(?!\x60)(?<code>(?:[^\r\n]|\r?\n(?![ \t]*\r?\n))+?)(?<!\x60)\k<delimiter>(?!\x60)/;
const replyHeading = /(?:\*\*)?\bReply(?:[ \t]+in\b|(?=(?:\*\*)?:))/gim;
const destinationOperand = /^(?:"([^"\r\n]*)"|“([^”\r\n]*)”|\x60([^\x60\r\n]*)\x60)/;
const replyField = new RegExp(replyPrefix.source + `(?:"(${doubleQuotedText.source})"|“([^”\r\n]+)”|${codeReply.source})` + replySuffix.source, "gi");
const authorizationField = /(?:^|\n[ \t]*|(?<=[.!?;]) +)(?:\*\*)?Authorization(?:\*\*)?:(?:\*\*)?[ \t]*(.+?)\.?[ \t]*(?=\n|$)/gi;
const recommendationMark = /(?:\*\*)?\bRecommendation(?:\*\*)?:(?:\*\*)?/gi;
const metadataHeading = /(?:^|\n[ \t]*|(?<=[.!?;]) +)(?:\*\*)?(?:Authorization|Recommendation|Target|Revision)(?:\*\*)?:/gi;
const replyPunctuation = new RegExp([
  literalSpan.source,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>()"]*[^\s<>().!?;,:"]/.source,
  /\b(?:\d{4}-\d{2}-\d{2}T)?\d+(?::\d+)+(?:am|pm)?\b/.source,
  /(?<mark>:|[.!?;](?=[ \t]|$))/.source,
].join("|"), "giu");

function alternatives(text: string) {
  const items: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "(") depth++;
    if (char === ")") depth = Math.max(depth - 1, 0);
    if (char === "," && depth === 0) {
      items.push(text.slice(start, index));
      start = index + 1;
    }
  }
  items.push(text.slice(start));
  return items.map((item) => item.trim().replace(/^and\s+/i, "")).filter(Boolean);
}

function sentence(value: string) {
  const text = value.trim().replace(/\.$/, "");
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

export function fieldsOutsideLiterals(detail: string, field: RegExp) {
  const literals = [...detail.matchAll(literalSpan)];
  const scan = new RegExp(field);
  const fields: RegExpExecArray[] = [];
  for (let match = scan.exec(detail); match; match = scan.exec(detail)) {
    const position = match.index;
    const literal = literals.find((span) => position >= span.index && position < span.index + span[0].length);
    if (literal) scan.lastIndex = literal.index + literal[0].length;
    else fields.push(match);
  }
  return fields;
}

type ReplyDeclaration = { index: number; end: number; channel?: string; reply?: string };

function malformedDestination(tail: string) {
  const operand = destinationOperand.exec(tail);
  const remainder = operand ? tail.slice(operand[0].length).trimStart().replace(/^\*\*[ \t]*/, "") : tail;
  // A colon in a later sentence belongs to prose, even on the same line.
  const links = [...markdownLinks(remainder)];
  let firstMark: string | undefined;
  for (const match of remainder.matchAll(replyPunctuation)) {
    if (!match.groups?.mark || links.some(({ index, end }) => match.index >= index && match.index < end)) continue;
    firstMark = match.groups.mark;
    break;
  }
  const reserved = firstMark === ":" || /^["“\x60]/.test(remainder);
  if (!operand) {
    return { reserved };
  }
  const channel = operand[1] ?? operand[2] ?? operand[3];
  return { reserved: reserved || /^[.!?]*$/.test(remainder), ...(channel.trim() ? { channel } : {}) };
}

function scanLedgerReplyFields(detail: string): ReplyDeclaration[] {
  const headings = fieldsOutsideLiterals(detail, replyHeading);
  if (!headings.length) return [];
  const complete = new Map(fieldsOutsideLiterals(detail, replyField).map((field) => [field.index, field]));
  const fieldBoundaries = [choiceMark, metadataHeading]
    .flatMap((field) => fieldsOutsideLiterals(detail, field).map(({ index }) => index))
    .sort((left, right) => left - right);
  const fields: ReplyDeclaration[] = [];
  for (const [position, heading] of headings.entries()) {
    const index = heading.index;
    if (index < (fields.at(-1)?.end ?? 0)) continue;
    const match = complete.get(index);
    if (match) {
      const lineStart = detail.lastIndexOf("\n", index - 1) + 1;
      const indentation = /^[ \t]*/.exec(detail.slice(lineStart, index))?.[0] ?? "";
      const code = match.groups?.code?.replace(/\r?\n([ \t]*)/g, (_line, spaces: string) =>
        " " + (spaces.startsWith(indentation) ? spaces.slice(indentation.length) : spaces));
      const unpadded = code?.startsWith(" ") && code.endsWith(" ") && /[^ ]/.test(code) ? code.slice(1, -1) : code;
      const exact = match[4]?.replace(/\\(["\\])/g, "$1") ?? match[5] ?? unpadded;
      const channel = match[1] ?? match[2] ?? match[3];
      fields.push({ index, end: index + match[0].length, ...(channel?.trim() ? { channel } : {}),
        ...(exact?.trim() && (channel === undefined || channel.trim()) ? { reply: exact } : {}) });
      continue;
    }

    const lineBreak = detail.indexOf("\n", index);
    const lineEnd = lineBreak < 0 ? detail.length : lineBreak;
    const tailStart = index + heading[0].length;
    const fieldBoundary = fieldBoundaries.find((boundary) => boundary >= tailStart);
    const end = Math.min(lineEnd, headings[position + 1]?.index ?? lineEnd, fieldBoundary ?? lineEnd);
    const tail = detail.slice(tailStart, end).trim();
    const { reserved, channel } = malformedDestination(tail);
    if (reserved) fields.push({ index, end, ...(channel ? { channel } : {}) });
  }
  return fields;
}

export function ledgerReplyFields(detail: string): ReplyDeclaration[] {
  return scanLedgerReplyFields(maskMarkdownFences(detail));
}

export function decisionChoices(detail: string, maximumReplyLength = 500): DecisionChoices {
  detail = maskMarkdownFences(detail);
  const replies = scanLedgerReplyFields(detail);
  const replyDetails = ({ reply, channel }: ReplyDeclaration) =>
    ({ reply, ...(channel ? { replyChannel: channel } : {}) });
  const usable = ({ reply }: ReplyDeclaration) => reply !== undefined && reply.length <= maximumReplyLength;
  const malformed = replies.some((reply) => !usable(reply));
  let body = detail;
  for (const field of replies.toReversed()) {
    body = body.slice(0, field.index) + body.slice(field.index, field.end).replace(/[^\r\n]/g, " ") + body.slice(field.end);
  }
  const literals = [...detail.matchAll(literalSpan)];
  const marks = [
    ...[...detail.matchAll(choiceMark)].map((match) => ({ match, recommendation: false })),
    ...[...detail.matchAll(recommendationMark)].map((match) => ({ match, recommendation: true })),
  ].filter(({ match }) => body.slice(match.index, match.index + match[0].length).trim() &&
    literals.every((span) => match.index + match[0].length <= span.index || match.index >= span.index + span[0].length))
    .sort((a, b) => a.match.index - b.match.index);
  const choices: Choice[] = [];
  const assigned = new Set<number>();
  const choicesWithDeclarations = new Set<Choice>();
  let nextReply = 0;
  let ambiguous = false;
  let recommended: string | undefined;

  for (const [index, { match: mark, recommendation }] of marks.entries()) {
    const start = mark.index + mark[0].length;
    const end = marks[index + 1]?.match.index ?? body.length;
    const rawValue = body.slice(start, end);
    const value = rawValue.trim();
    if (recommendation) {
      recommended = value.replace(/\.$/, "") || undefined;
      continue;
    }
    const label = mark[1]?.trim().replace(/[:.]$/, "") ?? mark[2] ?? mark[3];
    if (mark[1] || label !== "Others") {
      const owned: ReplyDeclaration[] = [];
      const onOwnLine = mark.index === 0 || detail[mark.index] === "\n";
      const boundedChoice = marks[index + 1] !== undefined || choices.length > 0;
      const headingStart = detail.lastIndexOf("\n", start - 1) + 1;
      const headingIndent = detail.slice(headingStart, start).match(/^[ \t]*/)?.[0] ?? "";
      while (nextReply < replies.length && replies[nextReply].index < end) {
        const item = replies[nextReply++];
        if (item.index < start) continue;
        const lineStart = detail.lastIndexOf("\n", item.index) + 1;
        const replyIndent = detail.slice(lineStart, item.index);
        const indented = lineStart > start && /^[ \t]/.test(replyIndent);
        const aligned = onOwnLine && lineStart > start && replyIndent === headingIndent &&
          !/\n[ \t]*\n/.test(detail.slice(start, lineStart));
        if (indented || aligned || (lineStart <= start && (mark[1] || onOwnLine || boundedChoice || replies.length > 1))) {
          assigned.add(item.index);
          owned.push(item);
        }
      }
      const first = owned[0];
      const choiceReplies = owned.filter(usable);
      const pairs = new Set(choiceReplies.map(({ reply, channel }) => JSON.stringify([reply, channel])));
      if (pairs.size > 1) ambiguous = true;
      const reply = pairs.size === 1 ? choiceReplies[0] : undefined;
      const authorization = (first && fieldsOutsideLiterals(body.slice(start, first.index), authorizationField)[0]) ??
        fieldsOutsideLiterals(rawValue, authorizationField)[0];
      const effect = authorization
        ? (rawValue.slice(0, authorization.index) + rawValue.slice(authorization.index + authorization[0].length)).trim()
        : value;
      if (label && (value || owned.length)) {
        const choice = { label, detail: effect,
          ...(authorization ? { authorization: authorization[1].trim() } : {}),
          ...(reply ? replyDetails(reply) : {}) };
        choices.push(choice);
        if (owned.length) choicesWithDeclarations.add(choice);
      }
      continue;
    }
    for (const other of alternatives(value)) {
      const match = /^([^()]+?)(?:\s*\((.+)\))?\s*\.?$/.exec(other);
      const label = sentence(match?.[1] ?? other);
      if (label) choices.push({ label, detail: match?.[2] ? sentence(match[2]) + "." : "" });
    }
  }

  let selected = choices.find(({ label }) =>
    recommended?.toLowerCase() === label.toLowerCase()
    || (label.length === 1 && recommended?.toLowerCase() === "option " + label.toLowerCase()));
  if (!choices.length && recommended && /^(?:yes|no)$/i.test(recommended)) {
    selected = { label: sentence(recommended), detail: "" };
    choices.push(selected);
  }
  if (selected) selected.recommended = true;
  for (const reply of replies) {
    if (assigned.has(reply.index) || !usable(reply) ||
      choices.some((choice) => choice.reply === reply.reply && choice.replyChannel === reply.channel)) continue;
    if (selected && !selected.reply && !choicesWithDeclarations.has(selected)) Object.assign(selected, replyDetails(reply));
    else choices.push({ label: "Reply recorded in the ledger", detail: "", ...replyDetails(reply) });
  }

  return {
    context: body.slice(0, marks[0]?.match.index).trim(),
    choices,
    ...(malformed ? { replyProblem: "malformed" } : ambiguous ? { replyProblem: "ambiguous" } : {}),
    ...(recommended && !selected ? { recommendation: recommended } : {}),
  };
}
