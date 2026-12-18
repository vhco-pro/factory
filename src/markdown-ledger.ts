import { createHash } from "node:crypto";
import { codeSpan, decisionChoices, fieldsOutsideLiterals, ledgerReplyFields, linesOutsideMarkdownFences,
  quotedNote } from "./decision-choices";
import { markdownLinks, referenceAt, repositoryLink } from "./forge";
import { archivedActivity, forgeReferences, ReportFieldError, validateHubReport, validateSnapshot, type ForgeReference, type Outcome, type SessionState } from "./ledger";

export type MarkdownLedger = { body: string; title: string; updatedAt: string };

function replaceMarkdownLinks(value: string, render: (label: string, href: string) => string,
    outside = (text: string) => text) {
  const parts: string[] = [];
  let tail = 0;
  for (const { index, end, label, href } of markdownLinks(value)) {
    parts.push(outside(value.slice(tail, index)), render(label, href));
    tail = end;
  }
  parts.push(outside(value.slice(tail)));
  return parts.join("");
}

function plain(value: string, limit = 500, repository?: string) {
  const source = repository ? value : replaceMarkdownLinks(value, (label) => label);
  const text = source
    .replace(/\\([|*_])/g, "$1")
    .replace(/\*\*|(\x60[0-9a-f]{7,40}\x60)|\x60/gi, (_markup, revision) => repository && revision ? revision : "")
    .replace(/[\s\x00-\x1f\x7f]+/g, " ")
    .trim();
  return text.length <= limit ? text : text.slice(0, limit - 1).trimEnd() + "…";
}

function key(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function sections(body: string, rawSections?: Map<string, string[]>) {
  const found = new Map<string, string[]>();
  let current: string[] | undefined;
  let raw: string[] | undefined;
  const lines = body.split(/\r?\n/);
  for (const [index, line] of [...linesOutsideMarkdownFences(lines)].entries()) {
    if (line === undefined) { raw?.push(lines[index]); continue; }
    const heading = /^## (.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const name = heading[1].trim().toLowerCase();
      if (found.has(name)) throw new Error("Repeated workstream heading");
      current = [];
      raw = [];
      found.set(name, current);
      rawSections?.set(name, raw);
    } else if (/^# /.test(line)) {
      current = undefined;
      raw = undefined;
    } else {
      current?.push(line);
      raw?.push(lines[index]);
    }
  }
  return found;
}

function cells(line: string) {
  return line.trim().slice(1, -1).split(/(?<!\\)\|/).map((part) => part.trim());
}

function sessionState(description: string): SessionState {
  if (/^(?:done|merged|delivered|finished)\b/i.test(description) || archivedActivity(description)) return "done";
  if (/^(?:failed|error)\b/i.test(description)) return "failed";
  if (/\b(?:blocked|waits? (?:on|for)|waiting (?:on|for)|on hold)\b/i.test(description)) return "blocked";
  if (/\b(?:working|running|active|in progress|review|revision|building|accepted|draft pr)\b/i.test(description)) return "active";
  return "unknown";
}

