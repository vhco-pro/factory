import { closeSync, openSync, writeSync } from "node:fs";
import { parseArgs } from "node:util";
import { demoId, demoLedger } from "./demo";
import { githubSource } from "./github";
import { isOwnerCommand, runOwner } from "./hub-publisher";
import { defaultSettingsDir, maintainDashboardIssuer, namedStoreDir, requireInstalledDashboard, startHub } from "./hub-server";
import { copyReport, finalizeReport, PreparationRefusal, readPreparation, type Preparation } from "./hub-transfer";
import { ReportFieldError, initializeLedger, maxHubReportBytes, prepareHubReport, publishLedger, readSnapshot } from "./ledger";
import { prepareMarkdownReport, prepareObservedMarkdownReport } from "./markdown-ledger";
import { startReader, type WorkstreamSource } from "./reader";
import { claudeChatLink } from "./replies";
import { serveProtectedLegacy } from "./trusted-reader";

const usage = `Usage:
  bun cli.ts serve --demo
  bun cli.ts serve --workstream ID (--file LEDGER.md | --github OWNER/REPO#ISSUE) [--workspace ID] [--markdown-ledger]
    [--chat-link NAME=URL ...]
  launch.sh exec serve --github OWNER/REPO#ISSUE --workstream ID --tls-store NAME
    [--workspace ID] [--markdown-ledger] [--github-token-file ABSOLUTE_PATH] [--chat-link NAME=URL ...]
    [--claude-chat URL --chat-label NAME --claude-executable ABSOLUTE_PATH --claude-profile ABSOLUTE_PATH]
    [--prior-ledger-locator OWNER/REPO#ISSUE ... | --no-prior-legacy-sends]
  bun cli.ts init|publish|read LEDGER.md
  bun cli.ts hub prepare [--config FILE --bundle [--requested]] [--markdown|--markdown-observations --workspace ID --workstream ID --source LABEL --ledger-url URL --observed-at TIME]
  launch.sh exec hub prepare --fixture-seed
  launch.sh exec hub issuer --store NAME --init|--renew|--restore-previous
  bun cli.ts hub copy --config FILE --bundle DIRECTORY --to FILE [--sha256 DIGEST]
  bun cli.ts hub serve --workspace ID --workstream ID --source LABEL --store NAME [--repository URL]
  bun cli.ts hub activate|withdraw --workspace ID --workstream ID [--age-ms MS]
  bun cli.ts hub publish --workspace ID --workstream ID [--unicode]
  bun cli.ts hub receipt --workspace ID --workstream ID --store ID --grant ID --event ID
  bun cli.ts hub pair --workspace ID --workstream ID --question ID --url URL [--provider claude|codex]
  bun cli.ts hub unpair --workspace ID --workstream ID --question ID
  bun cli.ts hub status --workspace ID --workstream ID [--question ID]

Public GitHub issues need no token. Access private issues through the trusted launcher with an owner-only Issues-read token file.
init and publish take a snapshot or batch on stdin and print the updated Markdown to stdout.`;

async function reportInput() {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  const parts: string[] = [];
  for await (const chunk of Bun.stdin.stream()) {
    bytes += chunk.byteLength;
    if (bytes > maxHubReportBytes) throw new Error("Report input exceeds 1 MiB");
    parts.push(decoder.decode(chunk, { stream: true }));
  }
  parts.push(decoder.decode());
  return parts.join("");
}

function readBundlePreparation(path: string, previous?: Preparation) {
  try {
    const settings = readPreparation(path, previous);
    if (settings && settings.harnessUid !== process.getuid!()) throw new Error("Preparation is unauthorized");
    return settings;
  } catch {
    throw new ReportFieldError("config", "Invalid preparation record or caller");
  }
}

