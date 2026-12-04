import { accessSync, chmodSync, constants, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bunChild } from "./fixtures/runtime";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const [playwright, captures] = Bun.argv.slice(2);
const { WORKSTREAM_VERIFY_TSC: tsc, WORKSTREAM_VERIFY_TYPES: typeRoots, WORKSTREAM_VERIFY_BUN_DECLARATION: bunTypes,
  WORKSTREAM_VERIFY_BUN_CONFIG: bunConfig, WORKSTREAM_VERIFY_NODE: selectedNode } = process.env;
if (![playwright, captures, tsc, typeRoots, bunTypes, bunConfig, selectedNode].every((value) => value && isAbsolute(value))) {
  throw new Error("Pass absolute Playwright and capture paths and set the WORKSTREAM_VERIFY compiler, Node and Bun configuration paths");
}
const node = selectedNode!;
if (realpathSync(node) !== node || !lstatSync(node).isFile()) {
  throw new Error("Workstream verification requires a physical Node executable");
}
accessSync(node, constants.X_OK);
if (process.platform !== "darwin" || process.env.WORKSTREAM_SKIP_FIREFOX === "1") {
  throw new Error("The aggregate verification requires macOS and both browser engines");
}
const runtime = process.execPath;
const temp = mkdtempSync(join(userInfo().homedir, ".vh-hub-verify-"));
const source = join(temp, "marketplace");
const packagePaths = [".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json", "plugins/vh-adlc"];
const workstream = "plugins/vh-adlc/scripts/workstream";
const tests = "tests/vh-adlc/workstream";
type CommandOptions = { cwd?: string; capture?: boolean; input?: Uint8Array; env?: NodeJS.ProcessEnv; showDiagnostics?: boolean };

function run(argv: string[], options: CommandOptions = {}) {
  const result = Bun.spawnSync(argv, { cwd: options.cwd ?? repo, stdin: options.input ? new Blob([Buffer.from(options.input)]) : "ignore",
    stdout: options.capture ? "pipe" : "inherit", stderr: "inherit", env: options.env ?? process.env });
  if (!result.success) {
    if (options.showDiagnostics && result.stdout?.byteLength) process.stderr.write(result.stdout);
    const reason = result.signalCode ?? (result.exitCode === null ? "start failure" : "exit " + result.exitCode);
    throw new Error(`Verification command failed (${reason}): ${argv.slice(0, 3).join(" ")}`);
  }
  return options.capture && result.stdout ? Buffer.from(result.stdout) : Buffer.alloc(0);
}

function verifyTypes() {
  const solution = join(repo, tests, "tsconfig.json");
  const config = JSON.parse(readFileSync(solution, "utf8")) as { references: { path: string }[] };
  const projectFiles = config.references.map(({ path }, index) => {
    const project = join(temp, `tsconfig.${index}.json`);
    writeFileSync(project, JSON.stringify({
      extends: resolve(dirname(solution), path), files: [bunTypes],
      compilerOptions: { types: ["node"], typeRoots: [typeRoots], tsBuildInfoFile: join(temp, `types.${index}.tsbuildinfo`) },
    }));
    return { path: project };
  });
  const configured = join(temp, "tsconfig.json");
  writeFileSync(configured, JSON.stringify({ files: [], references: projectFiles }));
  const included = new Set(run([node, tsc!, "--build", configured, "--noEmit", "--listFiles"],
    { capture: true, showDiagnostics: true }).toString().trimEnd().split("\n"));
  const sources = [...new Bun.Glob(workstream + "/*.ts").scanSync(repo),
    ...new Bun.Glob(tests + "/**/*.ts").scanSync(repo)];
  for (const path of sources) {
    if (!included.has(join(repo, path))) throw new Error("TypeScript solution did not check: " + path);
  }
}

