import { expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bunChild } from "./fixtures/runtime";

const verifier = "tests/vh-adlc/workstream/verify.ts";
const browser = "tests/vh-adlc/workstream/browser-smoke.mjs";
const packageFile = "plugins/vh-adlc/scripts/workstream/packaged-input.txt";
const launcherMarker = "fixture launcher reached";
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const testRoot = "tests/vh-adlc/workstream";
const packageRoot = "plugins/vh-adlc/scripts/workstream";

function fixture(check: (f: {
  directory: string;
  home: string;
  git: (...args: string[]) => string;
  write: (path: string, value: string) => void;
  verify: (env?: Record<string, string>) => { success: boolean; stdout: Buffer; stderr: Buffer };
}) => void) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "vh-workstream-provenance-"));
  const home = directory + "-home";
  const preload = join(home, "disposable-home.ts");
  const config = join(home, "controlled.toml");
  const env = { PATH: "/usr/bin:/bin", LC_ALL: "C", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(["/usr/bin/git", ...args], { cwd: directory, env, stdout: "pipe", stderr: "pipe" });
    if (!result.success) throw new Error(result.stderr.toString());
    return result.stdout.toString().trim();
  };
  const write = (path: string, value: string) => {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), value);
  };
  const verify = (extraEnv: Record<string, string> = {}) => Bun.spawnSync([process.execPath,
    `--config=${config}`, "--no-env-file", "--no-install", "--preload", preload,
    join(directory, verifier), "/dev/null", join(directory, "captures")], { cwd: directory, env: {
    ...env, WORKSTREAM_VERIFY_TSC: "/dev/null", WORKSTREAM_VERIFY_TYPES: "/dev/null",
    WORKSTREAM_VERIFY_BUN_DECLARATION: "/dev/null", WORKSTREAM_VERIFY_NODE: realpathSync(process.execPath),
    WORKSTREAM_VERIFY_BUN_CONFIG: config, ...extraEnv,
  }, stdout: "pipe", stderr: "pipe" });
  try {
    mkdirSync(home, { mode: 0o700 });
    writeFileSync(config, '[install]\nauto = "disable"\n');
    writeFileSync(preload, `import * as os from "node:os";
import { spyOn } from "bun:test";
spyOn(os, "userInfo").mockReturnValue({ ...os.userInfo(), homedir: ${JSON.stringify(home)} });
`);
    git("init", "--quiet");
    git("config", "user.name", "Workstream verification fixture");
    git("config", "user.email", "fixture@example.invalid");
    write(verifier, "");
    copyFileSync(join(repo, verifier), join(directory, verifier));
    for (const helper of ["fixtures/runtime.ts", "tsconfig.json", "tsconfig.browser.json", "tsconfig.runtime.json", "tsconfig.tests.json"]) {
      const source = join(repo, testRoot, helper);
      if (!existsSync(source)) continue;
      write(`${testRoot}/${helper}`, "");
      copyFileSync(source, join(directory, testRoot, helper));
    }
    write(browser, "// Known browser fixture input\n");
    write(packageFile, "packaged input $Format:%H$\n");
    write("plugins/vh-adlc/scripts/workstream/launch.sh", `printf '%s\\n' '${launcherMarker}' >&2\nexit 23\n`);
    write(".claude-plugin/marketplace.json", "{}\n");
    write(".agents/plugins/marketplace.json", "{}\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "Disposable verifier inputs");
    check({ directory, home, git, write, verify });
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(directory, { recursive: true, force: true });
  }
}

const macTest = process.platform === "darwin" ? test : test.skip;

macTest("an exact verification snapshot uses its own Git repository despite unrelated Git environment state", () => {
  fixture(({ directory, verify }) => {
    const result = verify({ GIT_DIR: join(directory, "unrelated.git"), GIT_WORK_TREE: join(directory, "unrelated") });
    expect(result.stderr.toString()).toContain(launcherMarker);
  });
});

