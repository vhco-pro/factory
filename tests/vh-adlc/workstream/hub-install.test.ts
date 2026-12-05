import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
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