function git(cwd: string, args: string[], input?: Uint8Array) {
  return run(["/usr/bin/git", "--no-replace-objects", "-c", "core.hooksPath=/dev/null", ...args], { cwd, input,
    capture: true, env: { HOME: userInfo().homedir, PATH: "/usr/bin:/bin", LC_ALL: "C",
      GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
}

function filesIn(root: string, ignoreGit: boolean) {
  const files = new Set<string>();
  function visit(directory: string) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      if (ignoreGit && !directory && entry.name === ".git") continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.add(path);
      else throw new Error("Verification input is not a physical file or directory: " + path);
    }
  }
  visit("");
  return files;
}

function verifyFiles(root: string, tree: Buffer, description: string, ignoreGit = false) {
  const entries = tree.toString().split("\0").filter(Boolean).map((record) => {
    const split = record.indexOf("\t");
    const [mode, type, object] = record.slice(0, split).split(" ");
    const path = record.slice(split + 1);
    if (split < 0 || !["100644", "100755"].includes(mode) || type !== "blob" || /[\r\n]/.test(path)) {
      throw new Error(description + " has an unsupported Git entry: " + path);
    }
    return { mode, object, path };
  });
  if (!entries.length) throw new Error(description + " has no Git entries");
  const files = filesIn(root, ignoreGit);
  for (const { path, mode } of entries) {
    if (!files.delete(path) || Boolean(lstatSync(join(root, path)).mode & 0o100) !== (mode === "100755")) {
      throw new Error(`${description} differs from its Git blob: ${path}`);
    }
  }
  const [unexpected] = files;
  if (unexpected !== undefined) throw new Error(description + " is not in the selected Git tree: " + unexpected);
  const paths = Buffer.from(entries.map(({ path }) => path + "\n").join(""));
  const hashes = git(root, ["hash-object", "--no-filters", "--stdin-paths"], paths).toString().trimEnd().split("\n");
  for (const [index, { object, path }] of entries.entries()) {
    if (hashes[index] !== object) throw new Error(`${description} differs from its Git blob: ${path}`);
  }
}

try {
  const sha = git(repo, ["rev-parse", "--verify", "HEAD"]).toString().trim();
  if (git(repo, ["status", "--porcelain", "--untracked-files=all"]).length) {
    throw new Error("Commit the selected package and verification files before verifying the installed snapshot");
  }
  verifyFiles(repo, git(repo, ["ls-tree", "-r", "-z", "--full-tree", sha]), "Original verification input", true);
  mkdirSync(source, { mode: 0o700 });
  const packageTree = git(repo, ["ls-tree", "-r", "-z", "--full-tree", sha, "--", ...packagePaths]);
  run(["/usr/bin/tar", "-xf", "-"], { cwd: source, input: git(repo, ["archive", "--format=tar", sha, ...packagePaths]) });
  verifyFiles(source, packageTree, "Archived marketplace input");
  const sourceGit = (...args: string[]) => git(source, args);
  sourceGit("init", "--quiet");
  // Keep the synthetic Git tree stable while both installers inspect it.
  sourceGit("config", "--local", "gc.auto", "0");
  sourceGit("add", "--", ...packagePaths);
  if (!sourceGit("ls-tree", "-r", "-z", "--full-tree", sourceGit("write-tree").toString().trim()).equals(packageTree)) {
    throw new Error("Synthetic marketplace staging differs from the original candidate Git blobs");
  }
  sourceGit("-c", "user.name=Workstream verification", "-c", "user.email=fixture@example.invalid",
    "commit", "-m", "Exact package fixture from " + sha);
  const fixtureSha = sourceGit("rev-parse", "HEAD").toString().trim();
  const installedScripts = new Map<string, string>();

  for (const host of ["claude", "codex"]) {
    const installed = join(temp, host);
    const launch = (...args: string[]) => run(["/bin/bash", "-p", join(source, workstream, "launch.sh"),
      "--fixture", installed, ...args]);
    launch("install", host, source, fixtureSha, runtime);
    launch("exec", "--help");
    installedScripts.set(host, join(installed, "versions", fixtureSha, "scripts/workstream"));
  }
  verifyTypes();
  for (const script of new Bun.Glob(tests + "/**/*.mjs").scanSync(repo)) run([node, "--check", join(repo, script)]);
  run(bunChild("test", tests));
  for (const [catalog, selected] of installedScripts) {
    run(["/bin/bash", "-n", join(selected, "launch.sh")]);
    run(bunChild("build", join(selected, "cli.ts"), "--target=bun", "--outfile", join(temp, catalog + "-cli-bundle.js")));
    run(bunChild("build", join(selected, "dashboard.ts"), "--target=browser", "--outfile", join(temp, catalog + "-dashboard-bundle.js")));
    run(bunChild(join(repo, tests, "browser-smoke.mjs"), playwright, join(captures!, catalog), "--hub"),
      { env: { ...process.env, WORKSTREAM_INSTALLED_SCRIPTS: selected } });
  }
  console.log("Verified private Mac dashboard package from " + sha);
} finally {
  chmodSync(temp, 0o700);
  Bun.spawnSync(["/bin/chmod", "-R", "u+rwX", temp], { stdout: "ignore", stderr: "ignore" });
  rmSync(temp, { recursive: true, force: true });
}
