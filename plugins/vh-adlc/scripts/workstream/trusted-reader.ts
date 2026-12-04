import { randomBytes } from "node:crypto";
import { closeSync, openSync, writeSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { githubSource } from "./github";
import { defaultSettingsDir, namedStoreDir, requireInstalledDashboard } from "./hub-server";
import { acquireLegacyReader, issueDashboardLeaf, lockDashboardIssuer, lockLegacySelection } from "./hub-tls";
import { checkHubDirectory, checkHubEntry, checkLegacyClaudeExecutable, createLegacyReceiptDirectory,
  readLegacyGitHubToken } from "./hub-transfer";
import { startReader } from "./reader";
import { claudeChat, claudeChatLink, replyDelivery } from "./replies";

type LegacyOptions = ReturnType<typeof legacyOptions>;

function legacyOptions(args: string[]) {
  const { values } = parseArgs({
    args, options: {
      github: { type: "string" }, workstream: { type: "string" }, workspace: { type: "string", default: "local" },
      "tls-store": { type: "string" }, "github-token-file": { type: "string" }, "markdown-ledger": { type: "boolean" },
      "claude-executable": { type: "string" }, "claude-profile": { type: "string" }, "claude-chat": { type: "string" },
      "chat-label": { type: "string" }, "chat-link": { type: "string", multiple: true },
      "prior-ledger-locator": { type: "string", multiple: true }, "no-prior-legacy-sends": { type: "boolean" },
    },
  });
  const { github, workstream, "tls-store": store, "claude-chat": target, "claude-executable": executable,
    "claude-profile": profile, "chat-label": label, "prior-ledger-locator": priorLedgerLocators,
    "no-prior-legacy-sends": noPriorLegacySends } = values;
  const id = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
  if (!github || !workstream || !id.test(workstream) || !id.test(values.workspace)
      || (target !== undefined ? !target || !executable || !profile || !label
        : executable !== undefined || profile !== undefined || label !== undefined
          || priorLedgerLocators !== undefined || noPriorLegacySends !== undefined)
      || (priorLedgerLocators?.length && noPriorLegacySends)) {
    throw new Error("Specify a GitHub ledger, workstream, TLS store, and all required options for sending");
  }
  return { values, github, workstream, store, target, executable, profile, label, priorLedgerLocators, noPriorLegacySends };
}

function cleanChatLink(url: string) {
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(decodeURIComponent(url))) {
    throw new Error("Use a chat link without hidden or control characters");
  }
  return url;
}

function configuredLinks(entries: string[] | undefined) {
  return entries?.map((entry) => {
    const separator = entry.indexOf("=");
    if (separator < 1) throw new Error("Use --chat-link NAME=URL with the exact ledger chat name");
    return claudeChatLink(cleanChatLink(entry.slice(separator + 1)), entry.slice(0, separator));
  });
}

function protectedLegacySource(options: LegacyOptions, home: string) {
  const { values, github, workstream, target, executable, profile, label, priorLedgerLocators, noPriorLegacySends } = options;
  const tokenPath = values["github-token-file"];
  const token = tokenPath === undefined ? undefined : readLegacyGitHubToken(tokenPath);
  const { readLedgerForReply, ...ledger } = githubSource(github, { token, markdown: values["markdown-ledger"] });
  const chatLinks = configuredLinks(values["chat-link"]);
  let replies;
  if (target && executable && profile && label && ledger.ledgerUrl) {
    checkLegacyClaudeExecutable(executable);
    checkHubDirectory(profile);
    const chat = claudeChat(cleanChatLink(target), label, {
      executable, env: { HOME: home, PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C", CLAUDE_CONFIG_DIR: profile },
    });
    replies = replyDelivery(chat, ledger.ledgerUrl, createLegacyReceiptDirectory(home), {
      priorLedgerLocators, noPriorLegacySends,
    });
  }
  return { ...ledger, workspaceId: values.workspace, workstreamId: workstream, chatLinks,
    ...(replies ? { replies, readLedgerForReply, ownerConfirmedReplyDestination: label === "Orchestrator chat" } : {}) };
}

export async function openProtectedLegacyReader(settingsDir: string, home: string, args: string[], verifySelection: () => void) {
  let options: LegacyOptions;
  try { options = legacyOptions(args); }
  catch { throw new Error("Invalid protected reader options. Run the trusted launcher with --help."); }
  const stateDir = namedStoreDir(settingsDir, options.store);
  const selection = lockLegacySelection(settingsDir);
  let instance: ReturnType<typeof acquireLegacyReader> | undefined;
  let issuer: ReturnType<typeof lockDashboardIssuer> | undefined;
  try {
    verifySelection();
    instance = acquireLegacyReader(settingsDir);
    issuer = lockDashboardIssuer(stateDir);
    const hostname = randomBytes(16).toString("hex") + ".workstream.localhost";
    const transport = issueDashboardLeaf(stateDir, hostname);
    const active = await startReader(protectedLegacySource(options, home), { hostname, ...transport });
    let closing: Promise<void> | undefined;
    return { ...active, url: new URL(`https://${hostname}:${active.server.port}/`), close: () => closing ??= (async () => {
      try { await active.server.stop(false); }
      finally {
        issuer?.close();
        instance?.close();
        selection.close();
      }
    })() };
  } catch (error) {
    issuer?.close();
    instance?.close();
    selection.close();
    throw error;
  }
}

export async function serveProtectedLegacy(args: string[]) {
  requireInstalledDashboard();
  if (process.env.VH_ADLC_WORKSTREAM_TOKEN) throw new Error("Use a protected GitHub token file");
  const settingsDir = defaultSettingsDir();
  const launcher = join(settingsDir, "launch.sh");
  const verifySelection = () => {
    checkHubEntry(launcher, "file");
    const result = Bun.spawnSync(["/bin/bash", "-p", launcher, "check-legacy", basename(process.cwd()), process.execPath], {
      env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, stdin: "ignore", stdout: "ignore", stderr: "ignore",
    });
    if (result.exitCode !== 0) throw new Error("The verified dashboard selection changed or does not support protected serving");
  };
  let terminal: number;
  try { terminal = openSync("/dev/tty", "r+"); }
  catch { throw new Error("A controlling terminal is required to serve the dashboard"); }
  let active: Awaited<ReturnType<typeof openProtectedLegacyReader>> | undefined;
  try {
    process.umask(0o077);
    active = await openProtectedLegacyReader(settingsDir, userInfo().homedir, args, verifySelection);
    writeSync(terminal, `Dashboard: ${active.url.href}\nUsername: ${active.username}\nPassword: ${active.password}\n`);
    const stop = () => { void active?.close().then(() => process.exit(0), () => process.exit(1)); };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  } catch (error) {
    await active?.close();
    throw error;
  } finally { closeSync(terminal); }
}
