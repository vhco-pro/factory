import { createHash } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, unlink } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { checkHubDirectory, checkHubEntry } from "./hub-transfer";

type Delivery = "queued" | "rejected" | "unknown";
export type ChatLink = { label: string; url: string };
export type Chat = ChatLink & { send(reply: string): Promise<Delivery> };
export type ReplyResult = Delivery | "duplicate" | "continuity_unknown";
export type ConfirmedReply = {
  askId: string;
  reply: string;
  decision: {
    format: "structured" | "github-markdown";
    title: string;
    target: string | null;
    revision?: string | number;
    options: readonly { label: string; reply?: string }[];
  };
};
type ReplyEligibility = "eligible" | "duplicate" | "continuity_unknown" | "unknown";
type Refusal<T> = { refused: T };
export type ReplyDelivery = {
  label: string;
  url: string;
  queue(askId: string, reply: string): Promise<ReplyResult>;
  check?(confirmation: ConfirmedReply): Promise<ReplyEligibility>;
  withHold?<T>(validate: () => Promise<ConfirmedReply | Refusal<T>>): Promise<ReplyResult | Refusal<T>>;
};

type ReplyHistory = { priorLedgerLocators?: readonly string[]; noPriorLegacySends?: boolean };

function claudeDestination(target: string, label: string): ChatLink & { id: string } {
  const url = URL.parse(target);
  const id = url?.pathname.match(/^\/code\/((?:session|cse)_[A-Za-z0-9]+)\/?$/)?.[1];
  if (url?.origin !== "https://claude.ai" || url.username || url.password || !id) {
    throw new Error("Use the exact https://claude.ai/code/… link for the chat");
  }
  if (!label.trim() || label.length > 120 || /[\x00-\x1f\x7f]/.test(label)) {
    throw new Error("Invalid chat label");
  }
  return { label, id, url: `https://claude.ai/code/${id}` };
}

export function claudeChatLink(target: string, label: string): ChatLink {
  const destination = claudeDestination(target, label);
  return { label: destination.label, url: destination.url };
}

export function claudeChat(target: string, label = "Claude Code chat",
    execution?: { executable: string; env: NodeJS.ProcessEnv }): Chat {
  // Never take a destination or command arguments from a browser request.
  const { id, url } = claudeDestination(target, label);
  const executable = execution?.executable ?? Bun.which("claude", { PATH: process.env.PATH });
  if (!executable) throw new Error("Claude Code is required for sending replies");
  const env = execution?.env ?? Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ["HOME", "PATH", "USER", "LOGNAME", "LANG", "TMPDIR", "CLAUDE_CONFIG_DIR"].includes(key) || key.startsWith("LC_")));
  return {
    label,
    url,
    async send(reply) {
      try {
        const child = Bun.spawn(
          [executable, "-p", "--cloud", id, "--output-format", "json",
            ...(execution ? ["--setting-sources", "user"] : [])],
          { env, stdin: new Blob([reply]), stdout: "pipe", stderr: "ignore", timeout: 15_000 },
        );
        const [exit, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
        const result: unknown = JSON.parse(output);
        if (!result || typeof result !== "object" || !("ok" in result)
            || !("session_id" in result) || result.session_id !== id) return "unknown";
        if (exit === 0 && result.ok === true) return "queued";
        return "unknown";
      } catch {
        return "unknown";
      }
    },
  };
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const key = (components: unknown[]) => digest(JSON.stringify(components));
const hashPattern = /^[a-f0-9]{64}$/;
const receiptPattern = /^receipt-([a-f0-9]{64})\.json$/;
const ledgerPattern = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)\/issues\/([1-9]\d*)$/;

function canonicalLedger(url: string) {
  const match = ledgerPattern.exec(url);
  if (!match || [".", ".."].includes(match[2]) || !Number.isSafeInteger(Number(match[3]))) return null;
  return `https://github.com/${match[1].toLowerCase()}/${match[2].toLowerCase()}/issues/${match[3]}`;
}

function priorLedgerUrl(locator: string) {
  return locator.replace(/^([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)#([1-9]\d*)$/, "https://github.com/$1/$2/issues/$3");
}

function approvedAliases(canonical: string | null, history: ReplyHistory | undefined) {
  if (!canonical) return [];
  const previous = history?.priorLedgerLocators ?? [];
  if (history?.noPriorLegacySends && previous.length) throw new Error("Choose one preceding reply history");
  if (history?.noPriorLegacySends) return [];
  if (!previous.length) return undefined;
  const aliases = [...new Set(previous.map(priorLedgerUrl))].sort();
  if (aliases.some((url) => canonicalLedger(url) !== canonical)) throw new Error("Earlier locators must name the same issue");
  return aliases;
}

function errorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error ? error.code : undefined;
}

async function checkDirectory(path: string) {
  try { await lstat(path); } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw error;
  }
  checkHubDirectory(path);
  return true;
}

async function syncDirectory(path: string) {
  const directory = await open(path, "r");
  try { await directory.sync(); } finally { await directory.close(); }
}

async function createDirectory(path: string) {
  try { await mkdir(path, { mode: 0o700 }); } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
  }
  checkHubDirectory(path);
  await syncDirectory(dirname(path));
}

async function writeDurable(path: string, data: string) {
  const file = await open(path, "wx", 0o600);
  try {
    if (data) await file.writeFile(data);
    await file.sync();
  } finally { await file.close(); }
  await syncDirectory(dirname(path));
}

async function readRecord(path: string): Promise<unknown> {
  if (!checkHubEntry(path, "file", true)) return undefined;
  return JSON.parse(await readFile(path, "utf8"));
}

