import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bunChild } from "./fixtures/runtime";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const launcher = join(repo, "plugins/vh-adlc/scripts/workstream/launch.sh");

function fixture() {
  const root = mkdtempSync(join(userInfo().homedir, ".vh-hub-install-"));
  const upstream = join(root, "upstream");
  const install = join(root, "installed");
  mkdirSync(upstream, { mode: 0o700 });
  const git = (...args: string[]) => {
    const run = Bun.spawnSync(["/usr/bin/git", "-c", "maintenance.auto=false", "-c", "gc.auto=0", "-C", upstream, ...args], {
      stdout: "pipe", stderr: "pipe",
      env: { HOME: root, PATH: "/usr/bin:/bin", LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    });
    if (run.exitCode) throw new Error(run.stderr.toString());
    return run.stdout.toString().trim();
  };
  git("init");
  git("config", "user.name", "Workstream fixture");
  git("config", "user.email", "fixture@example.invalid");
  const payload = join(upstream, "plugins/vh-adlc");
  mkdirSync(join(upstream, "plugins"), { mode: 0o700 });
  cpSync(join(repo, "plugins/vh-adlc"), payload, { recursive: true });
  for (const kind of [".claude-plugin", ".agents/plugins"]) {
    mkdirSync(join(upstream, kind), { recursive: true, mode: 0o700 });
    writeFileSync(join(upstream, kind, "marketplace.json"), JSON.stringify({
      plugins: [{ name: "vh-adlc", source: kind === ".claude-plugin"
        ? "./plugins/vh-adlc" : { source: "local", path: "./plugins/vh-adlc" } }],
    }), { mode: 0o600 });
  }
  const marker = join(payload, "fixture-version");
  const commit = (name: string) => {
    writeFileSync(marker, name, { mode: 0o600 });
    git("add", ".");
    git("commit", "-m", name);
    return git("rev-parse", "HEAD");
  };
  const launch = (...args: string[]) => Bun.spawnSync(["/bin/bash", "-p", launcher, "--fixture", install, ...args], {
    stdout: "pipe", stderr: "pipe", env: { PATH: "/usr/bin:/bin", LANG: "C" },
  });
  const select = (kind: string, revision: string) => launch("install", kind, upstream, revision, process.execPath);
  const markerAt = (revision: string) => join(install, "versions", revision, "fixture-version");
  const cleanup = () => {
    const writable = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const child = join(dir, entry.name);
        chmodSync(child, 0o700);
        writable(child);
      }
    };
    writable(root);
    rmSync(root, { force: true, recursive: true });
  };
  return { root, upstream, install, marker, markerAt, commit, git, launch, select, cleanup };
}

const macTest = process.platform === "darwin" ? test : test.skip;

macTest("a sealed payload sees the DirectoryService account home without inheriting runtime settings", () => {
  const f = fixture();
  try {
    const account = Bun.spawnSync(["/usr/bin/dscacheutil", "-q", "user", "-a", "uid", String(process.getuid!())],
      { stdout: "pipe", stderr: "pipe" });
    const expectedHome = /^dir: (\/[^\n]+)$/m.exec(account.stdout.toString())?.[1];
    expect(account.exitCode, account.stderr.toString()).toBe(0);
    if (!expectedHome) throw new Error("Cannot locate the current macOS account home for the fixture");
    const packageRoot = join(f.upstream, "plugins/vh-adlc");
    writeFileSync(join(packageRoot, "scripts/workstream/cli.ts"), `import { userInfo } from "node:os";
import { defaultSettingsDir } from "./hub-server";
console.log(JSON.stringify({ home: userInfo().homedir, settings: defaultSettingsDir(),
  callerProfile: process.env.CLAUDE_CONFIG_DIR ?? null, dotenv: process.env.DASHBOARD_FIXTURE_DOTENV ?? null }));
`);
    writeFileSync(join(packageRoot, "bunfig.toml"), 'preload = ["./unexpected-preload.ts"]\n');
    writeFileSync(join(packageRoot, "unexpected-preload.ts"), 'throw new Error("An untrusted preload ran")\n');
    writeFileSync(join(packageRoot, ".env"), "DASHBOARD_FIXTURE_DOTENV=loaded\n");
    const revision = f.commit("installed owner directory lookup");
    const installed = f.select("codex", revision);
    expect(installed.exitCode, installed.stderr.toString()).toBe(0);
    const result = Bun.spawnSync(["/bin/bash", "-p", join(f.install, "launch.sh"), "--fixture", f.install, "exec", "help"],
      { cwd: f.root, env: { HOME: f.root, PATH: "/usr/bin:/bin", CLAUDE_CONFIG_DIR: join(f.root, "caller-profile") },
        stdout: "pipe", stderr: "pipe" });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(JSON.parse(result.stdout.toString())).toEqual({ home: expectedHome,
      settings: join(expectedHome, ".vh-adlc-dashboard"), callerProfile: null, dotenv: null });
  } finally { f.cleanup(); }
}, 20_000);

