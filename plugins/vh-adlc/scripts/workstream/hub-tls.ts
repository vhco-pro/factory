import { Database } from "bun:sqlite";
import { createHash, createPrivateKey, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { chmodSync, closeSync, constants, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync,
  rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { advanceEffectiveClock, macContinuousClock } from "./hub-clock";
import { checkHubDirectory, checkHubEntry } from "./hub-transfer";

function acquireLock(path: string, mode: "shared" | "exclusive", busyMessage: string, requireRollbackJournal = false) {
  for (const suffix of ["-journal", "-wal", "-shm"]) checkHubEntry(path + suffix, "file", true);
  if (!checkHubEntry(path, "file", true)) {
    try { writeFileSync(path, "", { mode: 0o600, flag: "wx" }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  checkHubEntry(path, "file");
  const lock = new Database(path);
  try {
    lock.exec("PRAGMA busy_timeout = 0");
    if (requireRollbackJournal && lock.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()?.journal_mode !== "delete") {
      throw new Error("The dashboard selection lock requires a rollback journal");
    }
    if (mode === "exclusive") lock.exec("BEGIN EXCLUSIVE");
    else lock.exec("BEGIN; SELECT name FROM sqlite_schema LIMIT 1");
    return lock;
  } catch (error) {
    lock.close();
    if (/locked|busy/i.test((error as Error).message)) throw new Error(busyMessage);
    throw error;
  }
}

export function acquireDashboardInstance(settingsDir: string) {
  return acquireLock(join(settingsDir, "instance.sqlite"), "exclusive", "A dashboard hub is already active");
}

export function lockLegacySelection(settingsDir: string, mode: "shared" | "exclusive" = "shared") {
  checkHubDirectory(settingsDir);
  return acquireLock(join(settingsDir, "legacy-selection.sqlite"), mode, "The dashboard selection is in use", true);
}

export function acquireLegacyReader(settingsDir: string) {
  return acquireLock(join(settingsDir, "legacy-reader.sqlite"), "exclusive", "A protected legacy reader is already active");
}

export function lockDashboardIssuer(stateDir: string, mode: "shared" | "exclusive" = "shared") {
  checkHubDirectory(stateDir);
  return acquireLock(join(stateDir, "issuer-use.sqlite"), mode, "The dashboard issuer is already in use");
}

function openssl(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync(["/usr/bin/openssl", ...args], { stdout: "pipe", stderr: "pipe",
    cwd, env: { PATH: "/usr/bin:/bin", LANG: "C", OPENSSL_CONF: "/etc/ssl/openssl.cnf" } });
  if (result.exitCode) throw new Error("Unable to issue the per-run dashboard certificate");
}

function certificateTime(time: number) {
  const date = new Date(time).toISOString().slice(0, 19).replace(/[-T:]/g, "");
  return (time < Date.UTC(2050, 0, 1) ? date.slice(2) : date) + "Z";
}

export function issueDashboardLeaf(stateDir: string, hostname: string) {
  verifyReadyIssuer(stateDir);
  const issuerPath = join(stateDir, "issuer.pem");
  const issuerKeyPath = join(stateDir, "issuer-key.pem");
  checkHubEntry(issuerPath, "file");
  checkHubEntry(issuerKeyPath, "file");
  const issuer = new X509Certificate(readFileSync(issuerPath));
  if (!issuer.ca || !issuer.checkPrivateKey(createPrivateKey(readFileSync(issuerKeyPath)))) {
    throw new Error("The dashboard issuer certificate and key do not match");
  }
  const issuerStart = Date.parse(issuer.validFrom);
  const issuerEnd = Date.parse(issuer.validTo);
  const now = Date.now();
  if (issuerStart > now || issuerEnd <= now) {
    throw new Error("The dashboard issuer is outside its validity interval");
  }
  const stage = mkdtempSync(join(stateDir, ".leaf-"));
  try {
    const req = join(stage, "request.pem");
    const keyPath = join(stage, "key.pem");
    const certPath = join(stage, "cert.pem");
    const extensions = join(stage, "extensions.cnf");
    const config = join(stage, "signer.cnf");
    writeFileSync(join(stage, "index"), "", { mode: 0o600, flag: "wx" });
    writeFileSync(join(stage, "serial"), randomBytes(16).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
    writeFileSync(config, `[ca]
default_ca=signer
[signer]
database=index
new_certs_dir=.
serial=serial
default_md=sha256
policy=leaf_name
[leaf_name]
commonName=supplied
`, { mode: 0o600, flag: "wx" });
    writeFileSync(extensions, `basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:${hostname}
`, { mode: 0o600, flag: "wx" });
    openssl(stage, "req", "-new", "-nodes", "-newkey", "rsa:2048", "-keyout", keyPath, "-out", req,
      "-subj", "/CN=" + hostname);
    const issuedAt = Date.now();
    const expiresAt = Math.min(issuedAt + 24 * 60 * 60_000, issuerEnd);
    if (expiresAt <= issuedAt) throw new Error("The dashboard issuer is outside its validity interval");
    openssl(stage, "ca", "-batch", "-notext", "-config", config, "-in", req, "-cert", issuerPath,
      "-keyfile", issuerKeyPath, "-out", certPath, "-enddate", certificateTime(expiresAt), "-extfile", extensions);
    const key = readFileSync(keyPath);
    const cert = readFileSync(certPath);
    const leaf = new X509Certificate(cert);
    const leafStart = Date.parse(leaf.validFrom);
    const leafEnd = Date.parse(leaf.validTo);
    const checkedAt = Date.now();
    if (!leaf.checkHost(hostname, { subject: "never", wildcards: false }) || !leaf.checkIssued(issuer) ||
        !leaf.verify(issuer.publicKey) || !leaf.checkPrivateKey(createPrivateKey(key)) ||
        !(leafStart >= issuerStart && leafStart <= checkedAt && leafEnd > checkedAt && leafEnd <= expiresAt)) {
      throw new Error("The per-run certificate did not verify");
    }
    const continuousClock = macContinuousClock();
    let effective = { wallMs: checkedAt, continuousMs: continuousClock().continuousMs };
    return {
      tls: { key, cert },
      certificateExpired() {
        // Existing and resumed TLS sessions can outlive the certificate.
        effective = advanceEffectiveClock(effective, { wallMs: Date.now(), continuousMs: continuousClock().continuousMs });
        return effective.wallMs >= leafEnd;
      },
    };
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

const operationName = ".issuer-operation";
const pairFiles = ["issuer.pem", "issuer-key.pem"] as const;
type PairDigests = { certificate: string; key: string };
type PairSide = "previous" | "replacement";
type IssuerOperation = {
  device: number;
  inode: number;
  state: "renewing" | "restoring" | "complete";
  selected: PairSide;
  previous: PairDigests;
  replacement: PairDigests;
};
export type IssuerAction = "init" | "renew" | "restore-previous";
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

function flush(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); }
  finally { closeSync(fd); }
}

function atomicIssuerFile(directory: string, name: string, bytes: Uint8Array) {
  const pending = join(directory, ".issuer-write-" + randomUUID());
  try {
    writeFileSync(pending, bytes, { mode: 0o600, flag: "wx" });
    flush(pending);
    renameSync(pending, join(directory, name));
    flush(directory);
  } finally { rmSync(pending, { force: true }); }
}

function issuerPair(directory: string, expected?: PairDigests) {
  checkHubDirectory(directory);
  const [certificate, key] = pairFiles.map((name) => {
    const path = join(directory, name);
    checkHubEntry(path, "file");
    return readFileSync(path);
  });
  const digests = { certificate: sha256(certificate), key: sha256(key) };
  if (expected && (expected.certificate !== digests.certificate || expected.key !== digests.key)) {
    throw new Error("The staged dashboard issuer did not match its operation record");
  }
  const issuer = new X509Certificate(certificate);
  if (!issuer.ca || !issuer.checkPrivateKey(createPrivateKey(key))) {
    throw new Error("The dashboard issuer certificate and key do not match");
  }
  return { certificate, key, issuer, digests };
}

function makeDashboardIssuer(directory: string) {
  const config = join(directory, "issuer.cnf");
  writeFileSync(config, `[req]
distinguished_name=subject
x509_extensions=issuer
[subject]
[issuer]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
nameConstraints=critical,permitted;DNS:.workstream.localhost,excluded;IP:0.0.0.0/0.0.0.0,excluded;IP:0:0:0:0:0:0:0:0/0:0:0:0:0:0:0:0
`, { mode: 0o600, flag: "wx" });
  openssl(directory, "req", "-x509", "-nodes", "-newkey", "rsa:3072", "-days", "90", "-config", config,
    "-subj", "/CN=vh-adlc Mac Workstream Dashboard Issuer", "-keyout", "issuer-key.pem", "-out", "issuer.pem");
  for (const name of pairFiles) chmodSync(join(directory, name), 0o600);
  const pair = issuerPair(directory);
  const details = Bun.spawnSync(["/usr/bin/openssl", "x509", "-in", "issuer.pem", "-noout", "-text"], {
    cwd: directory, env: { PATH: "/usr/bin:/bin", LANG: "C", OPENSSL_CONF: "/etc/ssl/openssl.cnf" },
    stdout: "pipe", stderr: "pipe",
  });
  const text = details.stdout.toString();
  if (details.exitCode ||
      !/X509v3 Basic Constraints: critical\s+CA:TRUE, pathlen:0/.test(text) ||
      !/X509v3 Key Usage: critical\s+Certificate Sign(?:, CRL Sign)?\s+/.test(text) ||
      !/X509v3 Name Constraints: critical\s+Permitted:\s+DNS:\.workstream\.localhost\s+Excluded:\s+IP:0\.0\.0\.0\/0\.0\.0\.0\s+IP:(?:0:){7}0\/(?:0:){7}0\s+/.test(text) ||
      !pair.issuer.verify(pair.issuer.publicKey) ||
      !(Date.parse(pair.issuer.validFrom) <= Date.now() && Date.parse(pair.issuer.validTo) > Date.now())) {
    throw new Error("The generated dashboard issuer did not verify");
  }
  return pair;
}

function recordedIssuerOperation(stateDir: string): IssuerOperation | undefined {
  const directory = join(stateDir, operationName);
  if (!lstatSync(directory, { throwIfNoEntry: false })) return undefined;
  checkHubDirectory(directory);
  const path = join(directory, "record.json");
  checkHubEntry(path, "file");
  const record = JSON.parse(readFileSync(path, "utf8")) as IssuerOperation;
  const { dev, ino } = checkHubDirectory(stateDir);
  const digests = (value: PairDigests) => value && [value.certificate, value.key].every(
    (digest) => typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest));
  if (!record || record.device !== dev || record.inode !== ino ||
      !["renewing", "restoring", "complete"].includes(record.state) ||
      !["previous", "replacement"].includes(record.selected) ||
      (record.state === "renewing" && record.selected !== "replacement") ||
      (record.state === "restoring" && record.selected !== "previous") ||
      !digests(record.previous) || !digests(record.replacement)) {
    throw new Error("The dashboard issuer operation record could not be verified");
  }
  return record;
}

function verifyReadyIssuer(stateDir: string) {
  const record = recordedIssuerOperation(stateDir);
  if (!record) return;
  if (record.state !== "complete") throw new Error("The dashboard issuer operation is incomplete");
  issuerPair(stateDir, record[record.selected]);
}

function saveIssuerRecord(directory: string, record: IssuerOperation) {
  atomicIssuerFile(directory, "record.json", Buffer.from(JSON.stringify(record) + "\n"));
}

function stageRenewal(stateDir: string) {
  const original = issuerPair(stateDir);
  const { dev, ino } = checkHubDirectory(stateDir);
  const temporary = mkdtempSync(join(stateDir, ".issuer-stage-"));
  const previous = join(temporary, "previous");
  const replacement = join(temporary, "replacement");
  mkdirSync(previous, { mode: 0o700 });
  mkdirSync(replacement, { mode: 0o700 });
  atomicIssuerFile(previous, "issuer.pem", original.certificate);
  atomicIssuerFile(previous, "issuer-key.pem", original.key);
  const next = makeDashboardIssuer(replacement);
  flush(join(replacement, "issuer.pem"));
  flush(join(replacement, "issuer-key.pem"));
  flush(replacement);
  const record = { device: dev, inode: ino, state: "renewing", selected: "replacement",
    previous: original.digests, replacement: next.digests } satisfies IssuerOperation;
  saveIssuerRecord(temporary, record);
  renameSync(temporary, join(stateDir, operationName));
  flush(stateDir);
  return record;
}

function finishIssuerRecord(stateDir: string) {
  renameSync(join(stateDir, operationName), join(stateDir, ".issuer-history-" + randomUUID()));
  flush(stateDir);
}

export function maintainIssuer(stateDir: string, action: IssuerAction) {
  const directory = join(stateDir, operationName);
  let pair: ReturnType<typeof issuerPair>;
  if (action === "init") {
    const stage = mkdtempSync(join(stateDir, ".issuer-init-"));
    pair = makeDashboardIssuer(stage);
    atomicIssuerFile(stateDir, "issuer.pem", pair.certificate);
    atomicIssuerFile(stateDir, "issuer-key.pem", pair.key);
    rmSync(stage, { recursive: true, force: true });
  } else {
    let record = recordedIssuerOperation(stateDir);
    if (record?.state === "complete") {
      if (action === "restore-previous" && record.selected === "replacement") {
        throw new Error("There is no interrupted dashboard issuer renewal");
      }
      const completed = issuerPair(stateDir, record[record.selected]);
      finishIssuerRecord(stateDir);
      if (action === "restore-previous" || record.selected === "replacement") {
        return issuerResult(stateDir, completed.issuer);
      }
      record = undefined;
    }
    if (action === "restore-previous" && !record) throw new Error("There is no interrupted dashboard issuer renewal");
    record ??= stageRenewal(stateDir);
    if (action === "renew" && record.state === "restoring") {
      throw new Error("Finish restoring the previous dashboard issuer before renewing");
    }
    const side = action === "restore-previous" ? "previous" : "replacement";
    pair = issuerPair(join(directory, side), record[side]);
    if (side === "replacement" && !(Date.parse(pair.issuer.validFrom) <= Date.now() && Date.parse(pair.issuer.validTo) > Date.now())) {
      throw new Error("The staged replacement dashboard issuer is outside its validity interval");
    }
    for (const [file, field] of [["issuer.pem", "certificate"], ["issuer-key.pem", "key"]] as const) {
      const active = join(stateDir, file);
      checkHubEntry(active, "file");
      const digest = sha256(readFileSync(active));
      if (digest !== record.previous[field] && digest !== record.replacement[field]) {
        throw new Error("The active dashboard issuer differs from its operation record");
      }
    }
    const pending = { ...record, selected: side, state: side === "previous" ? "restoring" : "renewing" } satisfies IssuerOperation;
    saveIssuerRecord(directory, pending);
    atomicIssuerFile(stateDir, "issuer.pem", pair.certificate);
    atomicIssuerFile(stateDir, "issuer-key.pem", pair.key);
    issuerPair(stateDir, record[side]);
    saveIssuerRecord(directory, { ...pending, state: "complete" });
    verifyReadyIssuer(stateDir);
    finishIssuerRecord(stateDir);
  }
  return issuerResult(stateDir, pair.issuer);
}

function issuerResult(stateDir: string, issuer: X509Certificate) {
  return { certificate: join(stateDir, "issuer.pem"), fingerprint: issuer.fingerprint256.replaceAll(":", "").toLowerCase() };
}