macTest("the temporary marketplace cannot start automatic Git repacking during installation", () => {
  fixture(({ git, write, verify }) => {
    write(`${packageRoot}/launch.sh`, `
if [ "$3" = install ]; then
  auto=$(/usr/bin/git -C "$5" config --local --get gc.auto)
  [ "$auto" = 0 ] || exit 24
  printf '%s\\n' '${launcherMarker}' >&2
  exit 23
fi
`);
    git("add", ".");
    git("commit", "--quiet", "-m", "Marketplace maintenance fixture");
    expect(verify().stderr.toString()).toContain(launcherMarker);
  });
});

macTest("the aggregate rejects a changed original input even when Git status is clean", () => {
  fixture(({ git, write, verify }) => {
    git("update-index", "--assume-unchanged", browser);
    write(browser, "// Changed fixture input\n");
    expect(git("status", "--porcelain")).toBe("");
    const result = verify();
    expect(result.success).toBe(false);
    expect(result.stderr.toString()).toContain(`Original verification input differs from its Git blob: ${browser}`);
    expect(result.stderr.toString()).not.toContain(launcherMarker);
  });
});

for (const attribute of ["export-ignore", "export-subst"]) {
  macTest(`the aggregate rejects ${attribute} changes before running the archived launcher`, () => {
    fixture(({ git, write, verify }) => {
      write(".gitattributes", `${packageFile} ${attribute}\n`);
      git("add", ".gitattributes");
      git("commit", "--quiet", "-m", "Archive transformation fixture");
      expect(git("status", "--porcelain")).toBe("");
      const result = verify();
      expect(result.success).toBe(false);
      expect(result.stderr.toString()).toContain(`Archived marketplace input differs from its Git blob: ${packageFile}`);
      expect(result.stderr.toString()).not.toContain(launcherMarker);
    });
  });
}