macTest("a verified upgrade replaces the persistent launcher before activating a protected reader payload", () => {
  const f = fixture();
  try {
    const relative = "plugins/vh-adlc/scripts/workstream";
    const bootstrap = join(f.upstream, relative, "launch.sh");
    const capability = join(f.upstream, relative, "legacy-serve-v1");
    const currentLauncher = readFileSync(launcher, "utf8");
    const earlierLauncher = currentLauncher.replace("set -euo pipefail\n", `set -euo pipefail
if [[ "$*" = *"exec serve"* ]]; then
  printf '%s\\n' "The earlier launcher cannot start a protected reader." >&2
  exit 1
fi
`);
    writeFileSync(bootstrap, earlierLauncher);
    rmSync(capability, { force: true });
    const earlier = f.commit("predecessor");
    const initial = f.select("claude", earlier);
    expect(initial.exitCode, initial.stderr.toString()).toBe(0);
    const persistent = join(f.install, "launch.sh");
    const selectCurrent = join(f.install, "current");
    const exec = (...args: string[]) => Bun.spawnSync(["/bin/bash", "-p", persistent, "--fixture", f.install, ...args],
      { stdout: "pipe", stderr: "pipe" });
    expect(readFileSync(persistent, "utf8")).toBe(earlierLauncher);
    expect(exec("exec", "serve").stderr.toString()).toContain("The earlier launcher cannot start");

    writeFileSync(bootstrap, currentLauncher);
    writeFileSync(capability, "vh-adlc-protected-legacy-v1\n");
    const ready = f.commit("protected reader");
    const lockPath = join(f.install, "legacy-selection.sqlite");
    if (!existsSync(lockPath)) writeFileSync(lockPath, "", { mode: 0o600, flag: "wx" });
    const reader = new Database(lockPath);
    try {
      reader.exec("BEGIN; SELECT name FROM sqlite_schema LIMIT 1");
      const blocked = f.select("codex", ready);
      expect(blocked.exitCode).toBe(1);
      expect(blocked.stderr.toString()).toContain("Stop the protected reader");
      expect(readFileSync(selectCurrent, "utf8")).toBe(earlier + "\n");
      expect(readFileSync(persistent, "utf8")).toBe(earlierLauncher);
      expect(existsSync(f.markerAt(ready))).toBe(false);
    } finally { reader.close(); }

    const wal = new Database(lockPath);
    try { wal.exec("PRAGMA journal_mode = WAL; CREATE TABLE fixture (id INTEGER)"); }
    finally { wal.close(); }
    const unsafe = f.select("codex", ready);
    expect(unsafe.exitCode).toBe(1);
    expect(unsafe.stderr.toString()).toContain("The dashboard selection lock requires a rollback journal");
    expect(readFileSync(selectCurrent, "utf8")).toBe(earlier + "\n");
    expect(existsSync(f.markerAt(ready))).toBe(false);
    const repaired = new Database(lockPath);
    try { repaired.exec("PRAGMA journal_mode = DELETE"); } finally { repaired.close(); }

    const installed = f.select("codex", ready);
    expect(installed.exitCode, installed.stderr.toString()).toBe(0);
    expect(readFileSync(persistent, "utf8")).toBe(currentLauncher);
    expect(readFileSync(selectCurrent, "utf8")).toBe(ready + "\n");
    expect(exec("exec", "serve").stderr.toString()).toContain("Run the protected reader fixture through the local verifier");

    const rollback = exec("select", earlier);
    expect(rollback.exitCode, rollback.stderr.toString()).toBe(0);
    expect(readFileSync(persistent, "utf8")).toBe(currentLauncher);
    expect(readFileSync(selectCurrent, "utf8")).toBe(earlier + "\n");
    expect(exec("exec", "help").exitCode).toBe(0);
    expect(exec("exec", "serve").stderr.toString()).toContain("does not support the protected legacy reader");
  } finally { f.cleanup(); }
}, 35_000);