async function prepare(args: string[]) {
  try {
    const { values } = parseArgs({
      args, options: {
        config: { type: "string" }, bundle: { type: "boolean" }, requested: { type: "boolean" },
        "fixture-seed": { type: "boolean" },
        markdown: { type: "boolean" }, "markdown-observations": { type: "boolean" },
        workspace: { type: "string" }, workstream: { type: "string" },
        source: { type: "string" }, "ledger-url": { type: "string" }, "observed-at": { type: "string" },
      },
    });
    const seed = values["fixture-seed"];
    if (seed && Object.keys(values).length !== 1) throw new Error("Fixture seed does not accept report input options");
    if (Boolean(values.config) !== Boolean(values.bundle) || (values.requested && !values.bundle)) {
      throw new Error("Bundle preparation requires the opt-in record");
    }
    const skip = () => console.log(JSON.stringify({ schemaVersion: 1, command: "prepare", status: "skipped", reason: "disabled" }));
    const settings = values.config && readBundlePreparation(values.config);
    if (values.config && (!settings || !settings.enabled)) return skip();
    const input = seed ? null : await reportInput();
    const { workspace, workstream, source, "ledger-url": ledgerUrl, "observed-at": observedAt } = values;
    const observed = values["markdown-observations"];
    if (observed && values.markdown) throw new Error("Choose one Markdown input format");
    let report;
    if (input === null) {
      report = prepareHubReport({
        schemaVersion: 1, workspaceId: "local", workstreamId: "mac", source: "Mac workstream",
        observedAt: new Date().toISOString(), historyCoverage: "unknown", sessions: [], deliveries: [], decisions: [],
        questions: [{
          id: "fixture-question", sessionId: null, title: "Ship the fixture?",
          reason: "Confirm the local dashboard can display a new report.", target: null, channel: null,
          options: [{ id: "wait", label: "Wait", detail: "Read the report first." }],
        }],
      });
    } else if (values.markdown || observed) {
      if (!workspace || !workstream || !source || !ledgerUrl || !observedAt) {
        throw new Error("Mac Markdown requires workspace, workstream, source, ledger URL and observation time");
      }
      const context = { workspaceId: workspace, workstreamId: workstream, source, ledgerUrl, observedAt };
      report = observed ? prepareObservedMarkdownReport(JSON.parse(input), context) : prepareMarkdownReport(input, context);
    } else {
      if ([workspace, workstream, source, ledgerUrl, observedAt].some(Boolean)) throw new Error("Typed reports supply their binding in stdin");
      report = prepareHubReport(JSON.parse(input));
    }
    const prepared = JSON.stringify({ schemaVersion: 1, command: "prepare", status: "prepared", report }) + "\n";
    if (Buffer.byteLength(prepared) > maxHubReportBytes) throw new Error("Prepared report exceeds 1 MiB");
    if (settings && values.config) {
      const path = values.config;
      const bundle = finalizeReport(settings, prepared, () => readBundlePreparation(path, settings));
      if (values.requested) console.error(`Report: ${bundle.complete}\nSHA-256: ${bundle.digest}`);
    }
    process.stdout.write(prepared);
  } catch (error) {
    const reason = error instanceof PreparationRefusal ? error.reason : "invalid_report";
    const field = error instanceof ReportFieldError ? error.field : undefined;
    if (reason === "disabled") console.error("Workstream preparation was disabled before finalization.");
    else if (reason === "conflict") console.error("Workstream preparation settings changed before finalization.");
    else if (field === "config") console.error("Could not verify the selected workstream preparation settings.");
    else console.error("Could not prepare the workstream report. Check the report fields, format and size.");
    console.log(JSON.stringify({ schemaVersion: 1, command: "prepare", status: "refused", reason,
      ...(field ? { field } : {}) }));
    process.exitCode = 2;
  }
}

function copy(args: string[]) {
  try {
    const { values } = parseArgs({
      args, options: { config: { type: "string" }, bundle: { type: "string" }, to: { type: "string" }, sha256: { type: "string" } },
    });
    const { config, bundle, to } = values;
    if (!config || !bundle || !to) throw new Error("Copy requires config, bundle and destination");
    const settings = readPreparation(config);
    if (!settings) throw new Error("Missing preparation settings");
    if (settings.ownerUid !== settings.harnessUid) requireInstalledDashboard();
    const digest = copyReport(settings, bundle, to, values.sha256);
    console.log(JSON.stringify({ schemaVersion: 1, command: "copy", status: "copied", sha256: digest }));
  } catch {
    console.error("Could not verify and copy the report bundle.");
    console.log(JSON.stringify({ schemaVersion: 1, command: "copy", status: "refused", reason: "invalid_bundle" }));
    process.exitCode = 2;
  }
}

function issuer(args: string[]) {
  const { values } = parseArgs({
    args, options: { store: { type: "string" }, init: { type: "boolean" }, renew: { type: "boolean" },
      "restore-previous": { type: "boolean" } },
  });
  const actions = (["init", "renew", "restore-previous"] as const).filter(action => values[action]);
  if (!values.store || actions.length !== 1) throw new Error(usage);
  requireInstalledDashboard();
  process.umask(0o077);
  const { certificate, fingerprint } = maintainDashboardIssuer(defaultSettingsDir(), values.store, actions[0]);
  console.log(`Issuer certificate: ${certificate}\nSHA-256: ${fingerprint}`);
}