macTest("the aggregate invokes the selected physical Node instead of a PATH substitute", () => {
  fixture(({ home, git, write, verify }) => {
    const node = join(home, "selected-node");
    writeFileSync(node, "#!/bin/sh\nprintf '%s\\n' 'selected Node reached' >&2\nexit 23\n", { mode: 0o700 });
    write(`${packageRoot}/launch.sh`, "exit 0\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "Selected Node fixture");
    const result = verify({ WORKSTREAM_VERIFY_NODE: node });
    expect(result.stderr.toString()).toContain("selected Node reached");
  });
});

macTest("aggregate Bun children use the explicit config and ignore checkout preloads and env files", () => {
  fixture(({ home, git, write, verify }) => {
    const node = join(home, "node");
    writeFileSync(node, `#!/bin/sh
if [ "$1" = /dev/null ]; then
  /usr/bin/find "$PWD/${packageRoot}" "$PWD/${testRoot}" -name '*.ts' -type f
fi
`, { mode: 0o700 });
    write(`${packageRoot}/launch.sh`, `if [ "$3" = install ]; then
  selected="$2/versions/$6/scripts/workstream"
  /bin/mkdir -p "$selected"
  /bin/cp "$5/${packageRoot}/"{launch.sh,cli.ts,dashboard.ts} "$selected"
fi
`);
    write(`${packageRoot}/cli.ts`, "export {};\n");
    write(`${packageRoot}/dashboard.ts`, "export {};\n");
    write(`${testRoot}/probe.test.ts`, 'import { test } from "bun:test"; test("aggregate child", () => {});\n');
    write(browser, `console.log("browser child reached", process.env.WORKSTREAM_UNEXPECTED_ENV ?? "clean",
  process.env.WORKSTREAM_INSTALLED_SCRIPTS?.split("/").at(-5));\n`);
    write("bunfig.toml", 'preload = ["./unexpected-preload.ts"]\n[test]\npreload = ["./unexpected-preload.ts"]\n');
    write("unexpected-preload.ts", 'console.log("checkout preload executed");\n');
    write(".env", "WORKSTREAM_UNEXPECTED_ENV=unexpected\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "Controlled startup fixture");
    const result = verify({ PATH: `${home}:/usr/bin:/bin`, WORKSTREAM_VERIFY_NODE: node });
    expect(result.stderr.toString()).not.toContain("Verification command failed");
    expect(result.stdout.toString()).toContain("browser child reached clean claude");
    expect(result.stdout.toString()).toContain("browser child reached clean codex");
    expect(result.stdout.toString()).not.toContain("checkout preload executed");
    expect(result.success).toBe(true);
  });
});

test("the browser driver rejects an unknown mode before importing Playwright", () => {
  const directory = mkdtempSync(join(tmpdir(), "vh-workstream-browser-arguments-"));
  try {
    const playwright = join(directory, "playwright.mjs");
    writeFileSync(playwright, 'throw new Error("fixture Playwright module imported");\n');
    const result = Bun.spawnSync(bunChild(join(repo, browser), playwright, directory, "--mistyped-mode"),
      { stdout: "pipe", stderr: "pipe" });
    expect(result.success).toBe(false);
    expect(result.stderr.toString()).toContain("Unsupported browser verification mode: --mistyped-mode");
    expect(result.stderr.toString()).not.toContain("fixture Playwright module imported");
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("the visual modes validate their fixed fixture inputs before loading Playwright", () => {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "vh-workstream-visual-arguments-"));
  try {
    const playwright = join(directory, "playwright.mjs");
    const input = join(directory, "input.json");
    const reportPath = join(directory, "prepared.jsonl");
    const legacyLedgerPath = join(directory, "ledger.md");
    const expected = "fixture Playwright module imported";
    const wallAt = "2026-11-30T12:00:01.000Z";
    const run = (mode: string, ...args: string[]) => Bun.spawnSync(bunChild(join(repo, browser),
      playwright, directory, mode, ...args), { env: { ...process.env,
      WORKSTREAM_INSTALLED_SCRIPTS: join(repo, packageRoot) }, stdout: "pipe", stderr: "pipe" }).stderr.toString();
    writeFileSync(playwright, `throw new Error(${JSON.stringify(expected)});\n`);
    writeFileSync(reportPath, JSON.stringify({ schemaVersion: 1, command: "prepare", status: "prepared", report: {
      observedAt: "2026-11-30T12:00:00.000Z", questions: [{ id: "fixture", title: "Fixture question" }],
    } }) + "\n");
    writeFileSync(legacyLedgerPath, "## Open decisions\n\n- **Fixture question.**\n");

    for (const mode of ["--hub-visual", "--legacy-visual"]) {
      expect(run(mode)).toContain("Pass an absolute visual fixture input path");
      writeFileSync(input, JSON.stringify({ reportPath, legacyLedgerPath, wallAt, elapsedMs: -1 }));
      const invalid = run(mode, input);
      expect(invalid).toContain("Visual fixture requires a fixed UTC wall clock and nonnegative elapsed milliseconds");
      expect(invalid).not.toContain(expected);
      writeFileSync(input, JSON.stringify({ wallAt, elapsedMs: 0 }));
      expect(run(mode, input)).toContain(mode === "--hub-visual" ? "Visual fixture needs an absolute reportPath"
        : "Visual fixture needs an absolute legacyLedgerPath");
      const missing = join(directory, "absent");
      writeFileSync(input, JSON.stringify({ reportPath: missing, legacyLedgerPath: missing, wallAt, elapsedMs: 0 }));
      expect(run(mode, input)).toContain("Missing visual fixture file");
      writeFileSync(input, JSON.stringify({ reportPath, legacyLedgerPath, wallAt, elapsedMs: 0 }));
      expect(run(mode, input)).toContain(expected);
    }

    writeFileSync(playwright, "export const chromium = {}; export const firefox = {};\n");
    const result = Bun.spawnSync(bunChild(join(repo, browser), playwright, directory, "--legacy-visual", input), {
      env: { ...process.env, WORKSTREAM_INSTALLED_SCRIPTS: directory }, stdout: "pipe", stderr: "pipe",
    });
    expect(result.exitCode).toBe(4);
    expect(JSON.parse(readFileSync(join(directory, "incompatible.json"), "utf8"))).toEqual({ mode: "--legacy-visual",
      reason: "Selected payload has no reader.ts" });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
