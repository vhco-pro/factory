type Choice = { label: string; detail: string; recommended?: boolean; authorization?: string; reply?: string; replyChannel?: string };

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
const replyField = new RegExp(replyPrefix.source + `(?:"(${doubleQuotedText.source})"|“([^”\r\n]+)”|${codeReply.source})` + replySuffix.source, "gi");
const authorizationField = /(?:^|\n[ \t]*|(?<=[.!?;]) +)(?:\*\*)?Authorization(?:\*\*)?:(?:\*\*)?[ \t]*(.+?)\.?[ \t]*(?=\n|$)/gi;
const recommendationMark = /(?:\*\*)?\bRecommendation(?:\*\*)?:(?:\*\*)?/gi;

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

export function ledgerReplyFields(detail: string) {
  return fieldsOutsideLiterals(detail, replyField);
}

export function decisionChoices(detail: string, maximumReplyLength = 500) {
  const replyFields = ledgerReplyFields(detail);
  const replies = replyFields.map((match) => {
    const lineStart = detail.lastIndexOf("\n", match.index - 1) + 1;
    const indentation = /^[ \t]*/.exec(detail.slice(lineStart, match.index))![0];
    const code = match.groups!.code?.replace(/\r?\n([ \t]*)/g, (_line, spaces: string) =>
      " " + (spaces.startsWith(indentation) ? spaces.slice(indentation.length) : spaces));
    const unpadded = code?.startsWith(" ") && code.endsWith(" ") && /[^ ]/.test(code) ? code.slice(1, -1) : code;
    const exact = match[4]?.replace(/\\(["\\])/g, "$1") ?? match[5] ?? unpadded;
    return { start: match.index, exact, channel: match[1] ?? match[2] ?? match[3] };
  });
  const replyDetails = ({ exact, channel }: (typeof replies)[number]) =>
    ({ reply: exact, ...(channel ? { replyChannel: channel } : {}) });
  let body = detail;
  for (const field of replyFields.toReversed()) {
    body = body.slice(0, field.index) + " ".repeat(field[0].length) + body.slice(field.index + field[0].length);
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
  let nextReply = 0;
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
      let reply: (typeof replies)[number] | undefined;
      const onOwnLine = mark.index === 0 || detail[mark.index] === "\n";
      const boundedChoice = marks[index + 1] !== undefined || choices.length > 0;
      const headingStart = detail.lastIndexOf("\n", start - 1) + 1;
      const headingIndent = detail.slice(headingStart, start).match(/^[ \t]*/)?.[0] ?? "";
      while (nextReply < replies.length && replies[nextReply].start < end) {
        const item = replies[nextReply++];
        if (reply || item.start < start || item.exact.length > maximumReplyLength) continue;
        const lineStart = detail.lastIndexOf("\n", item.start) + 1;
        const replyIndent = detail.slice(lineStart, item.start);
        const indented = lineStart > start && /^[ \t]/.test(replyIndent);
        const aligned = onOwnLine && lineStart > start && item.channel && replyIndent === headingIndent &&
          !/\n[ \t]*\n/.test(detail.slice(start, lineStart));
        if (indented || aligned || (lineStart <= start && (mark[1] || onOwnLine || boundedChoice || replies.length > 1))) {
          reply = item;
        }
      }
      if (reply) assigned.add(reply.start);
      const authorization = (reply && fieldsOutsideLiterals(body.slice(start, reply.start), authorizationField)[0]) ??
        fieldsOutsideLiterals(rawValue, authorizationField)[0];
      const effect = authorization
        ? (rawValue.slice(0, authorization.index) + rawValue.slice(authorization.index + authorization[0].length)).trim()
        : value;
      if (label && (value || reply)) choices.push({
        label, detail: effect,
        ...(authorization ? { authorization: authorization[1].trim() } : {}),
        ...(reply ? replyDetails(reply) : {}),
      });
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
  const separate = replies.find((reply) => !assigned.has(reply.start) && reply.exact.length <= maximumReplyLength);
  if (separate && !choices.some(({ reply, replyChannel }) => reply === separate.exact && replyChannel === separate.channel)) {
    if (selected && !selected.reply) Object.assign(selected, replyDetails(separate));
    else choices.push({ label: "Reply recorded in the ledger", detail: "", ...replyDetails(separate) });
  }

  return {
    context: body.slice(0, marks[0]?.match.index).trim(),
    choices,
    ...(recommended && !selected ? { recommendation: recommended } : {}),
  };
}