macTest("the launcher requires an exact SHA and one newline in its active selection", () => {
  const f = fixture();
  try {
    const revision = f.commit("active selection");
    const installed = f.select("codex", revision);
    expect(installed.exitCode, installed.stderr.toString()).toBe(0);
    expect(f.launch("exec", "help").exitCode).toBe(0);
    const current = join(f.install, "current");
    for (const invalid of [revision + "\ntrailing", revision, revision + "\r\n", revision + "\n\n"]) {
      writeFileSync(current, invalid);
      const refusal = f.launch("exec", "help");
      expect(refusal.exitCode).toBe(1);
      expect(refusal.stderr.toString()).toContain("Invalid active package selection");
    }
  } finally { f.cleanup(); }
}, 15_000);

macTest("the sealed launcher prepares a fresh fixture seed without reading stdin or caller configuration", async () => {
  const f = fixture();
  try {
    const revision = f.commit("seed");
    const installed = f.select("codex", revision);
    expect(installed.exitCode, installed.stderr.toString()).toBe(0);
    const marker = join(f.root, "caller-preload-ran");
    writeFileSync(join(f.root, "bunfig.toml"), 'preload = ["./caller.ts"]\n');
    writeFileSync(join(f.root, "caller.ts"), "await Bun.write(" + JSON.stringify(marker) + ", 'ran');\n");
    writeFileSync(join(f.root, ".env"), "UNTRUSTED_FIXTURE=true\n");
    const args = ["/bin/bash", "-p", join(f.install, "launch.sh"), "--fixture", f.install,
      "exec", "hub", "prepare", "--fixture-seed"];
    const before = Date.now();
    const child = Bun.spawn(args, { cwd: f.root, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    const deadline = setTimeout(() => child.kill(), 3000);
    try {
      const [exit, stdout, stderr] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
      ]);
      expect(exit, stderr).toBe(0);
      expect(stderr).toBe("");
      expect(stdout.trim().split("\n")).toHaveLength(1);
      const result = JSON.parse(stdout);
      expect(result).toMatchObject({ schemaVersion: 1, command: "prepare", status: "prepared", report: {
        workspaceId: "local", workstreamId: "mac", source: "Mac workstream",
        questions: [{ id: "fixture-question", title: "Ship the fixture?" }],
      } });
      expect(Date.parse(result.report.observedAt)).toBeGreaterThanOrEqual(before);
      expect(Date.parse(result.report.observedAt)).toBeLessThanOrEqual(Date.now());
    } finally { clearTimeout(deadline); }
    for (const extra of [["--bundle"], ["--config", join(f.root, "config")], ["--markdown"], ["--markdown-observations"],
      ["--requested"], ["--workspace", "other"]]) {
      const refused = Bun.spawnSync([...args, ...extra], { cwd: f.root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      expect(refused.exitCode).toBe(2);
      expect(JSON.parse(refused.stdout.toString())).toEqual({
        schemaVersion: 1, command: "prepare", status: "refused", reason: "invalid_report",
      });
    }
    expect(existsSync(marker)).toBe(false);
  } finally { f.cleanup(); }
}, 35_000);

macTest("both marketplaces select a complete exact revision and rollback retains both versions", () => {
  const f = fixture();
  try {
    const first = f.commit("first");
    const second = f.commit("second");
    writeFileSync(f.marker, "dirty checkout");
    const initial = f.select("claude", first);
    expect(initial.exitCode, initial.stderr.toString()).toBe(0);
    expect(readFileSync(f.markerAt(first), "utf8")).toBe("first");
    expect(readFileSync(join(f.install, "current"), "utf8").trim()).toBe(first);
    const update = f.select("codex", second);
    expect(update.exitCode, update.stderr.toString()).toBe(0);
    expect(readFileSync(f.markerAt(second), "utf8")).toBe("second");
    const help = f.launch("exec", "--help").stdout.toString();
    expect(help).toContain("hub serve --workspace ID --workstream ID --source LABEL --store NAME");
    const cli = join(repo, "plugins/vh-adlc/scripts/workstream/cli.ts");
    for (const options of [[], ["--store", "../other"], ["--store", "old\n"]]) {
      const refused = Bun.spawnSync(bunChild(cli, "hub", "serve", "--workspace", "local",
        "--workstream", "mac", "--source", "Fixture", ...options), { stdout: "pipe", stderr: "pipe" });
      expect(refused.exitCode).not.toBe(0);
      expect(refused.stderr.toString()).toContain("Use --store with a dashboard store name");
    }
    expect(f.launch("select", first).exitCode).toBe(0);
    expect(readFileSync(join(f.install, "current"), "utf8").trim()).toBe(first);
    expect(readFileSync(f.markerAt(second), "utf8")).toBe("second");
  } finally { f.cleanup(); }
}, 35_000);

const matchedPredecessor = process.env.WORKSTREAM_MATCHED_PREDECESSOR;
test.skipIf(process.platform !== "darwin" || matchedPredecessor === undefined)(
  "exact installed versions reopen their matched populated dashboard stores",
  async () => {
    const gitSnapshot = (...args: string[]) => {
      const result = Bun.spawnSync(["/usr/bin/git", "--no-replace-objects", "-C", repo, ...args], {
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
        stdout: "pipe", stderr: "pipe",
      });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      return result.stdout;
    };
    const previous = matchedPredecessor!;
    const candidate = gitSnapshot("rev-parse", "--verify", "HEAD").toString().trim();
    for (const revision of [previous, candidate]) {
      expect(revision).toMatch(/^[a-f0-9]{40}$/);
      expect(gitSnapshot("cat-file", "-t", revision).toString().trim()).toBe("commit");
    }
    expect(previous).not.toBe(candidate);
    const declaredLauncher = gitSnapshot("show", candidate + ":plugins/vh-adlc/scripts/workstream/launch.sh");
    expect(readFileSync(launcher).equals(declaredLauncher)).toBe(true);

    const f = fixture();
    const persistent = join(f.install, "launch.sh");
    const scope = "/api/v1/local/mac/";
    const binding = { workspaceId: "local", workstreamId: "mac", source: "Matched installed stores" };
    const selected = (revision: string) => expect(readFileSync(join(f.install, "current"), "utf8")).toBe(revision + "\n");
    const execute = (args: string[], input?: string) => {
      const run = Bun.spawnSync(["/bin/bash", "-p", persistent, "--fixture", f.install, ...args], {
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, stdin: input === undefined ? "ignore" : new Blob([input]),
        stdout: "pipe", stderr: "pipe",
      });
      expect(run.exitCode, run.stderr.toString()).toBe(0);
      return run.stdout.toString();
    };
    const scripts = (revision: string) => join(f.install, "versions", revision, "scripts/workstream");
    const digest = (body: string) => createHash("sha256").update(body).digest("hex");
    async function open(revision: string, directory: string) {
      selected(revision);
      execute(["exec", "help"]);
      const { startHub } = await import(join(scripts(revision), "hub-server.ts")) as typeof import("../../../plugins/vh-adlc/scripts/workstream/hub-server");
      const hub = await startHub({ ...binding, stateDir: directory, settingsDir: f.install });
      const owner = async (path: string, input?: object) => {
        const response = await fetch("http://workstream-admin.localhost" + scope + path, { unix: hub.socket,
          headers: { authorization: "Bearer " + hub.adminSecret, "content-type": "application/json" },
          ...(input ? { method: "POST", body: JSON.stringify({ schemaVersion: 1, ...input }) } : {}),
        });
        expect(response.status, path).toBe(200);
        return response.text();
      };
      const view = async () => {
        const curl = Bun.spawn(["/usr/bin/curl", "--disable", "--noproxy", "*", "--silent", "--show-error", "--fail", "--max-time", "5",
          "--resolve", hub.url.host + ":127.0.0.1", "--cacert", join(directory, "issuer.pem"), "--config", "-",
          new URL(scope + "view", hub.url).href], {
          stdin: new Blob(['header = "Authorization: Basic ' + btoa("owner:" + hub.browserSecret) + '"\n']),
          stdout: "pipe", stderr: "pipe", env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
        });
        const [exit, stdout, stderr] = await Promise.all([curl.exited, new Response(curl.stdout).text(), new Response(curl.stderr).text()]);
        expect(exit, stderr).toBe(0);
        return JSON.parse(stdout);
      };
      return { owner, view, close: hub.close };
    }
    async function populate(revision: string, directory: string, title: string) {
      const hub = await open(revision, directory);
      try {
        expect((await hub.view()).state).toBe("empty");
        const meta = JSON.parse(await hub.owner("meta"));
        const grant = JSON.parse(await hub.owner("activate", { storeId: meta.storeId, grantGeneration: meta.grantGeneration }));
        const observedAt = new Date().toISOString();
        const selectors = { storeId: grant.storeId, grantId: grant.grantId, baseRevision: 0, observedAt };
        const { attemptId } = JSON.parse(await hub.owner("attempt", selectors));
        const report = { schemaVersion: 1, ...binding, observedAt, historyCoverage: "unknown", sessions: [], decisions: [],
          deliveries: [], questions: [{ id: "stored-question", sessionId: null, title, reason: "Read this exact report", options: [] }] };
        const prepared = execute(["exec", "hub", "prepare"], JSON.stringify(report));
        const eventId = crypto.randomUUID();
        const receipt = await hub.owner("publish", { ...selectors, attemptId, eventId, prepared });
        const fresh = await hub.view();
        expect(fresh.state).toBe("fresh");
        expect(fresh.report).toEqual(JSON.parse(prepared).report);
        const receiptPath = "receipt?" + new URLSearchParams({ storeId: grant.storeId, grantId: grant.grantId, eventId });
        expect(await hub.owner(receiptPath)).toBe(receipt);
        return { receipt, receiptPath, report: fresh.report, storeId: grant.storeId };
      } finally { hub.close(); }
    }
    try {
      f.git("-c", "protocol.allow=never", "-c", "protocol.file.allow=always",
        "fetch", "--quiet", "--depth=1", "--no-tags", repo, previous, candidate);
      for (const revision of [previous, candidate]) {
        const install = f.select("codex", revision);
        expect(install.exitCode, install.stderr.toString()).toBe(0);
        selected(revision);
      }
      const { maintainIssuer } = await import(join(scripts(candidate), "hub-tls.ts")) as typeof import("../../../plugins/vh-adlc/scripts/workstream/hub-tls");
      const earlierStore = f.install;
      const currentStore = join(f.install, "stores-v2", "matched");
      mkdirSync(currentStore, { recursive: true, mode: 0o700 });
      maintainIssuer(earlierStore, "init");
      maintainIssuer(currentStore, "init");

      execute(["select", previous]);
      const earlier = await populate(previous, earlierStore, "Preceding installed report");
      execute(["select", candidate]);
      const current = await populate(candidate, currentStore, "Current installed report");
      expect(earlier.storeId).not.toBe(current.storeId);

      const reopened = [];
      for (const [revision, directory, original] of [[previous, earlierStore, earlier], [candidate, currentStore, current]] as const) {
        execute(["select", revision]);
        const hub = await open(revision, directory);
        try {
          const stale = await hub.view();
          expect(stale).toMatchObject({ state: "stale", revision: 1, storeId: original.storeId });
          expect(stale.report).toEqual(original.report);
          const receipt = await hub.owner(original.receiptPath);
          expect(receipt).toBe(original.receipt);
          reopened.push({ revision, reportSha256: digest(JSON.stringify(stale.report)), receiptSha256: digest(receipt) });
        } finally { hub.close(); }
      }
      console.log(JSON.stringify({ result: "verified", candidate, previous, reopened }));
    } finally { f.cleanup(); }
  },
  35_000,
);

macTest("incomplete updates and unprotected, symlinked or tampered inputs refuse without changing selection", () => {
  const f = fixture();
  try {
    const first = f.commit("first");
    const initial = f.select("claude", first);
    expect(initial.exitCode, initial.stderr.toString()).toBe(0);
    const stage = join(f.install, "versions", ".install-interrupted");
    mkdirSync(stage, { mode: 0o700 });
    writeFileSync(join(stage, "fixture-version"), "unfinished", { mode: 0o600 });
    expect(f.launch("exec", "--help").exitCode).toBe(0);
    expect(f.launch("select", first.slice(0, -1) + (first.endsWith("0") ? "1" : "0")).exitCode).not.toBe(0);
    chmodSync(f.upstream, 0o777);
    expect(f.select("claude", first).exitCode).not.toBe(0);
    chmodSync(f.upstream, 0o700);
    rmSync(f.marker);
    symlinkSync("scripts/workstream/cli.ts", f.marker);
    f.git("add", ".");
    f.git("commit", "-m", "Untrusted entry");
    expect(f.select("claude", f.git("rev-parse", "HEAD")).exitCode).not.toBe(0);
    expect(readFileSync(join(f.install, "current"), "utf8").trim()).toBe(first);
    const marker = f.markerAt(first);
    chmodSync(marker, 0o600);
    writeFileSync(marker, "tampered installed bytes");
    chmodSync(marker, 0o400);
    expect(f.launch("exec", "--help").exitCode).not.toBe(0);
  } finally { f.cleanup(); }
}, 35_000);