function workItems(lines: string[], repository?: string) {
  const table = lines.filter((line) => /^\s*\|.*\|\s*$/.test(line)).map(cells);
  const headers = table[0]?.map((cell) => plain(cell).toLowerCase()) ?? [];
  const feature = headers.findIndex((column) => ["feature", "work item", "work"].includes(column));
  const state = headers.indexOf("state");
  const next = headers.indexOf("next step");
  if ([feature, state, next].includes(-1) || !table[1]?.every((cell) => /^:?-{3,}:?$/.test(cell))) {
    throw new Error("Workstream sub-session table is unavailable");
  }
  return table.slice(2).map((row, index) => {
    // The Mac ledger also uses a four-cell row with feature, local session, state and next step.
    const short = row.length === 4 && headers.length === 6
      && feature === 0 && state === 4 && next === 5
      && headers[1] === "worktree (mac)" && headers[2] === "branch" && headers[3] === "local session";
    if (row.length !== headers.length && !short) throw new Error("Workstream sub-session row has the wrong columns");
    const name = plain(row[feature], 500, repository);
    if (!name) throw new Error("Workstream sub-session row has no feature");
    const rawActivity = row[short ? 2 : state];
    const activity = plain(rawActivity, 500, repository) || "State not recorded";
    const phase = sessionState(plain(rawActivity));
    const featureText = repository
      ? replaceMarkdownLinks(row[feature], (label, href) => repositoryLink(repository, href) ? label : "")
      : row[feature];
    const issues = new Set([...featureText.matchAll(/(?:#|\/issues\/)(\d+)/g)].map((match) => match[1]));
    if (repository) {
      for (const { href } of markdownLinks(row[feature])) {
        const reference = referenceAt(repository, href);
        if (reference) issues.add(String(reference.number));
      }
    }
    const localSession = row[short ? 1 : headers.indexOf("local session")] ?? "";
    return { issues, rawActivity, localSession, session: {
      id: repository ? "work-" + (index + 1) : "work-" + key(name),
      name,
      state: phase,
      activity,
      blockers: phase === "blocked" ? [{ id: "ledger", label: activity }] : [],
      next: plain(row[short ? 3 : next], 500, repository) || "No next step recorded",
      owner: "See the open decisions in the ledger",
      host: "Host not recorded",
      harness: /\bcodex exec\b/i.test(localSession) ? "Codex" : "Harness not recorded",
      checkedAt: null,
    } };
  });
}

function listItems(lines: string[], rawItems?: string[][]) {
  const items: string[] = [];
  const contentIndents: number[] = [];
  let paragraphBreak = false;
  let rawBreak = false;
  for (const [index, line] of [...linesOutsideMarkdownFences(lines)].entries()) {
    const original = lines[index];
    const capture = () => {
      const item = rawItems?.at(-1);
      if (item) { if (rawBreak) item.push(""); item.push(original); }
      rawBreak = false;
    };
    if (line === undefined) { capture(); continue; }
    if (!line.trim()) {
      paragraphBreak = true;
      rawBreak = true;
      continue;
    }
    const whitespace = /^[ \t]*/.exec(line)![0];
    const indent = whitespace.replaceAll("\t", "    ").length;
    while (contentIndents.length && indent < contentIndents.at(-1)!) contentIndents.pop();
    const parentIndent = contentIndents.at(-1) ?? 0;
    if (indent >= parentIndent + 4) { capture(); continue; }
    const bullet = /^([-*+]|\d{1,9}[.)])( +)(\S.*)$/.exec(line.trimStart());
    if (contentIndents.length) {
      const newline = paragraphBreak ? "\n\n" : "\n";
      items[items.length - 1] += newline + line.slice(Math.min(contentIndents[0], whitespace.length)).trimEnd();
      capture();
    } else if (bullet) {
      items.push(bullet[3]);
      rawItems?.push([original]);
      rawBreak = false;
    } else if (!paragraphBreak) capture();
    paragraphBreak = false;
    if (bullet) {
      contentIndents.push(indent + bullet[1].length + bullet[2].length);
    }
  }
  return items;
}

function ownerQuestions(lines: string[], items: ReturnType<typeof workItems>, repository?: string) {
  const display = (value: string) => plain(value, 500, repository);
  const displayChoice = (value: string) => plain(value, repository ? Infinity : 500, repository);
  const rawItems: string[][] = [];
  const questions = listItems(lines, rawItems).map((source, index) => ({ source, rawQuestion: rawItems[index].join("\n") }))
    .filter(({ source }) => !/^(?:none|no (?:open|pending) (?:decisions|questions))[.!]?$/i.test(plain(source)));
  return questions.map(({ source, rawQuestion }, questionIndex) => {
    const bold = /^\*\*([^\n]+?)\*\*\s*/.exec(source);
    const title = bold?.[1] ?? source;
    const detail = bold ? source.slice(bold[0].length) : source;
    const replies = ledgerReplyFields(detail);
    const outsideReply = ({ index, 0: field }: RegExpExecArray) => replies.every((reply) =>
      index + field.length <= reply.index || index >= reply.end);
    const targetLine = fieldsOutsideLiterals(detail, /(?:^|\n[ \t]*|(?<=[.!?;]) +)(?:\*\*)?Target(?:\*\*)?:(?:\*\*)?[ \t]*(.+?)(?:[.!;](?=\s|$)|(?=\n|$))/gi)
      .find(outsideReply);
    const targetText = targetLine ? display(targetLine[1]) : "";
    const revisionLine = fieldsOutsideLiterals(detail, /(?:^|\n[ \t]*|(?<=[.!?;]) +)(?:\*\*)?Revision(?:\*\*)?:(?:\*\*)?[ \t]*(?:\x60(?<code>[^\x60\n]+)\x60|(?<emphasis>\*{1,2}|_{1,2})(?<emphasized>[A-Za-z0-9_/-]+?)\k<emphasis>|(?<plain>[A-Za-z0-9_/-]+))(?:[.!;](?=\s|$))?/gi)
      .find(outsideReply);
    const pinnedTarget = /^(.*?) at (\x60?)([a-f0-9]{7,40})\2$/i.exec(targetText);
    const revision = plain(revisionLine?.groups?.code ?? revisionLine?.groups?.emphasized ?? revisionLine?.groups?.plain ?? pinnedTarget?.[3] ?? "");
    let questionText = detail;
    for (const field of [targetLine, revisionLine].filter((match) => match !== undefined).sort((a, b) => b.index - a.index)) {
      questionText = questionText.slice(0, field.index) + "\n" + questionText.slice(field.index + field[0].length);
    }
    const validChannel = (name: string) => name.trim() && name.length <= 500 && !/[\x00-\x1f\x7f]/.test(name);
    const replyFields = ledgerReplyFields(questionText);
    const recordedChannels = [...new Set(replyFields.flatMap(({ channel }) => channel === undefined ? [] : [channel]))];
    const parsed = decisionChoices(questionText, repository ? Infinity : undefined);
    if (repository) {
      const invalidChoice = parsed.choices.findIndex(({ replyChannel }) =>
        replyChannel !== undefined && !validChannel(replyChannel));
      if (invalidChoice !== -1) {
        throw new ReportFieldError(`questions.${questionIndex}.options.${invalidChoice}.replyChannel`, "Invalid choice channel");
      }
      if (recordedChannels.some((channel) => !validChannel(channel))) {
        throw new ReportFieldError(`questions.${questionIndex}.channel`, "Invalid answer channel");
      }
    }
    const channels = recordedChannels.filter(validChannel);
    const replyChoices = parsed.choices.filter(({ reply }) => reply);
    const channel = channels.length === 1 &&
      replyChoices.every(({ replyChannel }) => replyChannel === channels[0])
      ? channels[0] : null;
    const href = [...markdownLinks(detail)].find(({ href }) => /^https:\/\//.test(href))?.href;
    const link = href ? URL.parse(href) : null;
    const issueNumbers = new Set([...title.matchAll(/#(\d+)/g)].map((match) => match[1]));
    const matches = items.filter((item) => [...item.issues].some((issue) => issueNumbers.has(issue)));
    return {
      id: "ask-" + key(source),
      sessionId: matches.length === 1 ? matches[0].session.id : null,
      title: display(title),
      reason: display(parsed.context) || "See the open decision in the ledger.",
      target: (pinnedTarget?.[1] ?? targetText) || null,
      ...(revision ? { targetRevision: revision } : {}),
      channel,
      replyProblem: parsed.replyProblem,
      rawQuestion,
      options: parsed.choices.map(({ authorization, replyChannel, ...choice }) => ({
        ...choice, label: displayChoice(choice.label), detail: displayChoice(choice.detail),
        ...(authorization ? { authorization: plain(authorization, Infinity, repository) } : {}),
        ...(replyChannel && validChannel(replyChannel) && replyChannel !== channel ? { replyChannel } : {}),
      })),
      ...(parsed.recommendation ? { recommendation: display(parsed.recommendation) } : {}),
      ...(link && !link.username && !link.password ? { source: link.href } : {}),
    };
  });
}

// A leading merge assertion may carry PR notes or group several completed PRs.
const reportAnnotation = String.raw`(?: \([^()]+\))?`;
const completionIdentifier = String.raw`(?:(?:PR|pull request) )?#\d+`;
const completionReference = completionIdentifier + reportAnnotation;
const completionList = completionReference + String.raw`(?:(?:, and |, | and )` + completionReference + String.raw`)*`;
const groupOfCompletions = completionReference + String.raw`(?:, and |, | and )` + completionList;
const checkName = String.raw`(?:CI(?: checks)?|GitHub Actions(?: checks)?|` +
  String.raw`(?:(?:GitHub(?: status)?|browser|integration|lint|macOS|release|smoke|status|type|unit) )?(?:builds?|checks?|tests?|test suites?))`;
const checkSubject = String.raw`(?:(?:all|both) )?(?:the )?` + checkName;
const listSeparator = String.raw`(?:, (?:and )?| and )`;
const checkResult = checkSubject + `(?:${listSeparator}${checkSubject})* (?:had )?(?:passed|succeeded)`;
const completedChecks = checkResult + `(?:${listSeparator}${checkResult})*`;
const completedCheckOpening = "^After " + completedChecks + ", ";
const mergeDestination = String.raw`(?: into [\w./-]+)?(?: after ` + completedChecks + ")?";
const conditionalWords = String.raw`(?:if|unless|when|once|provided|assuming|only after|(?:as|so) long as|on condition that)`;
const conditionalClaim = new RegExp(String.raw`\b` + conditionalWords + String.raw`\b`, "i");
const conditionalOpening = new RegExp("^" + conditionalWords + String.raw`\b`, "i");
const independentVerification = /^,? and verified(?: (?<object>[^().;:!?]+?))? (?:when|once|(?:only )?after|before) (?<timing>\S.*)$/i;
const otherVerificationClause = /,|\b(?:and|or|but|after|before)\b/i;
const verificationObject = String.raw`(?:(?:the|a|an|its|our) )?(?:` + checkName +
  String.raw`|(?:(?:build|test) )?(?:results?|output)|artifacts?|logs?|it|them)`;
const verificationObjectList = new RegExp(`^${verificationObject}(?:${listSeparator}${verificationObject})+$`, "i");
const reportedMergeList = new RegExp(
  String.raw`^(?:the )?(?:owner|orchestrator)(?: then)? merged (` + completionList + ")" + mergeDestination +
    String.raw`(?=$|\.(?: |$)|; |, accepted | and accepted | on its [^,.]+ reviews and green CI(?:[,.]|$)|` +
    String.raw` and (?:ran|completed|passed|verified) \S|, and verified \S)`,
  "i",
);
const reportedMerge = new RegExp(String.raw`^(?:PR|pull request) #(\d+) (?:was )?merged` + mergeDestination + reportAnnotation + String.raw`\.?$`, "i");
const deliveryDestination = String.raw`(?: to (?:the )?workstream)?` + reportAnnotation + String.raw`\.?$`;
const reportedDeliveryList = new RegExp(String.raw`^(?:(?:the )?(?:owner|orchestrator) )?delivered (` + completionList + ")" +
  deliveryDestination, "i");
const reportedPassiveMergeList = new RegExp("^(" + groupOfCompletions + String.raw`) (?:(?:was|were) )?merged` +
  mergeDestination + reportAnnotation + String.raw`\.?$`, "i");
const reportedPassiveDeliveryList = new RegExp("^(" + groupOfCompletions + String.raw`) (?:(?:was|were) )?delivered` +
  deliveryDestination, "i");
const reportedDelivery = new RegExp(String.raw`^(?:PR|pull request) #(\d+) (?:was )?delivered` + deliveryDestination, "i");
const reportedMerges = [reportedMergeList, reportedMerge, reportedPassiveMergeList];
const reportedDeliveries = [reportedDeliveryList, reportedDelivery, reportedPassiveDeliveryList];
const reportedCompletions = [...reportedMerges, ...reportedDeliveries];
const exampleEvent = String.raw`(?:example|sample|hypothetical|simulation|simulated|rehearsal|dry[- ]run)`;
const exampleContext = String.raw`(?:(?:an?|the|(?:today|yesterday|tomorrow|last (?:night|week|month)|this (?:morning|week|month))[’']s) )?(?:(?:local|staging|test|sandbox|QA) )?` + exampleEvent;
const rehearsalDescription = String.raw`${exampleContext}(?: only)?\b`;
const nominalRehearsal = String.raw`(?:is|was|were) (?:(?:only|just) )?(?:(?:in|for|during) )?${rehearsalDescription}`;
const reviewRole = String.raw`(?:owner|orchestrator|maintainer|reviewer)`;
const questionActor = String.raw`(?:I|you|he|she|we|they|anyone|anybody|someone|somebody|(?:the )?${reviewRole})`;
const verificationActionVerb = String.raw`(?:check|confirm|validate|verify)`;
const verificationComplement = String.raw`(?:if|that|whether(?: +or +not)?) +`;
const confirmationNote = String.raw`\(\s*(?:can|could|would) ${questionActor} +(?:please +)?${verificationActionVerb}` +
  String.raw`(?: +(?:it|this|that))?\?\s*\)`;
const bareConfirmationNote = new RegExp("^" + confirmationNote + "$", "i");
const outstandingConfirmation = new RegExp(String.raw`^${questionActor} +(?:(?:has|have|had) +yet +to|` +
  String.raw`still +needs? +to) +${verificationActionVerb} +${verificationComplement}`, "i");
const verifyingRole = String.raw`(?:(?:the )?${reviewRole}(?:[’']s)? )?`;
const verificationTopic = String.raw`(?:approval|confirmation|review|verification|validation)`;
const verificationSubject = String.raw`${verifyingRole}(?:(?:further|additional) )?(?:independent )?${verificationTopic}`;
const verificationPastParticiple = String.raw`(?:independently )?(?:checked|verified|confirmed|validated|substantiated)`;
const provisionalQualifier = String.raw`(?:(?:pending|awaiting|subject to) ${verificationSubject}|` +
  String.raw`reported,?(?: but)? not (?:yet )?${verificationPastParticiple})`;
const uncertainty = String.raw`(?:unchecked|unverified|unconfirmed|unsubstantiated|not (?:yet )?${verificationPastParticiple}|` +
  provisionalQualifier + ")";
const reportNoun = String.raw`(?:claims?|assertions?|reports?|status(?:es)?)`;
const referentialClaim = String.raw`(?:this|that|the(?: current)?) (?:${reportNoun}|correction|completion)`;
const annotationPart = String.raw`(?:[^()]|\([^()]*\))`;
const parenthetical = String.raw`\(${annotationPart}*\)`;
const annotationSeparator = String.raw`(?:[,;:]|\.(?=\s|\))|[\u2013\u2014]| - )`;
const clockTime = String.raw`(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?: UTC)?`;
const uncertaintyContext = String.raw`(?: (?:as of|at) (?:(?:the )?last (?:check|review|verification)|` +
  String.raw`this (?:morning|afternoon|evening)|today|yesterday|\d{4}-\d{2}-\d{2}|${clockTime})|` +
  String.raw` (?:from|per) ${verifyingRole}(?:the )?(?:notes?|reports?|ledger))?` +
  String.raw`(?: by (?:[^();]|\([^()]*\))+)?`;
const unverifiedAuxiliary = String.raw`(?:still )?(?:(?:has|have|had) (?:not|never)|(?:has|have|had)n['’]t) (?:yet )?`;
const verificationRecency = String.raw`(?: (?:yet|as yet|so far|to date))?`;
const unverifiedPerfect = String.raw`${unverifiedAuxiliary}been ${verificationPastParticiple}`;
const unverifiedPredicate = String.raw`(?:(?:is|are|was|were|remains?) (?:(?:still|currently|now) )?${uncertainty}|${unverifiedPerfect})`;
const activeUnverifiedPredicate = String.raw`${questionActor} ${unverifiedAuxiliary}${verificationPastParticiple}`;
const referentialUncertainty = String.raw`(?:${referentialClaim} ${unverifiedPredicate}|` +
  String.raw`${activeUnverifiedPredicate} ${referentialClaim})`;
const referentialRehearsal = String.raw`${referentialClaim} ${nominalRehearsal}` +
  String.raw`(?: (?:for|of|during|before|after|to) (?:[^();]|\([^()]*\))+)?`;
const referentialQualification = String.raw`(?:${referentialUncertainty}\b|${referentialRehearsal})`;
const uncertaintyNote = String.raw`(?:(?:(?:all|both)(?: (?:are|were))? )?${uncertainty}(?: ${reportNoun})?|` +
  String.raw`${referentialQualification})${verificationRecency}${uncertaintyContext}` +
  String.raw`(?: (?:because|due to|until|while|since) (?:[^();]|\([^()]*\))+)?`;
const standaloneUncertaintyNote = new RegExp("^" + uncertaintyNote + "$", "i");
const annotatedUncertainty = String.raw`\((?:${annotationPart}*?${annotationSeparator})?\s*${uncertaintyNote}\s*` +
  String.raw`(?:${annotationSeparator}${annotationPart}*)?\)`;
const plainUncertainty = String.raw`\b(?:${uncertainty} ${reportNoun}|${provisionalQualifier})\b`;
const uncertaintyQualifier = new RegExp(
  String.raw`^(?:[^()]|${parenthetical})*?${plainUncertainty}|${annotatedUncertainty}|${confirmationNote}`, "i");
const uncertaintyOpening = new RegExp(`^(?:${plainUncertainty}|${annotatedUncertainty})`, "i");
const rehearsalQualifier = new RegExp(
  String.raw`\b(?:(?:in |for |during |(?:was|is) (?:only |just )?|(?:only|just) )` + exampleContext +
    String.raw`\b|` + exampleEvent + String.raw` only\b)|\(\s*` +
  String.raw`(?:(?!(?:not|no|never|after|following)\b|non-)[\w-]+ )*` + exampleEvent +
  String.raw`(?: only)?\s*(?:\)|(?=[.;:]))`, "i");
const nonFactualQualifier = new RegExp(rehearsalQualifier.source + "|" + uncertaintyQualifier.source, "i");
const linkCondition = String.raw`(?:only )?${conditionalWords}\b`;
const completionLinkQualifier = linkQualifier(linkCondition);
const correctionPrefix = String.raw`Correction(?: to \d{4}-\d{2}-\d{2})?:\s*`;
const datedCorrection = /^Correction to (\d{4}-\d{2}-\d{2}):/i;
const unconfirmedMerge = new RegExp(String.raw`\b(?:${correctionPrefix}|(?:still|remains) open\b)|` + nonFactualQualifier.source, "i");
const sharedSubjects = String.raw`(?:(?:both|all) )?`;
const openPredicate = String.raw`(?:(?:is|are) ` + sharedSubjects +
  String.raw`(?:still |now |currently )?|still |remains? )open`;
const openCorrectionEnd = String.raw`(?: \([^()]+\))?(?=$|[.;](?: |$)| (?:because|since) )`;
const retractedMerge = new RegExp(
  String.raw`^(?:${correctionPrefix})?(` + completionList +
    String.raw`) (?:(?:was|were) )?(?:(?:only|just) merged|merged (?:only|just)) (?:in|for|during) ` + exampleContext +
    String.raw`\b|^${correctionPrefix}(` + completionList + ") " + openPredicate + openCorrectionEnd, "i");
const standaloneOpen = new RegExp("^" + completionList + " " + openPredicate + openCorrectionEnd, "i");
const reportOpenClaim = new RegExp(String.raw`^(?:Update:\s*|${correctionPrefix})?(?:${completionList}|it|this|that) ` +
  String.raw`(?:only |just )?${openPredicate}\b`, "i");
const completionSubjectsOnly = new RegExp(String.raw`^(?:${correctionPrefix})?` + completionList + "$", "i");
const deniedCompletion = String.raw`(?:(?:was|were) )?(?:never|not) |(?:has|have|had) (?:never|not) been `;
const groupedRetraction = new RegExp(
  String.raw`^(?:${correctionPrefix})?(?:(` + completionList + ") (?:" + deniedCompletion + ")(merged|delivered)" +
    String.raw`|(?:the )?(?:owner|orchestrator) (?:did not|never) (merge|deliver) (` + completionList + String.raw`))\b`, "i");
const completionTiming = /\b(?:never|not) (?:been )?(?:merge(?:d)?|deliver(?:ed)?)\b.*?\b(?:until|before)\b/i;
const stillOpen = /\b(?:still|remains) open\b/i;
// Shared link spans become parser-only tokens. Clause grammar never scans inside a URL.
const assertionLink = String.raw`\uE000[lp]u?\d+\uE001`;
const linkedPullSubject = String.raw`\uE000pu?\d+\uE001`;
const qualifiedLink = new RegExp(String.raw`\uE000[lp]u\d+\uE001`);
const emphasizedLink = new RegExp(String.raw`(?<!\\)(\*{1,3}|_{1,3})(${assertionLink})\1`, "g");
const reportLiteral = assertionLink + "|" + parenthetical;
const noteToken = new RegExp(assertionLink + "|( *" + parenthetical + ")", "gi");
const evidenceLink = String.raw`(?:(?:source|evidence|proof):? )?${assertionLink}`;
const evidenceLinkList = String.raw`${evidenceLink}(?:${listSeparator}${evidenceLink})*`;
const noteEvidenceBoundary = new RegExp(String.raw`${evidenceLinkList}|${parenthetical}|(?<boundary>[,;]|\.(?=\s|$)|[\u2013\u2014]| - )`, "gi");
const independentEvidence = new RegExp(String.raw`^\s*${evidenceLinkList}\s*$`, "i");
const labelledNoteEvidence = new RegExp(String.raw`^(?:source|evidence|proof): +${evidenceLinkList}$`, "i");
const itemIdentifier = String.raw`(?:(PR|pull request|issue) )?#([1-9]\d*)\b`;
const linkListSeparator = String.raw`(?:${listSeparator}|,? (?:as well as|along with|together with) )`;
const linkItemQuantity = String.raw`(?:(?:all|both) )?`;
const namedLinkSubject = String.raw`${linkItemQuantity}${itemIdentifier}`;
const linkItemList = String.raw`${namedLinkSubject}(?:${linkListSeparator}${itemIdentifier})*`;
const linkTargetPreposition = String.raw`(?:for|on|about|regarding)`;
const targetEmphasis = String.raw`(?:only|specifically)`;
const linkTargetConnector = String.raw`(?:${targetEmphasis} )?${linkTargetPreposition}(?: ${targetEmphasis})?`;
const addressedItemSeparator = String.raw`${linkListSeparator}(?:also )?(?:${linkTargetConnector} )?`;
const addressedLinkItemList = String.raw`${namedLinkSubject}(?:${addressedItemSeparator}${itemIdentifier})*`;
const verificationTime = String.raw`(?:(?:still|currently|now) )?`;
const verificationCopula = String.raw`(?:is|are|remains?)`;
const verificationStatus = String.raw`${verificationTime}(?:pending|outstanding|awaited)\b`;
const pendingVerificationPredicate = String.raw`(?:${verificationCopula} )?${verificationStatus}`;
const pendingVerification = String.raw`${verificationSubject} ${pendingVerificationPredicate}`;
const linkVerificationNeed = String.raw`(?:needs?|requires?)`;
const linkVerificationRequirement = String.raw`(?:awaits?|${linkVerificationNeed})`;
const verificationRequirementAtStart = new RegExp(String.raw`^(?:${linkVerificationRequirement}|have to)\b`, "i");
const verificationParticiple = String.raw`(?:checked|verified|confirmed|validated)`;
const verificationResult = String.raw`(?:independently )?${verificationParticiple}`;
const unfinishedVerificationHelper = String.raw`(?:not (?:yet )?|never |(?:has|have|had)n['’]t (?:yet )?)`;
const verificationAction = String.raw`(?:be ${verificationResult}|receive ${verificationSubject})`;
const verificationInfinitive = String.raw`to ${verificationAction}`;
const verificationObligation = String.raw`(?:must ${verificationTime}${verificationAction}|` +
  String.raw`(?:has|have|${verificationCopula} ${verificationTime}required) ${verificationInfinitive})`;
const unfinishedLinkVerification = String.raw`(?:${unfinishedVerificationHelper}(?:been ${verificationResult}|received ${verificationSubject})|` +
  String.raw`(?:yet|${linkVerificationNeed}) ${verificationInfinitive}|not (?:yet )?independently ${verificationParticiple}|` +
  String.raw`(?:missing|lacks?) independent ${verificationTopic}|${linkVerificationRequirement} ${verificationSubject}|${verificationObligation})`;
const linkedUncertaintyWords = String.raw`(?:${uncertainty}|${pendingVerification}|${unfinishedLinkVerification})`;
const verificationAddress = String.raw`${verificationSubject} ${linkTargetConnector}`;
const verificationListTail = String.raw`(?: ${pendingVerificationPredicate}|, ${verificationCopula} ${verificationStatus})`;
const pendingVerificationForItems = String.raw`${verificationAddress} ${addressedLinkItemList}${verificationListTail}`;
const scopedLinkUncertainty = String.raw`(?:${linkedUncertaintyWords}(?: ${reportNoun})? ${linkTargetConnector} (?<items>${addressedLinkItemList})|` +
  String.raw`${verificationAddress} (?<subjectItems>${addressedLinkItemList})${verificationListTail})`;
const linkUncertaintyForItem = new RegExp(String.raw`\b${scopedLinkUncertainty}`, "i");
const linkUncertaintyPredicate = new RegExp(
  String.raw`^(?:is|are|was|were|remains?|has|have|had) ${verificationTime}(?=(?<qualifier>${linkedUncertaintyWords})\b)`, "i");
const sharedLinkSubjects = new RegExp(String.raw`^(?:${linkTargetPreposition} )?${linkItemList}$`, "i");
const namedLinkOpening = String.raw`(?:(?:and|but) )?${namedLinkSubject}`;
const namedLinkPredicate = String.raw`${verificationTime}(?:is|are|was|were|has|have|had|can|could|will|would|must|may|might|should|${linkVerificationRequirement}|stays?|remains?)\b`;
const addressedLinkBoundary = String.raw`(?:${annotationSeparator}\s*(?:(?:and|but) )?| +(?:and|but) +)`;
// Keep a list of verification targets together when the pending predicate follows it.
const linkSubjectBoundary = new RegExp(parenthetical + "|" + pendingVerificationForItems +
  String.raw`|(?<boundary>(?:${addressedLinkBoundary}(?=${scopedLinkUncertainty})|` +
  String.raw`[.;]\s*(?=${namedLinkOpening})|${annotationSeparator}\s*(?:(?:and|but) )?(?=${namedLinkSubject} (?:${namedLinkPredicate}|${linkCondition}))|` +
  String.raw` +(?:and|but) +(?=${namedLinkSubject} ${namedLinkPredicate})))`, "gi");
const inlineLinkUncertainty = new RegExp(
  plainUncertainty + String.raw`|\b(?:${pendingVerification}|${unfinishedLinkVerification})\b`, "gi");
const linkedRehearsalQualifier = new RegExp(rehearsalQualifier.source, "gi");
const negatedLinkQualifier = new RegExp(
  String.raw`\b(?:not|no|never|(?:did|do|does|is|was|were|has|have|had)n[’']t)(?: (?:just|only|longer|any longer))?` +
  String.raw`(?: (?:currently|presently|now|still|yet|already))?(?: (?:a|an|the))? *$`, "i");
const historicalVerificationRequirement = /\b(?:did(?: (?:once|previously|earlier))?|used to) *$/i;
const pastAwaiting = /\b(?:was|were|had been|used to be)(?: (?:still|previously|earlier|once))? *$/i;
const completedApproval = new RegExp(String.raw`(?:\b(?:but|and|then) |[,;]\s*)(?:the )?${reviewRole} ` +
  String.raw`(?:(?:has|have|had) )?(?:(?:now|already|since) )?(?:approved|confirmed|verified|validated|signed off)` +
  String.raw`(?: (?:it|this|the (?:PR|pull request)))?(?=$|[,;.?!]| +(?:and|but) )`, "i");
const optionalNotesInstruction = /\b(?:see|consult|refer to) (?:the )?notes?,? if (?:needed|necessary|you need (?:more|further) details?)\b/gi;
const foreignForgeItem = "[foreign GitHub item]";
const identifiedItem = String.raw`(?:${itemIdentifier}|\[foreign GitHub item\])`;
const noteSubjects = new RegExp(String.raw`^(?:${linkTargetPreposition} )?${linkItemQuantity}(${identifiedItem}(?:${linkListSeparator}${identifiedItem})*)`, "i");
const reportVerificationAddress = String.raw`${verificationSubject} (?:of|${linkTargetConnector})`;
const reportVerificationOpening = new RegExp("^" + reportVerificationAddress + " ", "i");
const reportContrastBoundary = String.raw`,\s+(?:but|while)\s+`;
const reportVerificationAnd = String.raw`,? +and `;
const reportCommaAnd = String.raw`, +and `;
const reportVerificationConnector = String.raw`(?:${reportVerificationAnd}|${reportContrastBoundary})`;
const reportVerificationRemainder = String.raw`(?:${reportContrastBoundary}|${reportCommaAnd})`;
const reportNotes = String.raw`(?:the )?(?:[a-z][a-z-]* ){0,3}(?:notes|docs|documentation)\b`;
const independentReportNote = String.raw`(?:(?:the )?${reviewRole} (?:updated|edited|wrote|recorded|posted|published) ${reportNotes}|` +
  String.raw`${reportNotes} (?:is|are|was|were) (?:available|ready|updated|published)\b)`;
const reportNote = new RegExp(String.raw`^${independentReportNote}\.?$`, "i");
const reportCheckOrNoteOpening = String.raw`(?:${reportVerificationAddress} |${independentReportNote}(?=$|[,.;!?]| +and ))`;
const reportVerificationJoin = new RegExp(reportLiteral +
  String.raw`|(?<boundary>${reportVerificationAnd}(?=${reportCheckOrNoteOpening})|${reportVerificationRemainder})`, "gi");
const reportRemainderBoundary = new RegExp("^" + reportVerificationRemainder, "i");
const addressedReportItem = String.raw`(?:${identifiedItem}|${assertionLink}|\[unverified link\])`;
const addressedReportItems = String.raw`${linkItemQuantity}${addressedReportItem}(?:${addressedItemSeparator}${addressedReportItem})*`;
const completedVerificationListTail = String.raw`(?: |, )` +
  String.raw`(?:${verificationCopula} ${verificationTime}(?:complete|completed|finished|done)|(?:has|have) been (?:completed|finished|done))\b`;
const addressedReportClause = (items: string, tail: string) => String.raw`${reportVerificationAddress} ${items}${tail}`;
const invertedVerificationQuestion = String.raw`(?:is|are) ${reportVerificationAddress} ${addressedReportItems} ${verificationStatus}`;
const declarativeVerificationQuestion = addressedReportClause(addressedReportItems, verificationListTail);
const contrastiveQuestionJoin = String.raw`(?:,\s*|\s+)but\s+`;
const reportPendingCheck = new RegExp("^" + addressedReportClause(`(?<items>${addressedReportItems})`, verificationListTail), "i");
const checkContinuationPrerequisite = String.raw`(?:(?:only|just) )?(?:${conditionalWords}|until|before|after)`;
const reportCheckContinuation = new RegExp(
  String.raw`^(?:and|but) (?!${checkContinuationPrerequisite}\b)\S`, "i");
const sourceLabel = /^(?:source|evidence|proof)\b/i;
const addressedReportVerification = new RegExp("^" + addressedReportClause(`(?<items>${addressedReportItems})`,
  `(?:(?<pending>${verificationListTail})|${completedVerificationListTail})`) + String.raw`\.?$`, "i");
const rawReportVerification = addressedReportClause(addressedReportItems, `(?:${verificationListTail}|${completedVerificationListTail})`);
const reportCheckOrNote = String.raw`(?:${rawReportVerification}|${independentReportNote})`;
const reportVerificationTails = reportCheckOrNote + String.raw`(?:${reportVerificationConnector}${reportCheckOrNote})*`;
const reportStatementBoundary = new RegExp(reportLiteral + String.raw`|(?<boundary>[.!?;](?=\s|$))`, "gi");
const reportPunctuation = new RegExp(reportLiteral +
  String.raw`|(?<contrast>${reportContrastBoundary})(?=(?<verification>${reportVerificationTails})(?=$|${reportVerificationRemainder}))|` +
  String.raw`(?<ordinaryAnd>${reportCommaAnd})(?!${reportCheckOrNoteOpening})|` +
  String.raw`(?<boundary>${reportContrastBoundary})`, "gi");
const reportFollowUpQualifier = new RegExp(String.raw`\b(?:${conditionalWords}|until|before|after)\b|` + nonFactualQualifier.source, "i");
const completionSubject = String.raw`(?:${completionIdentifier}|${linkedPullSubject})` + reportAnnotation;
const completionSubjectList = completionSubject + String.raw`(?:(?:, and |, | and )` + completionSubject + String.raw`)*`;
const factualQuestionAuxiliary = String.raw`(?:am|is|are|was|were|do|does|did|has|have|had)`;
// Questions with "should" can ask for advice even when they use the perfect aspect.
const possiblePastModal = String.raw`(?:can|could|would|may|might|must)`;
const modalQuestionAuxiliary = String.raw`(?:${possiblePastModal}|should|will|shall)`;
const questionNegation = String.raw`(?:n['’]t)?`;
const factualQuestionVerb = String.raw`${factualQuestionAuxiliary}${questionNegation} +`;
const possiblePastQuestionVerb = String.raw`(?:${possiblePastModal}${questionNegation}|can['’]t) +`;
const questionVerb = String.raw`(?:(?:${factualQuestionAuxiliary}|${modalQuestionAuxiliary})${questionNegation}|(?:can|won|shan)['’]t) +`;
const questionItem = String.raw`(?:${completionIdentifier}|${assertionLink}|issue #[1-9]\d*)` + reportAnnotation;
const questionItems = questionItem + String.raw`(?:(?:, (?:and|or) |, | (?:and|or) )${questionItem})*`;
const questionPronoun = String.raw`(?:it|they)`;
const questionStateSubjects = String.raw`(?:${questionItems}|${questionPronoun})`;
const questionItemEnd = String.raw`(?=$|\?|\s)`;
const namedQuestionSubject = String.raw`(?:${questionItems}|(?:the )?${reviewRole})`;
const questionPredicateWithItem = String.raw`(?:not +)?(?!not\b)[a-z0-9][^!?;(),]*? +${questionItems}${questionItemEnd}`;
const invertedQuestion = String.raw`(?:(?:when|why|how|where) )?${questionVerb}` +
  String.raw`(?:${namedQuestionSubject} +\S|${questionActor} +${questionPredicateWithItem})`;
const ellipticalItemQuestion = String.raw`(?:what|how) about ${questionItems}${questionItemEnd}`;
const subjectItemQuestion = String.raw`(?:who|what) ${questionPredicateWithItem}`;
const verificationRequestPrefix = String.raw`${questionVerb}${questionActor} +` +
  String.raw`(?:(?:please|independently) +)*(?:(?:${verificationActionVerb}|sure|certain) +(?:${verificationComplement})?|` +
  String.raw`(?:know|tell) +${verificationComplement})`;
const verificationRequest = new RegExp("^" + verificationRequestPrefix, "i");
const questionModifiers = String.raw`(?:(?:actually|all|already|been|both|currently|even|ever|never|not|now|really|still|yet) +)*`;
const questionTimeSuffix = String.raw`(?: +(?:already|(?:right )?now|still|yet|(?:on )?that (?:same )?day|on the same day))?`;
const questionDateSuffix = /(?:^| +)(?:on|as +of) +(\d{4}-\d{2}-\d{2})$/i;
const questionEnd = String.raw`(?=$|\?)`;
const questionConjunction = String.raw`(?:,\s*| +)(?:and|or) +`;
const currentStatusNames = String.raw`(?:open|closed|draft)`;
const completedStatusNames = String.raw`(?:merged|delivered)`;
const statusNames = String.raw`(?:${currentStatusNames}|${completedStatusNames})`;
const completionActions = String.raw`(?:merg(?:e|ed)|deliver(?:ed)?)`;
const perfectQuestionAuxiliary = String.raw`(?:has|have|had)`;
const questionStateVerb = String.raw`(?:is|are|was|were|be|stays?|remains?)`;
const completedPassiveTail = String.raw` +${questionModifiers}(?=${completedStatusNames}\b)`;
const perfectStateComplement = String.raw`(?:got(?:ten)?${completedPassiveTail}|` +
  String.raw`remained +${questionModifiers}(?=${currentStatusNames}\b))?`;
const modalPerfectTail = String.raw`${questionModifiers}have +${questionModifiers}`;
const modalStateTail = String.raw`(?:${modalPerfectTail}${perfectStateComplement}|${questionModifiers}be +` +
  String.raw`${questionModifiers}(?=${currentStatusNames}\b))`;
const questionStateLead = String.raw`${questionModifiers}(?:(?:${questionStateVerb}${questionNegation} +${questionModifiers})|` +
  String.raw`${perfectQuestionAuxiliary}${questionNegation} +${questionModifiers}${perfectStateComplement}|` +
  String.raw`got${completedPassiveTail}|did${questionNegation} +${questionModifiers}get${completedPassiveTail}|` +
  String.raw`${possiblePastQuestionVerb}${modalStateTail})?`;
const possibleStatus = String.raw`${questionStateLead}${statusNames}${questionTimeSuffix}`;
const statusQuestionPredicate = String.raw`(?<states>[^?]+)${questionEnd}`;
const addressedStatusQuestion = new RegExp(String.raw`^(?<items>${questionStateSubjects}) +${statusQuestionPredicate}`, "i");
const invertedStatusQuestion = new RegExp(String.raw`^(?<auxiliary>${factualQuestionAuxiliary}${questionNegation}) +` +
  String.raw`(?<items>${questionStateSubjects}) +${statusQuestionPredicate}`, "i");
const modalStatusQuestion = new RegExp(String.raw`^${possiblePastQuestionVerb}(?<items>${questionStateSubjects}) +` +
  String.raw`(?=${modalStateTail})${statusQuestionPredicate}`, "i");
const questionCompletionLead = String.raw`${questionModifiers}(?:(?:${perfectQuestionAuxiliary}${questionNegation} +${questionModifiers})|` +
  String.raw`${possiblePastQuestionVerb}${modalPerfectTail})?`;
const possibleCompletion = String.raw`${questionCompletionLead}${completionActions}`;
const questionChoiceSeparator = new RegExp(reportLiteral + String.raw`|(?<boundary>${questionConjunction}|,\s*)`, "gi");
const questionActionOpening = String.raw`(?:${questionActor} +)?(?!${questionItems})` +
  String.raw`(?:${possibleCompletion}\b|[a-z][^!?;(),]*? +${questionItems})`;
const completionQuestionAlternatives = new RegExp(reportLiteral +
  String.raw`|(?<boundary>${questionConjunction}|,\s*(?=${questionActionOpening}))`, "gi");
const directCompletionQuestion = new RegExp(String.raw`^(?:${factualQuestionVerb}${questionActor} +|` +
  String.raw`${possiblePastQuestionVerb}${questionActor} +(?=${modalPerfectTail}))`, "i");
const questionActorOpening = new RegExp(String.raw`^${questionActor} +`, "i");
const questionActionWithItems = new RegExp(String.raw`^(?<action>[a-z][^!?;()]*?) +` +
  String.raw`(?<items>${questionItems})${questionTimeSuffix}$`, "i");
const questionItemsOnly = new RegExp(String.raw`^(?<items>${questionItems})$`, "i");
const statusQuestionChoice = new RegExp(String.raw`^${questionStateLead}(?<predicate>${statusNames})${questionTimeSuffix}$`, "i");
const completionQuestionChoice = new RegExp(String.raw`^${questionCompletionLead}(?<predicate>${completionActions})$`, "i");
const referentialStatusQuestion = String.raw`(?:${questionVerb}|${verificationRequestPrefix})${questionPronoun} +${possibleStatus}\b`;
const confirmationTag = String.raw`(?<tagAuxiliary>${factualQuestionAuxiliary}${questionNegation}) +` +
  String.raw`(?<pronoun>${questionPronoun})(?: +(?:not|true|\.\.\.))?` +
  String.raw`(?=$|\?|,\s| (?:and|or) )`;
const bareConfirmationTag = new RegExp("^" + confirmationTag, "i");
const reportQuestion = String.raw`(?:${invertedQuestion}|${referentialStatusQuestion}|${confirmationTag}|` +
  String.raw`${invertedVerificationQuestion}(?=$|\?)|` +
  String.raw`${ellipticalItemQuestion}|${subjectItemQuestion})`;
const reportQuestionAlternatives = new RegExp(reportLiteral +
  String.raw`|(?<boundary>${questionConjunction}(?=${reportQuestion}))`, "gi");
const addressedQuestionOpening = String.raw`(?:${questionStateSubjects} +${possibleStatus}\b|` +
  String.raw`${questionActor} +${possibleCompletion}\b)`;
const addressedQuestionAlternatives = new RegExp(reportLiteral +
  String.raw`|(?<boundary>${questionConjunction}(?=${addressedQuestionOpening}))`, "gi");
const reportQuestionOpening = new RegExp("^" + reportQuestion, "i");
const sentenceQuestionJoin = String.raw`(?:,\s*(?:(?:and|but) )?|\s+(?:and|but) )`;
const reportQuestionJoin = new RegExp(reportLiteral +
  String.raw`|(?<boundary>${contrastiveQuestionJoin}(?=${declarativeVerificationQuestion}(?=$|\?))|` +
  String.raw`${sentenceQuestionJoin}(?=${reportQuestion}))`, "gi");
const passiveCompletionVerb = String.raw`(?:(?:(?:was|were) )?(?:(?:only|just) )?(?:merged|delivered)|(?:${deniedCompletion})` +
  String.raw`(?:merged|delivered)|${openPredicate})\b`;
const activeCompletionVerb = String.raw`(?:(?:the )?(?:owner|orchestrator) (?:then (?=merged ))?)?(?:merged|delivered)`;
const completionAssertion = String.raw`(?:${correctionPrefix})?${completionSubjectList} ${passiveCompletionVerb}|` +
  String.raw`${activeCompletionVerb} ${completionSubject}`;
const completionSubjectPosition = new RegExp(String.raw`^(?:${correctionPrefix})?(?:` +
  String.raw`(?:${activeCompletionVerb}|(?:the )?(?:owner|orchestrator) (?:did not|never) (?:merge|deliver)) ` +
  String.raw`(?<active>${completionSubjectList})|` +
  String.raw`(?<passive>${completionSubjectList})(?=$| ${passiveCompletionVerb}))`, "i");
const nextCompletion = new RegExp(reportLiteral + String.raw`|(?<boundary>,\s*(?:and\s+)?|\s+and\s+)(?=` + completionAssertion + ")", "gi");
const completedReportOpening = new RegExp(completedCheckOpening + "(?=" + completionAssertion + ")", "i");
const correctionOpening = new RegExp("^" + correctionPrefix, "i");
const followsPreviousClaim = new RegExp(String.raw`^(?:Update:\s*|${correctionPrefix}|(?:it|this|that|the merge|the delivery)\b)`, "i");
const namedFollowUp = new RegExp(String.raw`^(?:Update:\s*|${correctionPrefix})?the (merge|delivery)\b`, "i");
const stateNumber = String.raw`#[1-9]\d*\b(?:${assertionLink})?`;
const stateItem = String.raw`(?:draft +)?(?:(?:PR|pull request|issue) +)?${stateNumber}`;
const draftStateSubject = String.raw`draft (?:PR|pull request) #([1-9]\d*)\b(?:${assertionLink})?`;
const draftState = new RegExp("^" + draftStateSubject, "i");
const stateSubjectList = stateItem + String.raw`(?:(?:, and |, | and )` + stateItem + String.raw`)*`;
const stateSubjectsOnly = new RegExp("^" + stateSubjectList + "$", "i");
const statePredicateValue = String.raw`(?:(?:has been|have been|had been|is|are|was|were|stays?|remains?) )?` +
  sharedSubjects + String.raw`(?:(?:now|already|currently|still) )?(open|closed|merged|draft)\b`;
const statePredicate = "(" + stateSubjectList + ") " + statePredicateValue;
const namedStateOrCompletion = String.raw`(?:${statePredicateValue}|${passiveCompletionVerb})`;
const namedConditionalPhrase = String.raw`${namedStateOrCompletion} ${linkCondition}`;
const namedRehearsalPhrase = String.raw`(?:(?:${namedStateOrCompletion}|(?:was|were) opened) (?:(?:only|just) )?` +
  String.raw`(?:in|for|during) ${rehearsalDescription}|${nominalRehearsal})`;
const namedQualificationPhrase = String.raw`(?:${unverifiedPredicate}\b|${namedConditionalPhrase}|${namedRehearsalPhrase})`;
const namedQualificationPredicate = new RegExp("^" + namedQualificationPhrase, "i");
const namedNoteSubject = String.raw`${linkItemQuantity}${addressedReportItem}(?:${linkListSeparator}${addressedReportItem})*`;
const confirmedVerificationPhrase = String.raw`(?:has|have|had) been (?:independently )?(?:checked|verified|confirmed|validated)\b`;
const namedNoteClause = String.raw`${namedNoteSubject} (?:${namedQualificationPhrase}|${confirmedVerificationPhrase})`;
const rehearsalTool = String.raw`(?:(?:the|an?) )?(?:(?:${verificationTopic}|test|audit|fixture|browser) )+` +
  String.raw`(?:script|test|check|probe|process|run|procedure|tool|helper)`;
const rehearsalActivity = String.raw`(?:${rehearsalTool} (?:ran|(?:was|were) (?:run|executed|performed)|took place)|` +
  String.raw`${questionActor} (?:ran|executed|performed) ${rehearsalTool}) ` +
  String.raw`(?:(?:only|just) )?(?:in|for|during) ${rehearsalDescription}`;
const independentRehearsal = new RegExp("^" + rehearsalActivity, "i");
const noteContrast = String.raw`(?:but|while|yet|whereas|although|(?:even )?though)`;
const noteConnector = String.raw`(?:,?\s+${noteContrast}\s+|(?<listJoin>,?\s+and\s+|,\s*)|[\u2013\u2014]\s*| - |(?<colon>:\s*))`;
const activeNoteVerification = new RegExp(
  String.raw`^(?<pending>${activeUnverifiedPredicate}) (?<items>${addressedReportItems})${verificationRecency}\.?$`, "i");
const qualificationNoteBoundary = new RegExp(reportLiteral + String.raw`|(?<boundary>[.!?;](?=\s|$)|` +
  String.raw`${noteConnector}(?=(?<named>${namedNoteClause})|(?<referential>${referentialQualification})|(?<activity>${rehearsalActivity})|` +
  String.raw`(?<verification>${rawReportVerification}|${activeUnverifiedPredicate} ${addressedReportItems})|` +
  String.raw`${evidenceLinkList}(?=$|[.,!?;](?=\s|$))|(?<citationWithContext>${evidenceLinkList})))`, "gi");
const noteLeadingConnector = new RegExp(String.raw`^(?:and|${noteContrast})\s+`, "i");
const statePredicateAtStart = new RegExp("^" + statePredicate, "i");
const stateAssertion = statePredicate + String.raw`(?!\s+(?:if|when|later)\b)`;
const statedState = new RegExp("^" + stateAssertion, "i");
const completedStateOpening = new RegExp(completedCheckOpening + "(?=" + stateAssertion +
  String.raw`|${draftStateSubject}[.!?;]?$)`, "i");
const stateClaimAtStart = new RegExp("^" + stateItem, "i");
const stateQuestion = String.raw`(?:${questionVerb}${stateItem}|${reportQuestion})(?=[^?]*\?$)`;
const terminalVerificationQuestion = String.raw`${declarativeVerificationQuestion}(?=\?)`;
const stateQuestionAtStart = new RegExp(String.raw`^(?:${stateQuestion}|${terminalVerificationQuestion})`, "i");
const stateSentenceBoundary = new RegExp(parenthetical + String.raw`|(?<boundary>[.!?;]) +`, "g");
const nextStateClaim = new RegExp(parenthetical +
  String.raw`|(?<boundary>${contrastiveQuestionJoin}(?=${terminalVerificationQuestion})|` +
  String.raw`(?:,\s*(?:(?:and|but)\s+)?|\s+(?:and|but)\s+)(?=${stateQuestion}|${stateItem}))`, "gi");
const stateTiming = String.raw`(?:after|before)\b`;
const statePrerequisite = new RegExp(String.raw`\b(?:${stateTiming}|${conditionalWords}\b)`, "i");
const linkTimingAtStart = new RegExp("^" + stateTiming, "i");
const localStateQualifier = String.raw`\b(?:locally|(?:in|for|during) (?:an? |the )?local (?:run|test|check))\b`;
const localStateAtStart = new RegExp("^" + localStateQualifier, "i");
const completedLinkTiming = new RegExp("^after " + completedChecks, "i");
const continuedLinkChecks = new RegExp(String.raw`^,\s*(?:(?:and|or|but) )?${checkSubject}\b`, "i");
const checkNotesReference = /^(?:is|are|was|were) (?:listed|recorded|documented|described) in (?:the )?notes?\b/i;
const pendingReview = String.raw`(?:(?:(?:the )?${reviewRole} (?:still )?|still )(?:(?:has|have) (?:yet )?to|needs? to|must) ` +
  String.raw`(?:still )?(?:sign off|approve|confirm|review|verify|validate)|${verifyingRole}sign[- ]off (?:is )?(?:still )?(?:pending|required|outstanding))\b`;
const linkClauseSeparator = new RegExp(annotationSeparator);
const stateLinkQualifier = linkQualifier(String.raw`(?:${linkCondition}|${localStateQualifier}|${statePrerequisite.source}|${pendingReview})`, true);
const completedStateTiming = new RegExp(String.raw`(\b(?:open|closed|merged|draft)|${stateNumber}) after ` + completedChecks +
  String.raw`(?=[.!?;]?$)`, "i");
const nonForgeState = new RegExp(nonFactualQualifier.source + "|" + localStateQualifier, "i");
const sharedQualifier = new RegExp(String.raw`\b(?:both|all)(?:(?: (?:only|just))? (?:` + conditionalWords +
  String.raw`|in|for|during)| (?:are |were )?` +
  uncertainty + String.raw`)\b`, "i");

function splitAssertions(text: string, separator: RegExp, keepBoundary = false) {
  const parts: { text: string; precedingBoundary: string }[] = [];
  let start = 0;
  let precedingBoundary = "";
  for (const token of text.matchAll(separator)) {
    const boundary = token.groups?.boundary;
    if (!boundary) continue;
    parts.push({ text: text.slice(start, token.index + (keepBoundary ? boundary.length : 0)), precedingBoundary });
    start = token.index + token[0].length;
    precedingBoundary = boundary;
  }
  parts.push({ text: text.slice(start), precedingBoundary });
  return parts;
}

function conjoinedClauses(sentence: string, separator: RegExp, subjectsOnly: RegExp,
    subjectText = (part: string) => plain(part, Infinity)) {
  const clauses: ReturnType<typeof splitAssertions> = [];
  for (const fragment of splitAssertions(sentence, separator)) {
    const previous = clauses.at(-1);
    if (previous !== undefined && subjectsOnly.test(subjectText(previous.text))) {
      previous.text += " and " + fragment.text;
    } else clauses.push(fragment);
  }
  return clauses;
}

function hasPendingStatePrerequisite(clause: string) {
  return statePrerequisite.test(clause.replace(completedStateTiming, "$1")) || uncertaintyQualifier.test(clause);
}

function prerequisiteBelongsToLastState(clause: string, precedingBoundary: string) {
  const state = statePredicateAtStart.exec(clause) ?? draftState.exec(clause);
  if (!state) return false;
  if (precedingBoundary.startsWith(",")) return true;
  const subjects = assertionTargets(state[0]);
  const named = assertionTargets(clause.slice(state[0].length));
  return named.length > 0 && named.every(({ number, kind }) => includesTarget(subjects, number, kind));
}

function addressedVerificationTails(text: string, project: (tail: string) => string) {
  const parts = splitAssertions(text, reportVerificationJoin);
  const firstRelated = parts.findIndex(({ text }, index) => index > 0 &&
    (reportVerificationOpening.test(text) || reportNote.test(text)));
  if (firstRelated < 0) return;
  const rawPart = (part: typeof parts[number]) => part.precedingBoundary + part.text;
  const ordinary = parts.slice(0, firstRelated).map(rawPart);
  const uncertain: AssertionTarget[] = [];
  let resolved = false;
  for (const part of parts.slice(firstRelated)) {
    const clause = project(part.text);
    if (reportNote.test(clause)) continue;
    const verification = addressedReportVerification.exec(clause)?.groups;
    if (!verification) {
      if (!reportRemainderBoundary.test(part.precedingBoundary)) return;
      ordinary.push(rawPart(part));
      continue;
    }
    const targets = assertionTargets(verification.items);
    if (!targets.length && !verification.items.toLowerCase().includes(foreignForgeItem.toLowerCase())) continue;
    resolved = true;
    if (verification.pending) uncertain.push(...targets);
  }
  if (resolved) return { text: ordinary.join(""), uncertain };
}

function stateClauses(sentence: string, statementUncertainty: AssertionTarget[]) {
  // State projection has already distinguished local references from foreign item links.
  const verification = addressedVerificationTails(sentence, (tail) => tail.replace(new RegExp(assertionLink, "g"), ""));
  const pendingTargets = verification?.uncertain ?? [];
  sentence = (verification?.text ?? sentence).replace(completedStateOpening, "");
  const parts = conjoinedClauses(sentence, nextStateClaim, stateSubjectsOnly);
  const clauses = parts.map(({ text }) => scopeUncertaintyNotes(text));
  const first = clauses[0].text;
  const last = clauses.at(-1)!.text;
  if (!stateClaimAtStart.test(first) && (hasPendingStatePrerequisite(first) || nonForgeState.test(first))) return [];
  if (sentence.endsWith("?") && !stateQuestionAtStart.test(last)) return [];
  if (clauses.length > 1) {
    const { precedingBoundary } = parts.at(-1)!;
    if (sharedQualifier.test(last)) return [];
    if (/\band\b/i.test(precedingBoundary) && hasPendingStatePrerequisite(last) &&
      !prerequisiteBelongsToLastState(last, precedingBoundary)) return [];
  }
  return clauses.filter(({ text }) => !text.endsWith("?") && !hasPendingStatePrerequisite(text) && !nonForgeState.test(text))
    .map((clause) => ({ ...clause, uncertain: [...clause.uncertain, ...pendingTargets, ...statementUncertainty] }));
}

type AssertionLink = { label: string; href: string; subject?: AssertionTarget; uncertain?: AssertionTarget };
type AssertionLinks = ReadonlyMap<string, AssertionLink>;
type LinkQualifier = { suffix: RegExp; boundary: RegExp; distinguishCompletedChecks: boolean };

function linkQualifier(suffix: string, distinguishCompletedChecks = false): LinkQualifier {
  return {
    suffix: new RegExp("^" + suffix, "i"), distinguishCompletedChecks,
    boundary: new RegExp(annotationSeparator + String.raw`|(?<direct> +)(?=${suffix})|^`, "gi"),
  };
}
const pullSubjectLabel = new RegExp("^" + completionIdentifier + "$", "i");

function tokenizeAssertions(markdown: string, repository: string, qualifier = completionLinkQualifier) {
  const links = new Map<string, AssertionLink>();
  const text = replaceMarkdownLinks(markdown, (label, href) => {
    const reference = referenceAt(repository, href);
    const scope = reference && linkLabelScope(label, { kind: reference.kind, number: String(reference.number) }, qualifier);
    const kind = pullSubjectLabel.test(label) || pullRequestNumber(URL.parse(href)) ? "p" : "l";
    const token = `\uE000${kind}${scope?.uncertain ? "u" : ""}${links.size}\uE001`;
    links.set(token, { label, href, ...scope });
    return token;
  }, (outside) => outside.replace(/[\uE000\uE001]/g, "\uFFFD"));
  return { text: text.replace(codeSpan, "[code]").replace(quotedNote, "[quote]").replace(emphasizedLink, "$2"), links };
}

function* assertionLinksIn(text: string, links: AssertionLinks) {
  for (const match of text.matchAll(new RegExp(assertionLink, "g"))) {
    const link = links.get(match[0]);
    if (link) yield { ...link, index: match.index };
  }
}

function renderAssertionLinks(text: string, links: AssertionLinks, render: (label: string, href: string, token: string) => string) {
  return text.replace(new RegExp(assertionLink, "g"), (token) => {
    const link = links.get(token);
    return link ? render(link.label, link.href, token) : token;
  });
}

function completionSubjects(markdown: string) {
  const subject = completionSubjectPosition.exec(plain(markdown, Infinity).replace(completedReportOpening, ""))?.groups;
  return withoutNotes(subject?.active ?? subject?.passive ?? "");
}

function linkedUncertainty(subjects: string, links: AssertionLinks) {
  return [...assertionLinksIn(subjects, links)].flatMap(({ uncertain }) => uncertain ? [uncertain] : []);
}

function completionText(markdown: string, links: AssertionLinks) {
  let validatedSubjects: Set<string> | undefined;
  return plain(renderAssertionLinks(markdown, links, (label, href, token) => {
    const number = pullRequestNumber(URL.parse(href));
    if (!number) return label;
    if (!/#\d+/.test(label)) return "PR #" + number;
    if (pullSubjectLabel.test(label)) return label;
    if (links.get(token)?.subject?.kind !== "pull-request") return label;
    // Descriptions of the named subject are display text. A linked note elsewhere is still prose.
    validatedSubjects ??= new Set([...completionSubjects(markdown).matchAll(new RegExp(linkedPullSubject, "g"))]
      .map(([subject]) => subject));
    return validatedSubjects.has(token) ? "PR #" + number : label;
  }), Infinity);
}

function assertionReference(repository: string | undefined, href: string) {
  const reference = referenceAt(repository, href);
  if (reference) return (reference.kind === "issue" ? "issue #" : "PR #") + reference.number;
  const url = URL.parse(href);
  return url?.hostname === "github.com" && /^\/[^/]+\/[^/]+\/(?:pull|issues)\/[1-9]\d*(?:\/|$)/.test(url.pathname)
    ? foreignForgeItem : "[unverified link]";
}

type AssertionTarget = { number: string; kind?: ForgeReference["kind"]; predicate?: string; day?: string };

function assertionTargets(text: string): AssertionTarget[] {
  return [...text.matchAll(new RegExp(itemIdentifier, "gi"))].map(([, prefix, number]) => ({ number,
    ...(prefix ? { kind: /^issue$/i.test(prefix) ? "issue" : "pull-request" } : {}) }));
}

function includesTarget(targets: AssertionTarget[], number: string, kind?: ForgeReference["kind"], predicate?: string, day?: string) {
  return targets.some((target) => target.number === number && (!target.kind || !kind || target.kind === kind) &&
    (!target.predicate || !predicate || target.predicate === predicate) && (target.day === undefined || target.day === day));
}

function withoutNotes(markdown: string) {
  return markdown.replace(noteToken, (token, note) => note ? " " : token);
}

function correctionUncertainty(clause: string, uncertain: AssertionTarget[], inherited: AssertionTarget[] = []) {
  const unbound = uncertaintyQualifier.test(clause);
  const named = unbound ? assertionTargets(withoutNotes(clause)) : [];
  return unbound && !named.length ? undefined : [...inherited, ...uncertain, ...named];
}

type QuestionPredicate = { verb: string; day?: string; both?: boolean };
type QuestionProposition = { items: string; predicates: QuestionPredicate[] };

function datedQuestion(choice: string) {
  const date = questionDateSuffix.exec(choice);
  return date ? { text: choice.slice(0, date.index), day: date[1] } : { text: choice };
}

function sharedQuestionDay(choices: { day?: string }[]) {
  return choices.slice(0, -1).every(({ day }) => day === undefined) ? choices.at(-1)?.day : undefined;
}

function statusPropositions(text: string, pattern: RegExp): QuestionProposition[] | undefined {
  const proposition = pattern.exec(text)?.groups;
  if (!proposition) return;
  const choices = conjoinedClauses(proposition.states, questionChoiceSeparator, questionItemsOnly, (part) => part.trim());
  const options = choices.map(({ text: option }) => {
    const choice = datedQuestion(option.trim());
    const subjects = questionItemsOnly.exec(choice.text)?.groups?.items;
    const alternative = addressedStatusQuestion.exec(choice.text)?.groups;
    const predicate = alternative?.states.trim() ?? choice.text;
    const match = statusQuestionChoice.exec(predicate) ?? (proposition.auxiliary
      ? statusQuestionChoice.exec(`${proposition.auxiliary} ${predicate}`) : null);
    return { day: choice.day, verb: match?.groups?.predicate, both: match !== null && /\bboth\b/i.test(match[0]), items: subjects ?? alternative?.items,
      inheritsPredicate: subjects !== undefined || choice.text === "" };
  });
  // A final date can apply to shared predicates. A new subject or separately dated predicate starts its own scope.
  const sharedDay = options.every(({ items, verb }) => items === undefined && verb !== undefined)
    ? sharedQuestionDay(options) : undefined;
  let items = proposition.items;
  let previousVerb = options.find(({ verb }) => verb !== undefined)?.verb;
  return options.flatMap(({ items: namedItems, verb, day, both, inheritsPredicate }) => {
    items = namedItems ?? items;
    const predicate = inheritsPredicate ? previousVerb : verb;
    previousVerb = predicate;
    return predicate ? [{ items, predicates: [{ verb: predicate, day: day ?? sharedDay, both }] }] : [];
  });
}

function completionPropositions(text: string) {
  const propositions: QuestionProposition[] = [];
  let sharedPredicates: QuestionPredicate[] = [];
  for (const { text: part } of splitAssertions(text, completionQuestionAlternatives)) {
    const question = part.trim().replace(questionActorOpening, "").replace(/\?$/, "").trimEnd();
    const { text: option, day } = datedQuestion(question);
    const onlyItems = questionItemsOnly.exec(option)?.groups;
    const previous = propositions.at(-1);
    if (onlyItems && previous) {
      // An explicit date closes the preceding group even when the next group omits the verb.
      if (previous.predicates.some((predicate) => predicate.day !== undefined)) {
        propositions.push({ items: onlyItems.items, predicates: previous.predicates.map((predicate) => ({ ...predicate, day })) });
      } else {
        previous.items += ` and ${onlyItems.items}`;
        if (day) previous.predicates = previous.predicates.map((predicate) => ({ ...predicate, day }));
      }
      continue;
    }
    const addressed = questionActionWithItems.exec(option)?.groups;
    const verb = completionQuestionChoice.exec(addressed?.action ?? option)?.groups?.predicate;
    if (verb) sharedPredicates.push({ verb, day });
    if (addressed) {
      propositions.push({ items: addressed.items, predicates: sharedPredicates });
      sharedPredicates = [];
    }
  }
  propositions.at(-1)?.predicates.push(...sharedPredicates);
  return propositions.map(({ items, predicates }) => {
    const sharedDay = sharedQuestionDay(predicates);
    return { items, predicates: sharedDay ? predicates.map((predicate) => ({ ...predicate, day: sharedDay })) : predicates };
  });
}

function addressedQuestionPropositions(content: string): QuestionProposition[] {
  return splitAssertions(content, addressedQuestionAlternatives).flatMap(({ text }) =>
    statusPropositions(text, addressedStatusQuestion) ?? completionPropositions(text));
}

function questionedPropositions(question: string): QuestionProposition[] {
  const request = verificationRequest.exec(question);
  if (!request) {
    const status = statusPropositions(question, invertedStatusQuestion) ?? statusPropositions(question, modalStatusQuestion);
    if (status) return status;
    const completion = directCompletionQuestion.exec(question);
    return completion ? completionPropositions(question.slice(completion[0].length)) : [];
  }
  return addressedQuestionPropositions(question.slice(request[0].length));
}

type QuestionClaim = { targets: AssertionTarget[]; predicate?: string; event?: "merged" | "delivered"; hasActor?: boolean };

function completionQuestionClaim(raw: string, repository: string, links: AssertionLinks): QuestionClaim | undefined {
  const completion = completionText(raw, links);
  if (!reportedCompletions.some((pattern) => pattern.test(completion)) && !exactReportCorrection(completion)) return;
  const denial = groupedRetraction.exec(completion);
  const delivery = /^deliver/i.test(denial?.[2] ?? denial?.[3] ?? "") || reportedDeliveries.some((pattern) => pattern.test(completion));
  const event = delivery ? "delivered" : "merged";
  const predicate = reportOpenClaim.test(completion) ? "open" : event;
  const subjects = projectedReportVerification(completionSubjects(raw), repository, links);
  const hasActor = /^(?:the )?(?:owner|orchestrator)\b/i.test(completion.replace(correctionOpening, ""));
  return { targets: assertionTargets(subjects).map((target) => ({ ...target, predicate })), predicate, event, hasActor };
}

function stateQuestionClaim(text: string): QuestionClaim | undefined {
  const asserted = statedState.exec(text);
  if (asserted) {
    const predicate = asserted[2].toLowerCase();
    return { targets: assertionTargets(asserted[1]).map((target) => ({ ...target, predicate })), predicate };
  }
  const draft = draftState.exec(text);
  if (draft) return { targets: [{ number: draft[1], kind: "pull-request", predicate: "draft" }], predicate: "draft" };
}

function questionAntecedents(text: string, repository: string, links: AssertionLinks): (QuestionClaim | undefined)[] {
  const subjectText = (part: string) => completionText(part, links);
  const completions = conjoinedClauses(text, nextCompletion, completionSubjectsOnly, subjectText)
    .map(({ text: part }) => completionQuestionClaim(part, repository, links));
  if (completions.at(-1)) return completions;
  const projected = projectedReportVerification(text, repository, links);
  return stateClauses(projected, []).map((clause) => stateQuestionClaim(clause.text));
}

function pronounTargets(pronoun: string, antecedents: (QuestionClaim | undefined)[],
    { auxiliary, both }: { auxiliary?: string; both?: boolean } = {}) {
  const last = antecedents.at(-1);
  if (!last) return [];
  if (pronoun.toLowerCase() === "it") return last.targets.length === 1 ? last.targets : [];
  if (auxiliary && /^did(?:n['’]t)?$/i.test(auxiliary) && last.hasActor) return last.targets;
  const targets = new Map<string, AssertionTarget>();
  for (const claim of antecedents.toReversed()) {
    if (!claim || (!both && claim.predicate !== last.predicate)) break;
    for (const target of claim.targets) targets.set(`${target.kind ?? ""}:${target.number}`, target);
    if (both && targets.size >= 2) return targets.size === 2 ? [...targets.values()] : [];
  }
  return targets.size > 1 ? [...targets.values()] : [];
}

const questionPronounOnly = new RegExp("^" + questionPronoun + "$", "i");

function questionTargets(propositions: QuestionProposition[], projectItems: (items: string) => string,
    antecedents: (QuestionClaim | undefined)[] = []) {
  // Each alternative qualifies a matching item, predicate and explicit date.
  return propositions.flatMap(({ items, predicates }) => {
    const namedTargets = questionPronounOnly.test(items) ? undefined
      : assertionTargets(projectItems(items));
    return predicates.flatMap(({ verb: choice, day, both }) => {
      const targets = namedTargets ?? pronounTargets(items, antecedents, { both });
      const verb = choice.toLowerCase();
      const predicate = verb === "merge" ? "merged" : verb === "deliver" ? "delivered" : verb;
      return targets.map((target) => ({ ...target, predicate, day }));
    });
  });
}

function resolveClaimQuestions(questions: string[], text: string, repository: string, links: AssertionLinks) {
  const alternatives = questions.flatMap((part) => splitAssertions(part, reportQuestionAlternatives));
  const propositions = alternatives.flatMap((alternative) => questionedPropositions(alternative.text));
  const tags = alternatives.flatMap(({ text: alternative }) => {
    const tag = bareConfirmationTag.exec(alternative)?.groups;
    return tag ? [{ pronoun: tag.pronoun, auxiliary: tag.tagAuxiliary }] : [];
  });
  const antecedents = tags.length || propositions.some(({ items }) => questionPronounOnly.test(items))
    ? questionAntecedents(text, repository, links) : [];
  const projectItems = (items: string) => projectedReportVerification(items, repository, links);
  const uncertain = [...questionTargets(propositions, projectItems, antecedents),
    ...tags.flatMap(({ pronoun, auxiliary }) => pronounTargets(pronoun, antecedents, { auxiliary }))];
  const recognized = tags.length > 0 || propositions.some(({ predicates }) => predicates.length > 0);
  return { recognized, uncertain };
}

function scopeTerminalQuestion(markdown: string, repository: string, links: AssertionLinks) {
  const [{ text }, ...questions] = splitAssertions(markdown, reportQuestionJoin);
  if (!questions.length || reportQuestionOpening.test(completionText(text, links))) return;
  const { uncertain } = resolveClaimQuestions(questions.map((part) => part.text), text, repository, links);
  return { text, uncertain };
}

function citedPullRequest(href: string) {
  const url = URL.parse(href);
  const number = pullRequestNumber(url);
  return url?.protocol === "https:" && number ? { number, href: url.href } : undefined;
}

const citationEventName = String.raw`merge(?:d)?|deliver(?:y|ed)`;
const citationEvidenceName = String.raw`(?:source|evidence|proof)`;
const citationEventLabel = new RegExp(
  String.raw`\b(?:(?<before>${citationEventName})\s+${citationEvidenceName}|${citationEvidenceName}\s+(?:of|for)\s+(?:the\s+)?(?<after>${citationEventName}))\b`, "i");

function citationEvent(label: string) {
  const match = citationEventLabel.exec(label)?.groups;
  const event = match?.before ?? match?.after;
  if (event) return /^merge/i.test(event) ? "merged" : "delivered";
}

function independentQuestionCitation(text: string, preceding: string, repository: string, links: AssertionLinks,
    questions: string[], questioned: AssertionTarget[]) {
  if (!independentEvidence.test(text)) return false;
  const enclosing = questionAntecedents(preceding, repository, links).at(-1);
  if (!enclosing) return false;
  const correctionDay = datedCorrection.exec(completionText(preceding, links))?.[1];
  const questionLinks = new Set(questions.flatMap((question) => [...assertionLinksIn(question, links)])
    .map(({ href }) => citedPullRequest(href)?.href));
  const citations = [...assertionLinksIn(text, links)];
  return citations.length > 0 && citations.every(({ label, href }) => {
    const item = citedPullRequest(href);
    if (!item || /^(?:check|verify|confirmation)\b/i.test(label)) return false;
    const event = citationEvent(label);
    // A dated correction needs a chance to reject a different-event citation as an inapplicable selector.
    if (!correctionDay && event && event !== (enclosing.event ?? enclosing.predicate)) return false;
    const reference = referenceAt(repository, href);
    const questionedLocally = reference && includesTarget(questioned, String(reference.number), reference.kind,
      enclosing.predicate, correctionDay);
    const separatelyLabelled = reference && /\b(?:source|evidence|proof)\b/i.test(label);
    if (questionLinks.has(item.href) && !separatelyLabelled) return false;
    return !questionedLocally && enclosing.targets.some(({ number, kind }) => number === item.number && kind !== "issue");
  });
}

function scopeParentheticalQuestions(markdown: string, repository: string, links: AssertionLinks) {
  let retained = "";
  let cursor = 0;
  const uncertain: AssertionTarget[] = [];
  const text = markdown.replace(noteToken, (token, note: string | undefined, offset: number) => {
    if (!note) return token;
    const description = note.trimStart().slice(1, -1).trim();
    const parts = splitAssertions(description, reportStatementBoundary, true).map(({ text }) => text.trim()).filter(Boolean);
    const questions = parts.filter((text) => text.endsWith("?"));
    if (!questions.length) return token;
    const preceding = retained + markdown.slice(cursor, offset);
    const resolution = resolveClaimQuestions(questions, preceding, repository, links);
    const abbreviated = questions.find((question) => bareConfirmationNote.test(`(${question})`));
    if (!resolution.recognized && !abbreviated) return token;
    uncertain.push(...resolution.uncertain);
    const firstQuestion = parts.findIndex((text) => text.endsWith("?"));
    const ordinary = parts.flatMap((part, index) => {
      if (part.endsWith("?")) return [];
      const clause = part.replace(/[.!;]$/, "").trim();
      if (!clause) return [];
      if (index < firstQuestion || labelledNoteEvidence.test(clause) ||
          independentQuestionCitation(clause, preceding, repository, links, questions, resolution.uncertain)) return [clause];
      // Links in prose following a question describe the question unless declared as evidence.
      return [projectedReportVerification(clause, repository, links)];
    });
    const annotation = abbreviated ?? ordinary.filter(Boolean).join("; ");
    const replacement = annotation ? ` (${annotation})` : "";
    retained = preceding + replacement;
    cursor = offset + token.length;
    return replacement;
  });
  return { text, uncertain };
}

function exactReportCorrection(clause: string) {
  return correctionOpening.test(clause) &&
    [groupedRetraction, retractedMerge].some((pattern) => pattern.exec(clause)?.[0] === clause);
}

function completionBeforeQuestion(markdown: string, repository: string, links: AssertionLinks) {
  const assertion = scopeTerminalQuestion(markdown, repository, links)?.text;
  if (assertion === undefined) return;
  const subjectText = (part: string) => completionText(part, links);
  const last = subjectText(conjoinedClauses(assertion, nextCompletion, completionSubjectsOnly, subjectText).at(-1)!.text);
  return reportedCompletions.some((pattern) => pattern.test(last)) || exactReportCorrection(last) ? assertion : undefined;
}

function noteEvidenceExclusions(note: string, offset: number, excluded: Set<number>, hasSubject: boolean) {
  const opening = note.indexOf("(") + 1;
  const contents = note.slice(opening, -1);
  let start = 0;
  const excludeNonEvidence = (end: number) => {
    const fragment = contents.slice(start, end);
    if ((!hasSubject || start !== 0) && independentEvidence.test(fragment)) return;
    for (const link of fragment.matchAll(new RegExp(assertionLink, "g"))) excluded.add(offset + opening + start + link.index);
  };
  for (const token of contents.matchAll(noteEvidenceBoundary)) {
    if (!token.groups?.boundary) continue;
    excludeNonEvidence(token.index);
    start = token.index + token[0].length;
  }
  excludeNonEvidence(contents.length);
}

function qualificationNoteParts(contents: string, project: (text: string) => string, links?: AssertionLinks) {
  const parts: { text: string; start: number }[] = [];
  let start = 0;
  for (const token of contents.matchAll(qualificationNoteBoundary)) {
    if (!token.groups?.boundary) continue;
    if (token.groups.colon && !token.groups.named && !token.groups.referential && !token.groups.activity &&
        !token.groups.verification) continue;
    const citation = token.groups.citationWithContext;
    if (citation && !labelledNoteEvidence.test(citation) &&
        !(links && [...assertionLinksIn(citation, links)].some(({ label }) => sourceLabel.test(label) || citationEvent(label)))) continue;
    const text = contents.slice(start, token.index);
    if (token.groups.listJoin && token.groups.named) {
      const description = project(text);
      if (noteSubjects.exec(description)?.[0] === description) continue;
    }
    parts.push({ text, start });
    start = token.index + token[0].length;
  }
  parts.push({ text: contents.slice(start), start });
  return parts;
}

function scopeUncertaintyNotes(markdown: string, repository?: string, previous: string[] = [], links?: AssertionLinks) {
  const uncertain = links && qualifiedLink.test(markdown) ? linkedUncertainty(completionSubjects(markdown), links) : [];
  const excludedEvidence = new Set<number>();
  if (!markdown.includes("(")) return { text: markdown, uncertain, excludedEvidence };
  const referenceText = (text: string) => plain(links ? renderAssertionLinks(text, links,
    (_label, href) => assertionReference(repository, href)) : text, Infinity);
  const subjects = assertionTargets(referenceText(withoutNotes(markdown)));
  if (!subjects.length) subjects.push(...previous.map((number) => ({ number, kind: "pull-request" as const })));
  const text = markdown.replace(noteToken, (token, note: string | undefined, offset: number) => {
    if (!note) return token;
    const opening = note.indexOf("(") + 1;
    const contents = note.slice(opening, -1);
    let hasScopedQualifier = false;
    const ordinary = qualificationNoteParts(contents, referenceText, links).flatMap(({ text: part, start }) => {
      const description = referenceText(part).replace(noteLeadingConnector, "");
      const subject = noteSubjects.exec(description);
      const predicate = subject ? description.slice(subject[0].length).trimStart() : "";
      const named = subject && namedQualificationPredicate.test(predicate);
      const generic = !named && standaloneUncertaintyNote.test(description);
      const unrelatedRehearsal = !named && !generic && independentRehearsal.test(description);
      const verification = (activeNoteVerification.exec(description) ?? addressedReportVerification.exec(description))?.groups;
      const items = named ? subject[1] : verification?.items;
      const targets = items ? assertionTargets(items) : [];
      const addressed = verification && (targets.length > 0 || verification.items.includes(foreignForgeItem));
      if ((!named && !generic && !unrelatedRehearsal && !addressed) || (!subjects.length && targets.length)) return [part.trim()];
      hasScopedQualifier = true;
      for (const link of part.matchAll(new RegExp(assertionLink, "g"))) excludedEvidence.add(offset + opening + start + link.index);
      if (named || verification?.pending) {
        uncertain.push(...targets.filter(({ number, kind }) => includesTarget(subjects, number, kind)));
      }
      return generic ? [part.trim()] : [];
    }).filter(Boolean);
    if (hasScopedQualifier) return ordinary.length ? " (" + ordinary.join("; ") + ")" : "";
    const description = referenceText(contents);
    const subject = noteSubjects.exec(description);
    const named = subject?.[1];
    const namedQualifier = subject && rehearsalQualifier.test(description);
    if (!uncertaintyQualifier.test(note) && !namedQualifier) return token;
    noteEvidenceExclusions(note, offset, excludedEvidence, named !== undefined);
    if (!named) return token;
    const targets = assertionTargets(named);
    if (!subjects.length && targets.length) return token;
    uncertain.push(...targets.filter(({ number, kind }) => includesTarget(subjects, number, kind)));
    return "";
  });
  return { text: text.trim(), uncertain, excludedEvidence };
}

function completedChecksInLabel(clause: string) {
  const completed = completedLinkTiming.exec(clause);
  if (!completed) return false;
  const tail = clause.slice(completed[0].length);
  const rest = tail.trimStart();
  const separator = linkClauseSeparator.exec(tail);
  // A comma can continue the checks list, while an explicit reference to notes describes it.
  const continuedChecks = continuedLinkChecks.exec(rest);
  return !rest || /^[.!?]$/.test(rest) || separator !== null && !tail.slice(0, separator.index).trim() &&
    (!continuedChecks || checkNotesReference.test(rest.slice(continuedChecks[0].length).trimStart()));
}

function linkQualifierIsInactive(text: string, qualifier: string, start: number) {
  const prefix = text.slice(0, start);
  if (negatedLinkQualifier.test(prefix) || verificationRequirementAtStart.test(qualifier) && historicalVerificationRequirement.test(prefix)) return true;
  return /^awaiting\b/i.test(qualifier) && pastAwaiting.test(prefix) &&
    completedApproval.test(text.slice(start + qualifier.length));
}

function firstPositiveLinkQualifier(text: string, pattern: RegExp) {
  for (const match of text.matchAll(pattern)) {
    if (!linkQualifierIsInactive(text, match[0], match.index)) return match.index;
  }
}

function linkQualifierOnset(text: string, qualifier: LinkQualifier) {
  const description = text.replace(optionalNotesInstruction, (instruction) => " ".repeat(instruction.length));
  const firstUncertainty = Math.min(firstPositiveLinkQualifier(description, inlineLinkUncertainty) ?? Infinity,
    firstPositiveLinkQualifier(description, linkedRehearsalQualifier) ?? Infinity);
  const inline = Number.isFinite(firstUncertainty) ? firstUncertainty : undefined;
  let localTimingEnds = 0;
  for (const boundary of description.matchAll(qualifier.boundary)) {
    const start = boundary.index + boundary[0].length;
    const tail = description.slice(start);
    const clause = tail.trimStart();
    if (!qualifier.suffix.test(clause) || start < localTimingEnds && linkTimingAtStart.test(clause)) continue;
    if (boundary.groups?.direct && localStateAtStart.test(clause) && negatedLinkQualifier.test(description.slice(0, boundary.index))) {
      const separator = linkClauseSeparator.exec(clause);
      localTimingEnds = separator ? start + separator.index : description.length;
      continue;
    }
    if (!qualifier.distinguishCompletedChecks || !completedChecksInLabel(clause)) {
      const onset = start + tail.length - clause.length;
      return inline === undefined ? onset : Math.min(inline, onset);
    }
  }
  return inline;
}

function linkClauses(text: string) {
  const clauses: string[] = [];
  for (const { text: part, precedingBoundary } of splitAssertions(text, linkSubjectBoundary)) {
    const previous = clauses.at(-1);
    if (previous !== undefined && /^(?:,\s*(?:and\s+)?|\s+and\s+)$/i.test(precedingBoundary) &&
      sharedLinkSubjects.test(withoutNotes(previous).trim()) && linkUncertaintyForItem.exec(part.trimStart())?.index !== 0) {
      clauses[clauses.length - 1] = previous + " and " + part;
    } else clauses.push(part);
  }
  return clauses;
}

function linkClauseScope(text: string, target: AssertionTarget, qualifier: LinkQualifier, hasNamedSubject = false) {
  const description = withoutNotes(text).trim();
  const inline = linkQualifierOnset(description, qualifier);
  const named = noteSubjects.exec(description);
  const predicate = description.slice(named?.[0].length ?? 0).trimStart();
  const predicatePrefix = (named || hasNamedSubject) && linkUncertaintyPredicate.exec(predicate);
  let predicateOnset: number | undefined;
  if (predicatePrefix) {
    const start = description.length - predicate.length + predicatePrefix[0].length;
    const marker = predicatePrefix.groups?.qualifier;
    if (marker && !linkQualifierIsInactive(description, marker, start)) predicateOnset = start;
  }
  const addressed = linkUncertaintyForItem.exec(description);
  const inactive = addressed && linkQualifierIsInactive(description, addressed[0], addressed.index);
  const scoped = addressed && (inactive || addressed.index === 0 || addressed.index === inline ||
    addressed.index === predicateOnset) ? addressed : undefined;
  const end = description.length;
  const onset = Math.min(inline ?? end, predicateOnset ?? end, (!inactive && scoped ? scoped.index : end));
  // References in a prerequisite describe dependencies. An uncertainty phrase may explicitly address another item.
  const competing = assertionTargets(description.slice(0, Math.min(onset, scoped?.index ?? end))).some(({ number, kind }) =>
    number !== target.number || kind !== undefined && kind !== target.kind);
  const addressedLabel = scoped?.index === onset ? scoped.groups?.items ?? scoped.groups?.subjectItems : undefined;
  const addressedItems = addressedLabel ? assertionTargets(addressedLabel) : undefined;
  const qualifies = onset < end && (!addressedItems || includesTarget(addressedItems, target.number, target.kind));
  return { matches: !competing, qualifies, hasAddress: addressedItems !== undefined || Boolean(scoped && inactive) };
}

function qualifyingLinkAnnotation(text: string, target: AssertionTarget, qualifier: LinkQualifier): boolean {
  for (const [, annotation] of text.matchAll(noteToken)) {
    if (!annotation) continue;
    const contents = annotation.trim().slice(1, -1).trim();
    for (const part of linkClauses(contents)) {
      const note = part.trim();
      const named = noteSubjects.exec(note);
      if (named && !includesTarget(assertionTargets(named[1]), target.number, target.kind)) continue;
      const body = named ? note.slice(named[0].length).trimStart() : note;
      const scope = linkClauseScope(body, target, qualifier, named !== null);
      const annotation = `(${withoutNotes(body).trim()})`;
      if (scope.matches && (scope.qualifies ||
        !scope.hasAddress && (uncertaintyQualifier.test(annotation) ||
          firstPositiveLinkQualifier(annotation, linkedRehearsalQualifier) !== undefined) ||
        qualifyingLinkAnnotation(body, target, qualifier))) return true;
    }
  }
  return false;
}

function linkLabelScope(label: string, target: AssertionTarget, qualifier: LinkQualifier) {
  const display = plain(label.replace(codeSpan, "[code]").replace(quotedNote, "[quote]"), Infinity);
  const [principal, ...later] = linkClauses(display);
  const primary = linkClauseScope(principal, target, qualifier);
  if (!primary.matches) return;
  const uncertain = primary.qualifies || qualifyingLinkAnnotation(principal, target, qualifier) ||
    later.some((text) => {
      const scope = linkClauseScope(text, target, qualifier);
      return scope.matches && (scope.qualifies || qualifyingLinkAnnotation(text, target, qualifier));
    });
  return { subject: target, ...(uncertain ? { uncertain: target } : {}) };
}

function projectedReportVerification(markdown: string, repository: string, links: AssertionLinks) {
  return plain(renderAssertionLinks(markdown, links, (_label, href) => assertionReference(repository, href)), Infinity);
}

function independentCheckSuffix(suffix: string, links: AssertionLinks) {
  if (!suffix || suffix === ".") return true;
  if (reportCheckContinuation.test(suffix)) return true;
  const evidence = suffix.replace(/^,\s*/, "").replace(/^\((.*)\)$/, "$1");
  return independentEvidence.test(evidence) && (sourceLabel.test(evidence) ||
    [...assertionLinksIn(evidence, links)].some(({ label }) => sourceLabel.test(label)));
}

function reportStatementUncertainty(statement: string, repository: string, links: AssertionLinks): AssertionTarget[] {
  const clauses = splitAssertions(statement, reportVerificationJoin);
  return clauses.flatMap(({ text }, index) => {
    const clause = plain(text, Infinity);
    const requested = outstandingConfirmation.exec(clause);
    if (requested) {
      const antecedents = index > 0 ? questionAntecedents(clauses[index - 1].text, repository, links) : [];
      const projectItems = (items: string) => projectedReportVerification(items, repository, links);
      return questionTargets(addressedQuestionPropositions(clause.slice(requested[0].length)), projectItems, antecedents);
    }
    const verification = reportPendingCheck.exec(clause);
    if (!verification?.groups || !independentCheckSuffix(clause.slice(verification[0].length).trim(), links)) return [];
    return assertionTargets(projectedReportVerification(verification.groups.items, repository, links));
  });
}

function scopeReportVerification(markdown: string, repository: string, links: AssertionLinks): { text: string; uncertain: AssertionTarget[] } {
  const original = { text: markdown, uncertain: [] };
  const verification = addressedVerificationTails(markdown, (tail) => projectedReportVerification(tail, repository, links));
  if (!verification) return original;
  const claim = completionText(verification.text, links);
  const completeDelivery = reportedCompletions.some((pattern) => pattern.exec(claim)?.[0] === claim);
  return completeDelivery || exactReportCorrection(claim) ? verification : original;
}

type PullCompletion = { number: string; event: string; source?: string; sequence: number };
type PullCorrection = PullCompletion & { correctedDay?: string; uncertainty: AssertionTarget[] };

function recordedPullRequests(markdown: string, repository?: string, reportDay?: string): { claims: PullCompletion[]; retractions: PullCorrection[] } {
  if (repository) {
    const { text: assertions, links } = tokenizeAssertions(markdown, repository);
    // Keep the original links with each assertion. Only clause boundaries outside
    // links, quotes and parentheses can start a different assertion.
    let correctionContext: AssertionTarget[] | undefined;
    let canAttachSource = false;
    const clauses: { raw: string; inheritedUncertainty: AssertionTarget[]; statementUncertainty: AssertionTarget[] }[] = [];
    const addClause = (raw: string, statementUncertainty: AssertionTarget[], boundary?: string) => {
      const verification = boundary === "?" ? { text: raw, uncertain: [] } : scopeReportVerification(raw, repository, links);
      const { text, uncertain } = scopeUncertaintyNotes(verification.text, repository, [], links);
      const clause = completionText(text, links);
      const source = links.get(raw.trim());
      if (boundary === "?") {
        const assertion = completionBeforeQuestion(raw, repository, links);
        if (assertion !== undefined) clauses.push({ raw: assertion, inheritedUncertainty: [], statementUncertainty });
        canAttachSource = false;
      } else if (canAttachSource && source && /^(?:source|evidence)$/i.test(source.label) && /^https:\/\//i.test(source.href)) {
        clauses[clauses.length - 1].raw += " (" + raw.trim() + ")";
      } else {
        const inherited = correctionContext && standaloneOpen.test(clause) ? correctionContext : undefined;
        clauses.push({ raw: inherited ? "Correction: " + verification.text.trimStart() : verification.text,
          inheritedUncertainty: [...(inherited ?? []), ...verification.uncertain], statementUncertainty });
        // A standalone evidence link after a verification clause belongs to that clause.
        canAttachSource = verification.text === raw;
      }
      if (boundary !== ";" || (!correctionContext && !correctionOpening.test(clause))) {
        correctionContext = undefined;
        return;
      }
      correctionContext = correctionUncertainty(clause, [...uncertain, ...verification.uncertain], correctionContext);
    };
    const statements = splitAssertions(assertions, reportStatementBoundary);
    for (const [statementIndex, { text: original }] of statements.entries()) {
      // Keep check metadata separate from the ordinary clause and evidence parsing.
      const finalBoundary = statements[statementIndex + 1]?.precedingBoundary;
      const { text: statement, uncertain: nestedUncertainty } = scopeParentheticalQuestions(original, repository, links);
      const question = finalBoundary === "?" ? scopeTerminalQuestion(statement, repository, links) : undefined;
      const affirmative = finalBoundary === "?" ? question?.text : statement;
      const uncertainty = affirmative === undefined ? [] :
        [...nestedUncertainty, ...(question?.uncertain ?? []), ...reportStatementUncertainty(affirmative, repository, links)];
      let start = 0;
      const punctuation = [...statement.matchAll(reportPunctuation)];
      for (const [index, match] of punctuation.entries()) {
        const { boundary: ordinary, contrast, verification, ordinaryAnd } = match.groups!;
        const boundary = ordinary ?? contrast ?? ordinaryAnd;
        if (!boundary) continue;
        const preceding = statement.slice(start, match.index);
        if (verification) {
          // Keep the boundary when none of the joined checks can be resolved as a forge target.
          const candidate = statement.slice(start, match.index + boundary.length + verification.length);
          if (scopeReportVerification(candidate, repository, links).text !== candidate) continue;
        } else if (ordinaryAnd) {
          // Plain prose may follow scoped checks, but a possible shared qualifier must stay with the assertion.
          if (scopeReportVerification(preceding, repository, links).text === preceding) continue;
          const next = punctuation.slice(index + 1).find(({ groups }) => groups?.boundary || groups?.contrast);
          const following = statement.slice(match.index + boundary.length, next?.index);
          if (reportFollowUpQualifier.test(completionText(following, links))) continue;
        }
        addClause(preceding, uncertainty, boundary);
        start = match.index + boundary.length;
      }
      addClause(statement.slice(start), uncertainty, finalBoundary);
    }

    const events = new Map<string, PullCompletion>();
    const retractions: PullCorrection[] = [];
    let previous: string[] = [];
    let previousEvent: string | undefined;
    const completions = clauses.flatMap(({ raw, inheritedUncertainty, statementUncertainty }) => {
      const clause = completionText(scopeUncertaintyNotes(raw, repository, [], links).text, links);
      if (conditionalOpening.test(clause) || uncertaintyOpening.test(clause)) return [];
      if (/^(?:after|before)\b/i.test(clause) && !completedReportOpening.test(clause)) return [];
      if (sharedQualifier.test(clause) && (nonFactualQualifier.test(clause) || conditionalClaim.test(clause))) return [];
      const parts = conjoinedClauses(raw, nextCompletion, completionSubjectsOnly, (part) => completionText(part, links));
      let continuation: AssertionTarget[] | undefined;
      return parts.map(({ text: rawPart }, index) => {
        const verification = parts.length > 1 ? scopeReportVerification(rawPart, repository, links) : { text: rawPart, uncertain: [] };
        const part = verification.text;
        const inherited = [...(index === 0 ? inheritedUncertainty : []), ...verification.uncertain];
        const current = scopeUncertaintyNotes(part, repository, [], links);
        const currentClause = completionText(current.text, links);
        if (correctionOpening.test(currentClause)) {
          continuation = correctionUncertainty(currentClause, current.uncertain, inherited);
          return { part, inheritedUncertainty: inherited, statementUncertainty };
        }
        if (continuation && standaloneOpen.test(currentClause)) {
          const inherited = continuation;
          continuation = correctionUncertainty(currentClause, current.uncertain, inherited);
          return { part: "Correction: " + part, inheritedUncertainty: inherited, statementUncertainty };
        }
        return { part, inheritedUncertainty: inherited, statementUncertainty };
      });
    });
    for (const [sequence, { part, inheritedUncertainty, statementUncertainty }] of completions.entries()) {
      const scoped = scopeUncertaintyNotes(part, repository, previous, links);
      const uncertain = [...scoped.uncertain, ...inheritedUncertainty, ...statementUncertainty];
      const clause = completionText(scoped.text, links);
      const evidence = (number: string, targets: string[], establishingContext = false, selectorEvent?: string) =>
        pullEvidence(part, links, repository, number, targets, establishingContext, scoped.excludedEvidence, selectorEvent);
      const activeMerge = reportedMergeList.exec(clause);
      // Only a separate, temporal verification can leave the preceding merge unconditional.
      const verification = activeMerge && independentVerification.exec(clause.slice(activeMerge[0].length))?.groups;
      const object = verification?.object ?? "";
      const separateVerification = !otherVerificationClause.test(object) || verificationObjectList.test(object);
      const qualifiedClaim = activeMerge && verification && separateVerification &&
        !conditionalClaim.test(object) && !conditionalClaim.test(verification.timing) ? activeMerge[0] : clause;
      if (conditionalClaim.test(qualifiedClaim)) continue;
      const references = [...clause.matchAll(/#(\d+)/g)].map((match) => match[1]);
      const mergeList = activeMerge?.[1] ?? reportedPassiveMergeList.exec(clause)?.[1];
      const deliveryList = reportedDeliveryList.exec(clause)?.[1] ?? reportedPassiveDeliveryList.exec(clause)?.[1];
      const list = mergeList ?? deliveryList;
      const denial = groupedRetraction.exec(clause);
      if (denial && completionTiming.test(clause)) continue;
      const retraction = denial ?? retractedMerge.exec(clause);
      if (retraction || unconfirmedMerge.test(list ? clause.replace(list, "") : clause)) {
        if (uncertaintyQualifier.test(clause)) continue;
        const open = reportOpenClaim.exec(clause);
        if (open && rehearsalQualifier.test(clause.slice(open[0].length).split(/\b(?:because|since)\b/i, 1)[0])) continue;
        const followUp = followsPreviousClaim.test(clause);
        if (!retraction && !followUp && !stillOpen.test(clause)) continue;
        const named = namedFollowUp.exec(clause)?.[1]?.toLowerCase();
        let event = "merged";
        if (denial) event = /^deliver/i.test(denial[2] ?? denial[3] ?? "") ? "delivered" : "merged";
        else if (!retraction && !stillOpen.test(clause)) {
          if (named === "delivery") event = "delivered";
          else if (!named && followUp) event = previousEvent ?? event;
        }
        const subjects = denial ? denial[1] ?? denial[4] : retraction?.[1] ?? retraction?.[2];
        const targets = subjects ? [...subjects.matchAll(/#(\d+)/g)].map((match) => match[1]) : references;
        if (!targets.length && followUp) targets.push(...previous);
        const correctedDay = datedCorrection.exec(clause)?.[1];
        const assertionDay = retraction ? undefined : reportDay;
        const confirmed = targets.filter((number) => !includesTarget(uncertain, number, "pull-request", event, assertionDay) &&
          (!open || !includesTarget(uncertain, number, "pull-request", "open", reportDay)));
        if (!confirmed.length) continue;
        const localTargets: string[] = [];
        for (const number of confirmed) {
          const source = evidence(number, targets, false, correctedDay === undefined ? undefined : event);
          if (source === null) continue;
          // In ordinary follow-ups the citation supports the correction. The explicit
          // date selector also allows a link to identify the original event exactly.
          const selectedSource = correctedDay === undefined ? undefined : source;
          localTargets.push(number);
          if (retraction) retractions.push({ number, event, source: selectedSource, sequence, correctedDay, uncertainty: uncertain });
          else {
            const matches = [...events].filter(([, claim]) => claim.number === number && claim.event === event &&
              (selectedSource === undefined || claim.source === selectedSource));
            if (matches.length === 1) events.delete(matches[0][0]);
          }
        }
        if (references.length) {
          previous = localTargets;
          previousEvent = event;
        }
        continue;
      }

      const grouped = list ? [...list.matchAll(/#(\d+)(?: \([^()]*\))?/g)] : [];
      const claims = grouped.filter(([item]) => !nonFactualQualifier.test(item))
        .map((match) => ({ number: match[1], event: mergeList ? "merged" : "delivered" }));
      if (!list) {
        const merge = reportedMerge.exec(clause)?.[1];
        const delivery = reportedDelivery.exec(clause)?.[1];
        if (merge) claims.push({ number: merge, event: "merged" });
        if (delivery) claims.push({ number: delivery, event: "delivered" });
      }
      const targets = list ? grouped.map((match) => match[1]) : claims.map(({ number }) => number);
      const verified: string[] = [];
      for (const { number, event } of claims) {
        if (includesTarget(uncertain, number, "pull-request", event, reportDay)) continue;
        const source = evidence(number, targets);
        if (!source) continue;
        events.set(JSON.stringify([number, event, source]), { number, event, source, sequence });
        verified.push(number);
      }
      if (verified.length) {
        previous = verified;
        previousEvent = claims[0]?.event;
      } else if (claims.length) {
        previous = [];
        previousEvent = undefined;
      } else {
        const subjects = new Set(references);
        for (const { index, href } of assertionLinksIn(part, links)) {
          if (scoped.excludedEvidence.has(index)) continue;
          const number = pullRequestNumber(URL.parse(href));
          if (number) subjects.add(number);
        }
        const numbers = [...subjects];
        if (numbers.length) {
          previous = numbers.filter((number) => evidence(number, numbers, true));
          previousEvent = undefined;
        }
      }
    }
    return {
      claims: [...events.values()],
      retractions,
    };
  }
  const merged = /\b(?:PR #(\d+) (?:was )?merged|(?:owner|orchestrator) merged (?:PR )?#(\d+))\b/i.exec(markdown);
  const number = merged?.[1] ?? merged?.[2];
  return { claims: number ? [{ number, event: "merged", sequence: 0 }] : [], retractions: [] };
}

const comparisonLink = /\b(?:compare(?: with| to)?|versus|vs\.?|cf\.?|see also)\s*:?\s*$/i;

function pullRequestNumber(url: URL | null) {
  return url?.hostname === "github.com" ? /^\/[^/]+\/[^/]+\/pull\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1] : undefined;
}

function pullEvidence(markdown: string, links: AssertionLinks, repository: string, number: string, targets: string[], establishingContext: boolean,
  excludedEvidence: ReadonlySet<number>, selectorEvent?: string) {
  const canonical = `${repository}/pull/${number}`;
  const pr = new URL(canonical);
  let source: string | undefined;
  let differentEventForItem = false;
  for (const { index, label, href, subject } of assertionLinksIn(markdown, links)) {
    if (excludedEvidence.has(index)) continue;
    if (!establishingContext && comparisonLink.test(markdown.slice(0, index))) continue;
    const url = URL.parse(href);
    const destinationNumber = pullRequestNumber(url);
    const labelled = subject ? [subject.number] : [...label.matchAll(/#(\d+)/g)].map((match) => match[1]);
    // The label binds a link to a claim before the destination is validated.
    if (!labelled.includes(number) && labelled.some((id) => targets.includes(id))) continue;
    const explicit = labelled.includes(number) || destinationNumber === number ||
      (destinationNumber ? !targets.includes(destinationNumber) : /^(?:source|evidence)$/i.test(plain(label)));
    if (!explicit) continue;
    const event = selectorEvent && citationEvent(label);
    if (event && event !== selectorEvent) {
      // An explicit selector for another event must not fall through to a sole-event correction.
      differentEventForItem ||= labelled.includes(number) || destinationNumber === number;
      continue;
    }
    if (!url || url.origin !== pr.origin || url.pathname !== pr.pathname || url.username || url.password) return null;
    if (selectorEvent && source !== undefined && source !== href) return null;
    if (!source || href.localeCompare(source) > 0) source = href;
  }
  if (selectorEvent) return source ?? (differentEventForItem ? null : undefined);
  return source ?? canonical;
}

type RecordedOrder = { day: number; relativeDayOrder: number };

function compareRecordedOrder(a: RecordedOrder, b: RecordedOrder) {
  return a.day - b.day || a.relativeDayOrder - b.relativeDayOrder;
}

type RecordedPosition = RecordedOrder & { entry: number; sequence: number };
type RecordedCompletion = { number: string; event: string; positions: RecordedPosition[]; outcome: Outcome };
type RecordedCorrection = PullCorrection & { position: RecordedPosition };

function earlierCompletion(completion: RecordedPosition, correction: RecordedPosition) {
  const chronological = compareRecordedOrder(completion, correction);
  return chronological < 0 || (chronological === 0 && (completion.entry !== correction.entry ||
    completion.sequence < correction.sequence));
}

function compareDisplayedEvents(current: Outcome, previous: Outcome) {
  return current.recordedAt.localeCompare(previous.recordedAt) ||
    Number(current.title.endsWith(" merged")) - Number(previous.title.endsWith(" merged")) ||
    (current.source ?? "").localeCompare(previous.source ?? "") || current.detail.localeCompare(previous.detail);
}

function correctedCompletions(events: Iterable<RecordedCompletion>, corrections: RecordedCorrection[]) {
  const byItemAndKind = new Map<string, RecordedCompletion[]>();
  for (const event of events) {
    const id = `${event.event}:${event.number}`;
    const matches = byItemAndKind.get(id) ?? [];
    matches.push(event);
    byItemAndKind.set(id, matches);
  }
  const confirmed = new Set<RecordedCompletion>();
  const tied = new Set<RecordedCompletion>();
  let previous: RecordedPosition | undefined;
  for (const correction of corrections.toSorted((a, b) => compareRecordedOrder(a.position, b.position))) {
    if (previous && compareRecordedOrder(previous, correction.position) !== 0) {
      for (const event of tied) confirmed.add(event);
      tied.clear();
    }
    previous = correction.position;
    const candidates = (byItemAndKind.get(`${correction.event}:${correction.number}`) ?? []).filter((event) =>
      !confirmed.has(event) &&
      (correction.correctedDay === undefined || event.outcome.recordedAt.slice(0, 10) === correction.correctedDay) &&
      (correction.source === undefined || event.outcome.source === correction.source) &&
      event.positions.every((position) => earlierCompletion(position, correction.position)));
    // Resolve the original event before testing whether its date is questioned.
    if (candidates.length !== 1) continue;
    const [candidate] = candidates;
    const eventDay = candidate.outcome.recordedAt.slice(0, 10);
    if (!includesTarget(correction.uncertainty, correction.number, "pull-request", correction.event, eventDay)) tied.add(candidate);
  }
  for (const event of tied) confirmed.add(event);
  return confirmed;
}

function recorded(entries: Map<string, string[]>, publishedAt: string, ledgerUrl: string, localReport = false) {
  const outcomes: Outcome[] = [];
  const repoUrl = ledgerUrl.replace(/\/issues\/\d+$/, "");
  const completions = new Map<string, RecordedCompletion>();
  const retractions: RecordedCorrection[] = [];
  let entry = 0;
  for (const [section, kind] of [["owner decisions", "decision"], ["reports", "built"]] as const) {
    const lines = entries.get(section) ?? [];
    const records = localReport ? listItems(lines).map((item) => "- " + item.replaceAll("\n", " ")) : lines;
    for (const raw of records) {
      const note = /^\s*[-*] (\d{4}-\d{2}-\d{2})(?:,([^:]*?))?:\s*(.+)$/.exec(raw);
      if (!note) continue;
      const date = new Date(note[1] + "T00:00:00.000Z");
      if (!Number.isFinite(+date) || !date.toISOString().startsWith(note[1]) || date.toISOString() > publishedAt) continue;
      const detail = plain(note[3], 500, localReport ? repoUrl : undefined);
      if (kind === "decision") {
        outcomes.push({ id: "decision-" + key(raw), kind, title: "Owner decision", detail, recordedAt: date.toISOString(), source: ledgerUrl });
        if (localReport) continue;
      }
      const recordedAt = date.toISOString();
      const relative = note[2]?.trim().toLowerCase();
      // Relative markers only order corrections and completions within a day.
      const order = { day: +date, relativeDayOrder: relative === "later that day" ? 1 : relative === "earlier that day" ? -1 : 0,
        entry: entry++ };
      const { claims, retractions: corrected } = localReport
        ? recordedPullRequests(note[3], repoUrl, note[1]) : recordedPullRequests(detail);
      for (const correction of corrected) retractions.push({ ...correction, position: { ...order, sequence: correction.sequence } });
      for (const { number, event, sequence, source = `${repoUrl}/pull/${number}` } of claims) {
        const id = JSON.stringify([number, event, recordedAt, source]);
        const position = { ...order, sequence };
        const outcome: Outcome = { id: "pr-" + number, kind: "built", title: "PR #" + number + " " + event, detail, recordedAt, source };
        const existing = completions.get(id);
        if (existing) {
          existing.positions.push(position);
          if (localReport && compareDisplayedEvents(outcome, existing.outcome) > 0) existing.outcome = outcome;
        } else completions.set(id, { number, event, positions: [position], outcome });
      }
    }
  }
  const completed = new Map<string, Outcome>();
  const merged = new Set<string>();
  const corrected = correctedCompletions(completions.values(), retractions);
  for (const completion of completions.values()) {
    if (corrected.has(completion)) continue;
    const { number, event, outcome } = completion;
    if (event === "merged") merged.add(number);
    const previous = completed.get(number);
    if (!previous || (localReport && compareDisplayedEvents(outcome, previous) > 0)) completed.set(number, outcome);
  }
  const history = [...new Map([...outcomes, ...completed.values()].map((outcome) => [outcome.id, outcome])).values()];
  return { history, merged };
}

function workstreamSections(body: string, rawSections?: Map<string, string[]>) {
  const entries = sections(body, rawSections);
  const subSessions = entries.get("sub-sessions");
  const decisions = entries.get("open decisions");
  if (!subSessions || !decisions) throw new Error("The GitHub issue does not use the Mac workstream ledger format");
  return { entries, subSessions, decisions };
}

function observedReferences(repository: string, lines: string[], activities: string[], merged: Set<string>, observedDay: string) {
  const references = new Map<number, ForgeReference>();
  const linkedKinds = new Map<number, Set<ForgeReference["kind"]>>();
  const kinds = new Map<number, Set<ForgeReference["kind"]>>();
  const states = new Map<number, Set<ForgeReference["state"]>>();
  function recordKind(number: number, kind: ForgeReference["kind"]) {
    const linked = linkedKinds.get(number);
    if (linked) return linked.size === 1 && linked.has(kind);
    const recorded = kinds.get(number) ?? new Set();
    recorded.add(kind);
    kinds.set(number, recorded);
    if (recorded.size > 1) references.delete(number);
    else if (!references.has(number)) references.set(number, { number, kind, state: "unknown" });
    return recorded.size === 1;
  }
  function recordState(reference: ForgeReference) {
    const { number, kind, state } = reference;
    if (!recordKind(number, kind)) return;
    const recorded = states.get(number) ?? new Set();
    recorded.add(state);
    states.set(number, recorded);
    references.set(number, recorded.size === 1 ? reference : { number, kind, state: "unknown" });
  }
  const fields = lines.filter((line) => /^\s*\|.*\|\s*$/.test(line)).slice(2).flatMap(cells);
  for (const field of fields) {
    const { text, links } = tokenizeAssertions(field, repository);
    for (const { href } of assertionLinksIn(text, links)) {
      const reference = referenceAt(repository, href);
      if (!reference) continue;
      const { number, kind } = reference;
      const linked = linkedKinds.get(number) ?? new Set();
      linked.add(kind);
      linkedKinds.set(number, linked);
      if (linked.size === 1) references.set(number, { number, kind, state: "unknown" });
      else references.delete(number);
    }
  }
  for (const field of fields) {
    const detail = plain(replaceMarkdownLinks(field, () => ""), Infinity);
    for (const [, label, id] of detail.matchAll(/\b(PR|pull request|issue) #([1-9]\d*)\b/gi)) {
      const number = Number(id);
      if (Number.isSafeInteger(number)) recordKind(number, label.toLowerCase() === "issue" ? "issue" : "pull-request");
    }
  }
  const stateAssertions = activities.flatMap((activity) => {
    const { text, links } = tokenizeAssertions(activity, repository, stateLinkQualifier);
    return splitAssertions(plain(text, Infinity), stateSentenceBoundary, true).flatMap(({ text: original }) => {
      // Read named checks while their original Source links are still identifiable.
      const { text: sentence, uncertain: nestedUncertainty } = scopeParentheticalQuestions(original, repository, links);
      const question = sentence.endsWith("?");
      const scope = question ? scopeTerminalQuestion(sentence, repository, links) : undefined;
      const affirmative = question ? scope?.text : sentence.replace(/[.!;]$/, "");
      const uncertainty = affirmative === undefined ? [] :
        [...nestedUncertainty, ...(scope?.uncertain ?? []), ...reportStatementUncertainty(affirmative, repository, links)];
      // Keep qualifier tokens only beside their reference, then inspect the parsed subjects.
      const stateText = question ? affirmative ?? sentence : sentence;
      const projected = plain(renderAssertionLinks(stateText, links, (_label, href, token) =>
        assertionReference(repository, href) + (links.get(token)?.uncertain ? token : "")), Infinity);
      return stateClauses(projected, uncertainty).map((assertion) => ({ ...assertion, links }));
    });
  });
  for (const { text: assertion, uncertain, links } of stateAssertions) {
    const draftId = draftState.exec(assertion);
    if (draftId) {
      const predicate = assertion.slice(draftId[0].length).trim();
      const notCurrent = /\b(?:(?:never|not(?: yet)?)(?: been)?|(?:will|would|may|might|could) be|yet to be) (?:(?:actually|ever|even) )?(?:created|opened|filed|drafted)\b/i.test(predicate) ||
        /^(?:(?:is|was) )?(?:planned|scheduled|proposed|expected|will|would|may|might|could|should)\b/i.test(predicate) ||
        /^(?:does not|doesn['’]t) exist\b/i.test(predicate);
      if (notCurrent) continue;
    }
    const detail = draftId ? assertion.slice("draft ".length) : assertion;
    const stated = statedState.exec(detail);
    const unconfirmed = [...uncertain, ...linkedUncertainty(stated?.[1] ?? draftId?.[0] ?? "", links)];
    if (!stated) {
      const id = draftId?.[1];
      const number = Number(id);
      if (id && Number.isSafeInteger(number) && !includesTarget(unconfirmed, id, "pull-request", "draft", observedDay)) {
        recordState({ number, kind: "pull-request", state: "draft" });
      }
      continue;
    }
    const subjects = assertionTargets(stated[1]);
    const namedKinds = new Set(subjects.flatMap(({ kind }) => kind ? [kind] : []));
    const groupKind = namedKinds.size === 1 ? [...namedKinds][0] : undefined;
    const state = stated[2].toLowerCase();
    for (const { number: id, kind: namedKind } of subjects) {
      const number = Number(id);
      if (!Number.isSafeInteger(number)) continue;
      const kind = namedKind ?? references.get(number)?.kind ?? groupKind;
      if (includesTarget(unconfirmed, id, kind, state, observedDay)) continue;
      if (kind === "issue" && (state === "open" || state === "closed")) recordState({ number, kind, state });
      if (kind === "pull-request" && (state === "open" || state === "closed" || state === "merged" || state === "draft")) {
        recordState({ number, kind, state });
      }
    }
  }
  for (const id of merged) {
    const number = Number(id);
    if (Number.isSafeInteger(number) && number > 0) recordState({ number, kind: "pull-request", state: "merged" });
  }
  return references;
}

type MarkdownReportContext = {
  workspaceId: string; workstreamId: string; source: string; observedAt: string; ledgerUrl: string;
};

function ledgerRepository(ledgerUrl: string) {
  const match = /^(https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/[1-9]\d*$/.exec(ledgerUrl);
  if (!match) throw new Error("Use a canonical GitHub issue URL");
  return match[1];
}

export function prepareObservedMarkdownReport(input: unknown, context: MarkdownReportContext) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some((key) => !["markdown", "repository", "references", "historyMarkdown"].includes(key)) ||
      !("markdown" in input) || typeof input.markdown !== "string" ||
      !("repository" in input) || input.repository !== ledgerRepository(context.ledgerUrl) || !("references" in input)) {
    throw new Error("Supply Markdown and observations from the ledger's repository");
  }
  const historyMarkdown = "historyMarkdown" in input ? input.historyMarkdown : undefined;
  if (historyMarkdown !== undefined && typeof historyMarkdown !== "string") {
    throw new ReportFieldError("historyMarkdown", "History snapshot must be Markdown text");
  }
  return prepareMarkdownReport(input.markdown, context, forgeReferences(input.references), historyMarkdown);
}

function historyDigest(section: string[] | undefined) {
  const digests = section?.flatMap((line) => /^SHA-256: ([0-9a-f]{64})$/.exec(line.trim())?.[1] ?? []) ?? [];
  if (digests.length !== 1) throw new Error("Use one SHA-256 digest in the History section");
  return digests[0];
}

export function workstreamHistorySnapshot(body: string) {
  const section = workstreamSections(body).entries.get("history");
  if (!section) return;
  return {
    digest: historyDigest(section),
    urls: section.flatMap((line) => [...markdownLinks(line)].map(({ href }) => href)),
  };
}

function retainedHistory(entries: Map<string, string[]>, markdown: string | undefined) {
  const section = entries.get("history");
  if (!section && markdown === undefined) return;
  const digest = historyDigest(section);
  if (markdown === undefined) return;
  if (createHash("sha256").update(markdown).digest("hex") !== digest) {
    throw new Error("History snapshot digest does not match");
  }
  const archived = workstreamSections(markdown);
  for (const heading of ["owner decisions", "reports"]) {
    const historical = archived.entries.get(heading) ?? [];
    const repeated = new Set(listItems(historical));
    const additions = listItems(entries.get(heading) ?? []).filter((entry) => !repeated.has(entry));
    entries.set(heading, [...historical, "", ...additions.map((entry) => "- " + entry.replaceAll("\n", "\n  "))]);
  }
  return archived.subSessions;
}

function ticketQueue(lines: string[], repository: string, items: ReturnType<typeof workItems>, references: Map<number, ForgeReference>, rawDecisions?: Map<string, string>) {
  const queued = new Map<number, { number: number; title: string; next?: string; sessionId: string | null }>();
  const rawItems: string[][] = [];
  for (const [index, item] of listItems(lines, rawItems).entries()) {
    const [link] = markdownLinks(item);
    const ref = link?.index === 0 ? referenceAt(repository, link.href) : undefined;
    if (ref?.kind !== "issue" || queued.has(ref.number) || references.get(ref.number)?.kind === "pull-request") continue;
    const title = plain(link.label);
    if (!title) continue;
    const sessionId = items.find(({ session, issues }) =>
      !archivedActivity(plain(session.activity)) && issues.has(String(ref.number)))?.session.id ?? null;
    const next = plain(item.slice(link.end), 500, repository);
    rawDecisions?.set(`hold-${ref.number}`, rawItems[index].join("\n"));
    queued.set(ref.number, { number: ref.number, title, sessionId, ...(next ? { next } : {}) });
  }
  return [...queued.values()];
}

function reconcileArchivedWorkers(current: ReturnType<typeof workItems>, archived: ReturnType<typeof workItems>) {
  const identity = ({ localSession, session: { id: _id, ...session } }: ReturnType<typeof workItems>[number]) =>
    JSON.stringify([localSession, session]);
  const retainedIds = new Map<string, string[]>();
  const reserved = new Set<string>();
  for (const item of archived) {
    const key = identity(item);
    const ids = retainedIds.get(key) ?? [];
    ids.push(item.session.id);
    retainedIds.set(key, ids);
    reserved.add(item.session.id);
  }
  const restored = new Set<string>();
  for (const item of current) {
    const { session } = item;
    const originalId = archivedActivity(plain(session.activity)) ? retainedIds.get(identity(item))?.shift() : undefined;
    if (originalId) {
      session.id = originalId;
      restored.add(originalId);
    } else if (reserved.has(session.id)) {
      session.id = "current-" + session.id;
    }
  }
  return archived.filter(({ session }) => !restored.has(session.id));
}

export function prepareMarkdownReport(body: string, context: MarkdownReportContext, observations?: ForgeReference[],
    historyMarkdown?: string) {
  const blockedQuestions = new Set<string>();
  const rawDecisions = new Map<string, string>();
  const { workspaceId, workstreamId, source, observedAt, ledgerUrl } = context;
  const rawSections = new Map<string, string[]>();
  const { entries, subSessions, decisions } = workstreamSections(body, rawSections);
  const repository = ledgerRepository(ledgerUrl);
  const items = workItems(subSessions, repository);
  const archivedLines = retainedHistory(entries, historyMarkdown);
  const archivedItems = archivedLines ? workItems(archivedLines, repository)
    .filter(({ session }) => archivedActivity(plain(session.activity))) : [];
  const imported = archivedItems.length ? reconcileArchivedWorkers(items, archivedItems) : [];
  const questions = ownerQuestions(rawSections.get("open decisions") ?? decisions, items, repository).map(({ replyProblem, rawQuestion, ...question }, index) => {
    const id = "question-" + (index + 1);
    rawDecisions.set(id, rawQuestion);
    if (replyProblem) blockedQuestions.add(id);
    return { ...question, id, options: question.options.map((option, choice) => ({ ...option, id: "choice-" + (choice + 1) })) };
  });
  const cutoff = new Date(observedAt).toISOString();
  const { history, merged } = recorded(entries, cutoff, ledgerUrl, true);
  const references = observedReferences(repository, subSessions, items.map(({ rawActivity }) => rawActivity),
    merged, cutoff.slice(0, 10));
  if (archivedLines) {
    const historical = observedReferences(repository, archivedLines, archivedItems.map(({ rawActivity }) => rawActivity),
      merged, cutoff.slice(0, 10));
    for (const { issues } of archivedItems) {
      const number = Number([...issues][0]);
      const reference = historical.get(number);
      if (reference && !references.has(number)) {
        references.set(number, reference.state === "merged" ? reference : { ...reference, state: "unknown" });
      }
    }
  }
  for (const reference of observations ?? []) references.set(reference.number, reference);
  const queueLines = entries.get("queue");
  const queue = queueLines ? ticketQueue(rawSections.get("queue") ?? queueLines, repository, items, references, rawDecisions) : undefined;
  const sessions = items.map(({ session, issues }) => {
    const reference = references.get(Number([...issues][0]));
    return { ...session, ...(archivedActivity(plain(session.activity)) ? { archived: true } : {}),
      ...(reference ? { reference } : {}) };
  });
  for (const { session, issues } of imported) {
    const reference = references.get(Number([...issues][0]));
    sessions.push({ ...session, archived: true, ...(reference ? { reference } : {}) });
  }
  const report = validateHubReport({
    schemaVersion: 1, workspaceId, workstreamId, source, observedAt,
    historyCoverage: entries.has("history") && !archivedLines ? "partial" : "unknown", referenceRepository: repository,
    references: [...references.values()], sessions, questions, ...(queue ? { queue } : {}),
    deliveries: history.flatMap(({ kind, ...record }) => kind === "built" ? [{ ...record, recordedPrecision: "day" }] : []),
    decisions: history.flatMap(({ kind, ...record }) => kind === "decision" ? [record] : []),
  });
  // Retain full source authority in memory without expanding the versioned report wire format.
  return Object.defineProperties(report, { blockedCoordinatorQuestions: { value: [...blockedQuestions] },
    coordinatorSourceText: { value: Object.fromEntries(rawDecisions) } }) as typeof report & {
    blockedCoordinatorQuestions: string[]; coordinatorSourceText: Record<string, string>;
  };
}

export function readMarkdownLedger(ledger: MarkdownLedger, workstreamId: string, url: string) {
  return readMarkdownLedgerView(ledger, workstreamId, url).snapshot;
}

export function readMarkdownLedgerView(ledger: MarkdownLedger, workstreamId: string, url: string) {
  const date = new Date(ledger.updatedAt);
  if (!Number.isSafeInteger(+date) || +date <= 0) throw new Error("Invalid GitHub issue update time");
  const { entries, subSessions, decisions } = workstreamSections(ledger.body);
  const publishedAt = date.toISOString();
  const items = workItems(subSessions);
  const questions = ownerQuestions(decisions, items);
  const replyProblems = Object.fromEntries(questions.flatMap(({ id, replyProblem }) =>
    replyProblem ? [[id, replyProblem] as const] : []));
  const snapshot = validateSnapshot({
    schemaVersion: 1,
    revision: +date,
    publishedAt,
    workstream: { id: workstreamId, title: "Mac workstream", description: plain(ledger.title) },
    sessions: items.map(({ session }) => session),
    asks: questions.map(({ targetRevision, replyProblem: _replyProblem, rawQuestion: _rawQuestion, ...question }) => {
      const replies = question.options.flatMap(({ reply }) => reply === undefined ? [] : [reply]);
      const canChooseReply = new Set(replies).size === replies.length;
      const common = question.channel;
      return {
        ...question, channel: canChooseReply ? common : null,
        options: !canChooseReply && common ? question.options.map((option) =>
          option.reply && !option.replyChannel ? { ...option, replyChannel: common } : option) : question.options,
        target: question.target && targetRevision ? `${question.target} at ${targetRevision}` : question.target ?? "Mac workstream",
      };
    }),
    outcomes: recorded(entries, publishedAt, url).history,
  }, { allowMissingReply: true });
  return { snapshot, replyProblems };
}
