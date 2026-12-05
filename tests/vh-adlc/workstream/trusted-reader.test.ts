import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { initializeLedger } from "../../../plugins/vh-adlc/scripts/workstream/ledger";

const macTest = process.platform === "darwin" ? test : test.skip;
const packageRoot = new URL("../../../plugins/vh-adlc/scripts/workstream/", import.meta.url);
const fixture = new URL("../../../docs/internal/prototypes/workstream-page/fixtures/", import.meta.url);

macTest("checkout serve refuses private credentials and sending before opening a listener", () => {
  const cli = new URL("cli.ts", packageRoot).pathname;
  for (const [options, env] of [
    [["--github-token-file", "/private/unreadable"], {}],
    [["--claude-chat", "https://claude.ai/code/cse_Fixture"], {}],
    [[], { VH_ADLC_WORKSTREAM_TOKEN: "synthetic-token-never-echoed" }],
  ] as const) {
    const result = Bun.spawnSync([process.execPath, cli, "serve", "--demo", ...options], {
      env, stdin: "ignore", stdout: "pipe", stderr: "pipe",
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString().trim()).toBe("Use the trusted launcher for private ledgers or sending replies");
    expect(result.stdout.toString()).toBe("");
  }
}, 10_000);

macTest("the protected HTTPS reader keeps credentials scoped and sends only the confirmed bytes via the selected recorder", async () => {
  const { openProtectedLegacyReader } = await import("../../../plugins/vh-adlc/scripts/workstream/trusted-reader");
  const { lockDashboardIssuer, lockLegacySelection, maintainIssuer } = await import("../../../plugins/vh-adlc/scripts/workstream/hub-tls");
  const root = mkdtempSync("/private/tmp/vh-legacy-reader-");
  const settings = join(root, "settings");
  const store = join(settings, "stores-v2", "chosen");
  const profile = join(root, "profile");
  const tokenFile = join(root, "token");
  const token = "synthetic-private-read-token";
  const recorder = join(root, "recorder");
  const recorded = join(profile, "sent");
  const environment = join(profile, "environment");
  const argv = join(profile, "arguments");
  const data = await Bun.file(new URL("initial.json", fixture)).json();
  data.asks[0].channel = "Orchestrator chat";
  const body = initializeLedger(await Bun.file(new URL("ledger.md", fixture)).text(), data);
  const askId = data.asks[0].id;
  const ordinary = ["--github", "fixture/ledger#7", "--workstream", data.workstream.id,
    "--tls-store", "chosen", "--github-token-file", tokenFile];
  const send = [...ordinary, "--claude-executable", recorder, "--claude-profile", profile,
    "--claude-chat", "https://claude.ai/code/cse_Fixture", "--chat-label", "Orchestrator chat", "--no-prior-legacy-sends"];
  const seen: { url: URL; auth: string | null; control: string | null; cache: RequestCache | undefined }[] = [];
  const originalFetch = globalThis.fetch;
  const fetchIssues: typeof fetch = Object.assign(async (value: string | URL | Request, init?: RequestInit) => {
    const url = new URL(value instanceof Request ? value.url : value);
    expect(url.origin + url.pathname).toBe("https://api.github.com/repos/fixture/ledger/issues/7");
    const headers = new Headers(init?.headers);
    seen.push({ url, auth: headers.get("Authorization"), control: headers.get("Cache-Control"), cache: init?.cache });
    return Response.json({ body, number: 7, repository_url: "https://api.github.com/repos/fixture/ledger" });
  }, { preconnect: originalFetch.preconnect });
  globalThis.fetch = fetchIssues;
  const signature = { askId, revision: 1, option: 1 };
  let active: Awaited<ReturnType<typeof openProtectedLegacyReader>> | undefined;
  let selectionChecks = 0;
  const start = (args = ordinary) => openProtectedLegacyReader(settings, root, args, () => { selectionChecks++; });

  async function visit(route: string, extra: string[] = []) {
    const { url, username, password } = active!;
    const requestTimeout = route === "/api/replies" ? "10" : "3";
    const result = Bun.spawn(["/usr/bin/curl", "--disable", "--silent", "--show-error",
      "--max-time", requestTimeout, "--noproxy", "*",
      "--resolve", `${url.hostname}:${url.port}:127.0.0.1`, "--cacert", join(store, "issuer.pem"),
      "--include", "--user", `${username}:${password}`, ...extra, new URL(route, url).href],
      { stdout: "pipe", stderr: "pipe" });
    const [exit, stdout, stderr] = await Promise.all([
      result.exited, new Response(result.stdout).text(), new Response(result.stderr).text(),
    ]);
    expect(exit, stderr).toBe(0);
    const boundary = stdout.indexOf("\r\n\r\n");
    return { status: Number(stdout.match(/^HTTP\/\S+ (\d+)/)?.[1]), body: stdout.slice(boundary + 4) };
  }

  try {
    mkdirSync(store, { mode: 0o700, recursive: true });
    mkdirSync(profile, { mode: 0o700 });
    const switcher = lockLegacySelection(settings, "exclusive");
    try { await expect(start()).rejects.toThrow("The dashboard selection is in use"); }
    finally { switcher.close(); }
    expect(selectionChecks).toBe(0);
    const mode = new Database(join(settings, "legacy-selection.sqlite"));
    try { mode.exec("PRAGMA journal_mode = WAL; CREATE TABLE fixture (id INTEGER)"); }
    finally { mode.close(); }
    await expect(start()).rejects.toThrow("The dashboard selection lock requires a rollback journal");
    expect(selectionChecks).toBe(0);
    const ready = new Database(join(settings, "legacy-selection.sqlite"));
    try { ready.exec("PRAGMA journal_mode = DELETE"); } finally { ready.close(); }
    await expect(start()).rejects.toThrow();
    expect(seen).toHaveLength(0);
    maintainIssuer(store, "init");
    writeFileSync(tokenFile, token + "\n", { mode: 0o600 });
    chmodSync(tokenFile, 0o644);
    await expect(start()).rejects.toThrow();
    chmodSync(tokenFile, 0o600);
    const linkedToken = join(root, "linked-token");
    symlinkSync(tokenFile, linkedToken);
    await expect(start([...ordinary.slice(0, -1), linkedToken])).rejects.toThrow();
    const obsoleteFile = join(store, "dashboard.sqlite");
    writeFileSync(obsoleteFile, "sentinel, not a database", { mode: 0o600 });
    const shared = lockDashboardIssuer(store);
    try { active = await start(); } finally { shared.close(); }
    const readonlyURL = active.url;
    expect(readonlyURL.hostname).toMatch(/^[a-f0-9]{32}\.workstream\.localhost$/);
    await expect(start()).rejects.toThrow("A protected legacy reader is already active");
    expect(() => lockLegacySelection(settings, "exclusive")).toThrow("The dashboard selection is in use");
    expect(() => lockDashboardIssuer(store, "exclusive")).toThrow("The dashboard issuer is already in use");
    expect((await visit("/api/snapshot", ["-H", "Origin: https://unrelated.invalid"])).status).toBe(403);
    expect((await visit("/api/snapshot", ["-H", "Host: unrelated.invalid"])).status).toBe(403);
    expect((await visit("/api/snapshot", ["-H", "Sec-Fetch-Site: cross-site"])).status).toBe(403);
    expect(seen).toHaveLength(0);
    const readonly = await visit("/api/snapshot");
    expect(readonly.status).toBe(200);
    expect(readonly.body).not.toContain(token);
    expect(JSON.parse(readonly.body).replyApprovals).toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ auth: `Bearer ${token}`, control: null });
    expect((await visit("/api/replies", ["-X", "POST"])).status).toBe(405);
    expect(existsSync(join(root, "Library"))).toBe(false);
    await active.close();
    active = undefined;

    writeFileSync(recorder, `#!/bin/bash
set -euo pipefail
/usr/bin/env > "$CLAUDE_CONFIG_DIR/environment"
printf '%s\\n' "$@" > "$CLAUDE_CONFIG_DIR/arguments"
/bin/cat > "$CLAUDE_CONFIG_DIR/sent"
printf '%s\\n' '{"ok":true,"session_id":"cse_Fixture"}'
`, { mode: 0o700 });
    chmodSync(recorder, 0o722);
    await expect(start(send)).rejects.toThrow("Unsafe protected Claude executable");
    chmodSync(recorder, 0o700);
    active = await start(send);
    expect(active.url.origin).not.toBe(readonlyURL.origin);
    const reading = await visit("/api/snapshot");
    expect(reading.status).toBe(200);
    const payload = JSON.parse(reading.body);
    const approvalToken = payload.replyApprovals[askId].tokens[1];
    expect(approvalToken).toMatch(/^[A-Za-z0-9_-]+$/);
    const submit = ["-H", "Content-Type: application/json", "--data", JSON.stringify({ ...signature, approvalToken })];
    expect((await visit("/api/replies", submit)).status).toBe(403);
    expect(existsSync(recorded)).toBe(false);
    expect((await visit("/api/replies", ["-H", `Origin: ${active.url.origin}`, ...submit])).status).toBe(202);
    expect(readFileSync(recorded, "utf8")).toBe("1115 include-harness");
    expect(readFileSync(argv, "utf8").trim().split("\n")).toEqual([
      "-p", "--cloud", "cse_Fixture", "--output-format", "json", "--setting-sources", "user",
    ]);
    const env = readFileSync(environment, "utf8");
    expect(env).toContain(`CLAUDE_CONFIG_DIR=${profile}\n`);
    expect(env).not.toContain(token);
    expect(env).not.toMatch(/VH_ADLC_WORKSTREAM_TOKEN|ANTHROPIC_API_KEY/);
    expect(seen.at(-1)).toMatchObject({ auth: `Bearer ${token}`, control: "no-cache, no-store", cache: "no-store" });
    expect(seen.at(-1)?.url.searchParams.has("_vh_reply")).toBe(true);
    expect(readFileSync(obsoleteFile, "utf8")).toBe("sentinel, not a database");
    const callsBeforeExpiry = seen.length;
    const actualTime = Date.now;
    const expiredTime = actualTime() + 2 * 24 * 60 * 60_000;
    try {
      Date.now = () => expiredTime;
      const stale = await visit("/api/snapshot");
      expect(stale).toEqual({ status: 503, body: "This dashboard certificate has expired. Restart the dashboard and use its new address." });
      expect((await visit("/api/replies", ["-H", `Origin: ${active.url.origin}`, ...submit])).status).toBe(503);
      expect(seen).toHaveLength(callsBeforeExpiry);
      expect(readFileSync(recorded, "utf8")).toBe("1115 include-harness");
    } finally { Date.now = actualTime; }
    await active.close();
    active = undefined;
    const afterShutdown = lockLegacySelection(settings, "exclusive");
    afterShutdown.close();
    const reusedIssuer = lockDashboardIssuer(store, "exclusive");
    reusedIssuer.close();
  } finally {
    await active?.close();
    globalThis.fetch = originalFetch;
    rmSync(root, { force: true, recursive: true });
  }
}, 20_000);