// Keep only hashes of comparison fields so the reservation files contain no reply text.
function decisionIdentity(decision: ConfirmedReply["decision"]) {
  const normalized = (text: string) => text.replace(/\s+/gu, " ").trim();
  const title = digest(normalized(decision.title));
  const target = decision.target && digest(normalized(decision.target)) || null;
  const choices = decision.options.map(({ label, reply }) => [digest(normalized(label)), reply === undefined ? null : digest(reply)]);
  return { format: decision.format, title, target, key: key([title, target, choices]),
    revision: decision.revision === undefined ? null : digest(String(decision.revision)) };
}

type DecisionIdentity = ReturnType<typeof decisionIdentity>;

function isDecisionIdentity(value: unknown): value is DecisionIdentity {
  return !!value && typeof value === "object" && "format" in value &&
    (value.format === "structured" || value.format === "github-markdown") &&
    ["title", "target", "key", "revision"].every((field) => {
      const part = (value as Record<string, unknown>)[field];
      return (field === "target" || field === "revision") && part === null || typeof part === "string" && hashPattern.test(part);
    });
}

function compareDecision(previous: DecisionIdentity, current: DecisionIdentity) {
  if (previous.key === current.key && (!previous.revision || !current.revision || previous.revision === current.revision)) {
    return "duplicate";
  }
  if (previous.format !== current.format && !(previous.title !== current.title &&
      previous.target && current.target && previous.target !== current.target)) return "continuity_unknown";
  return "eligible";
}

type PendingReply = Pick<ConfirmedReply, "askId" | "reply"> & { decision?: ConfirmedReply["decision"] };

export function replyDelivery(chat: Chat, scope: string,
    directory = join(userInfo().homedir, "Library", "Application Support", "vh-adlc", "workstream-replies"),
    history?: ReplyHistory): ReplyDelivery {
  const canonical = canonicalLedger(scope);
  const requestedAliases = approvedAliases(canonical, history);
  const root = join(directory, "reservations-v2");
  const scopeDirectory = join(root, key([canonical ?? scope, chat.url]));
  const hold = join(scopeDirectory, "pending");
  const binding = join(scopeDirectory, "history.json");

  function receiptPath(askId: string) { return join(scopeDirectory, `receipt-${key([askId])}.json`); }

  async function historyAliases(persist: boolean) {
    const stored = await readRecord(binding);
    if (stored === undefined) {
      if (requestedAliases && persist) await writeDurable(binding, JSON.stringify(requestedAliases));
      return requestedAliases;
    }
    if (!Array.isArray(stored) || stored.some((entry) => typeof entry !== "string" || canonicalLedger(entry) !== canonical)) {
      throw new Error("Invalid preceding reply history");
    }
    if (requestedAliases && JSON.stringify(stored) !== JSON.stringify(requestedAliases)) return undefined;
    return stored as string[];
  }

  async function eligibility(reply: PendingReply, persist: boolean, existing: boolean): Promise<ReplyEligibility> {
    const aliases = existing ? await historyAliases(persist) : requestedAliases;
    if (!aliases) return "continuity_unknown";
    const oldScopes = new Set([scope, canonical ?? scope, ...aliases]);
    for (const oldScope of oldScopes) {
      if (checkHubEntry(join(directory, key([oldScope, chat.url, reply.askId])), "file", true)) return "duplicate";
    }
    if (!existing) return "eligible";
    if (checkHubEntry(receiptPath(reply.askId), "file", true)) return "duplicate";
    if (!reply.decision) return "eligible";
    const current = decisionIdentity(reply.decision);
    let uncertain = false;
    for (const name of await readdir(scopeDirectory)) {
      if (!receiptPattern.test(name)) continue;
      const previous = await readRecord(join(scopeDirectory, name));
      if (previous === null) { uncertain = true; continue; }
      if (!isDecisionIdentity(previous)) throw new Error("Invalid reply reservation");
      const compared = compareDecision(previous, current);
      if (compared === "duplicate") return compared;
      if (compared === "continuity_unknown") uncertain = true;
    }
    return uncertain ? "continuity_unknown" : "eligible";
  }

  async function withHold<T>(validate: () => Promise<PendingReply | Refusal<T>>): Promise<ReplyResult | Refusal<T>> {
    try {
      checkHubDirectory(directory);
      await createDirectory(root);
      await createDirectory(scopeDirectory);
      await writeDurable(hold, "");
    } catch (error) { return errorCode(error) === "EEXIST" ? "duplicate" : "unknown"; }

    let release = true;
    try {
      const reply = await validate();
      if ("refused" in reply) return reply;
      const eligible = await eligibility(reply, true, true);
      if (eligible !== "eligible") return eligible;

      release = false;
      const outcome = await chat.send(reply.reply);
      if (outcome === "queued") {
        await writeDurable(receiptPath(reply.askId), JSON.stringify(reply.decision ? decisionIdentity(reply.decision) : null));
      }
      release = outcome === "queued" || outcome === "rejected";
      return outcome;
    } catch { return "unknown"; }
    finally {
      if (release) {
        // A failed cleanup conservatively leaves a hold for restart.
        try { await unlink(hold); await syncDirectory(scopeDirectory); } catch { /* leave the receipt or hold in place */ }
      }
    }
  }

  return {
    label: chat.label,
    url: chat.url,
    async queue(askId, reply) { return await withHold<never>(async () => ({ askId, reply })) as ReplyResult; },
    async check(confirmation) {
      try {
        checkHubDirectory(directory);
        const existing = await checkDirectory(scopeDirectory);
        if (existing && checkHubEntry(hold, "file", true)) return "duplicate";
        return await eligibility(confirmation, false, existing);
      } catch { return "unknown"; }
    },
    withHold,
  };
}