async function serveHub(args: string[]) {
  const { values } = parseArgs({
    args, options: {
      workspace: { type: "string" }, workstream: { type: "string" }, source: { type: "string" },
      repository: { type: "string" }, store: { type: "string" },
    },
  });
  const { workspace, workstream, source, repository, store } = values;
  if (!workspace || !workstream || !source) {
    throw new Error(usage);
  }
  const settingsDir = defaultSettingsDir();
  const stateDir = namedStoreDir(settingsDir, store);
  requireInstalledDashboard();
  let terminal: number;
  try { terminal = openSync("/dev/tty", "r+"); }
  catch { throw new Error("A controlling terminal is required to serve the dashboard"); }
  let active: Awaited<ReturnType<typeof startHub>> | undefined;
  try {
    process.umask(0o077);
    active = await startHub({ workspaceId: workspace, workstreamId: workstream, source, repository, settingsDir, stateDir });
    writeSync(terminal, `Dashboard: ${active.url.href}\nUsername: owner\nPassword: ${active.browserSecret}\nAdministrator secret: ${active.adminSecret}\n`);
    const stop = () => { active?.close(); process.exit(0); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    active?.close();
    throw error;
  } finally { closeSync(terminal); }
}

async function serve(args: string[]) {
  if (process.env.VH_ADLC_WORKSTREAM_TOKEN || args.some(arg =>
    /^--(?:github-token-file|claude-chat|claude-executable|claude-profile|chat-label|prior-ledger-locator|no-prior-legacy-sends|tls-store)(?:=|$)/.test(arg))) {
    throw new Error("Use the trusted launcher for private ledgers or sending replies");
  }
  const { values } = parseArgs({
    args,
    options: {
      demo: { type: "boolean" },
      file: { type: "string" },
      github: { type: "string" },
      "markdown-ledger": { type: "boolean" },
      "chat-link": { type: "string", multiple: true },
      workstream: { type: "string" },
      workspace: { type: "string", default: "local" },
    },
  });
  if ([values.demo, values.file, values.github].filter(Boolean).length !== 1
      || Boolean(values.workstream) === Boolean(values.demo)
      || ((values["markdown-ledger"] || values["chat-link"]?.length) && !values.github)) throw new Error(usage);
  if (!process.stdout.isTTY) throw new Error("Start the dashboard in an interactive terminal to receive its password");

  let ledger: Pick<WorkstreamSource, "readLedger" | "ledgerUrl" | "pollIntervalMs">;
  if (values.demo) {
    const snapshot = demoLedger();
    ledger = { readLedger: async () => snapshot };
  } else if (values.file) {
    const path = values.file;
    ledger = { readLedger: () => Bun.file(path).text() };
  } else {
    if (!values.github) throw new Error(usage);
    const { readLedger, ledgerUrl, pollIntervalMs } = githubSource(values.github, { markdown: values["markdown-ledger"] });
    ledger = { readLedger, ledgerUrl, pollIntervalMs };
  }

  const chatLinks = values["chat-link"]?.map((entry) => {
    const separator = entry.indexOf("=");
    if (separator < 1) throw new Error("Use --chat-link NAME=URL with the exact ledger chat name");
    return claudeChatLink(entry.slice(separator + 1), entry.slice(0, separator));
  });
  const { server, username, password } = await startReader({
    ...ledger,
    workspaceId: values.workspace,
    workstreamId: values.workstream ?? demoId,
    demo: values.demo === true,
    chatLinks,
  });
  console.log(`Dashboard: ${server.url.href}\nUsername: ${username}\nPassword: ${password}`);
}

async function main([command, ...args]: string[]) {
  if (command === "--help" || command === "help") return console.log(usage);
  if (command === "serve") return serve(args);
  if (command === "protected-legacy-serve") return serveProtectedLegacy(args);
  if (command === "hub" && args[0] === "prepare") return prepare(args.slice(1));
  if (command === "hub" && args[0] === "issuer") return issuer(args.slice(1));
  if (command === "hub" && args[0] === "serve") return serveHub(args.slice(1));
  if (command === "hub" && args[0] === "copy") return copy(args.slice(1));
  if (command === "hub" && args[0] && isOwnerCommand(args[0])) return runOwner(args[0], args.slice(1));
  if (args.length !== 1 || !["init", "publish", "read"].includes(command)) throw new Error(usage);
  const body = await Bun.file(args[0]).text();

  switch (command) {
    case "init": process.stdout.write(initializeLedger(body, await Bun.stdin.json())); break;
    case "publish": process.stdout.write(publishLedger(body, await Bun.stdin.json()).body); break;
    case "read": console.log(JSON.stringify(readSnapshot(body), null, 2)); break;
  }
}

if (import.meta.main) {
  try {
    await main(Bun.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Workstream command failed");
    process.exitCode = 1;
  }
}
