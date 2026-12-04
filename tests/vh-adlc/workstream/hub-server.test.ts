import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { X509Certificate } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { connect } from "node:tls";
import { maintainDashboardIssuer, namedStoreDir, startHub } from "../../../plugins/vh-adlc/scripts/workstream/hub-server";
import { lockDashboardIssuer } from "../../../plugins/vh-adlc/scripts/workstream/hub-tls";

const binding = { workspaceId: "local", workstreamId: "mac", source: "Mac" };
const scope = "/api/v1/local/mac";

function fixture() {
  const stateDir = mkdtempSync(join(userInfo().homedir, ".vh-hub-test-"));
  const cert = join(stateDir, "issuer.pem");
  const key = join(stateDir, "issuer-key.pem");
  const config = join(stateDir, "issuer.cnf");
  writeFileSync(config, `[req]
distinguished_name=subject
x509_extensions=ca
[subject]
[ca]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
`, { mode: 0o600 });
  const make = Bun.spawnSync(["/usr/bin/openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048",
    "-subj", "/CN=Dashboard disposable fixture issuer", "-days", "1",
    "-config", config, "-keyout", key, "-out", cert], { stdout: "pipe", stderr: "pipe" });
  if (make.exitCode) throw new Error(make.stderr.toString());
  chmodSync(cert, 0o600);
  chmodSync(key, 0o600);
  const remove = () => rmSync(stateDir, { recursive: true, force: true });
  const start = () => startHub({ ...binding, stateDir });
  return { start, stateDir, cert, key, remove };
}

async function request(url: URL, cert: string, route: string, headers: HeadersInit = {}) {
  const args = [...new Headers(headers).entries()].flatMap(([key, value]) => ["-H", key + ": " + value]);
  const command = Bun.spawn(["/usr/bin/curl", "--silent", "--show-error", "--max-time", "3",
    "--noproxy", "*", "--resolve", `${url.hostname}:${url.port}:127.0.0.1`, "--cacert", cert,
    "--include", ...args, new URL(route, url).href], { stdout: "pipe", stderr: "pipe" });
  const [output, error, exit] = await Promise.all([
    new Response(command.stdout).text(), new Response(command.stderr).text(), command.exited,
  ]);
  if (exit) throw new Error(error);
  const status = Number(output.match(/^HTTP\/\S+ (\d+)/)?.[1]);
  return { status, output };
}

const macTest = process.platform === "darwin" ? test : test.skip;

macTest("authenticated status observes the current pairing across uncertain changes, replacement and expiry", async () => {
  const f = fixture();
  const realNow = Date.now;
  let now = realNow();
  const maxAgeMs = 120_000;
  try {
    const hub = await f.start();
    const db = new Database(join(f.stateDir, "dashboard.sqlite"), { readonly: true });
    const adminUrl = "http://workstream-admin.localhost" + scope + "/";
    const owner = (action: string, input?: Record<string, unknown>, adminSecret = hub.adminSecret) => fetch(adminUrl + action, {
      unix: hub.socket, method: input ? "POST" : "GET",
      headers: { authorization: `Bearer ${adminSecret}`, ...(input ? { "content-type": "application/json" } : {}) },
      ...(input ? { body: JSON.stringify({ schemaVersion: 1, ...input }) } : {}),
    });
    async function successful(response: Promise<Response>) {
      const received = await response;
      const body = await received.json();
      expect(received.status, JSON.stringify(body)).toBe(200);
      return body;
    }

    try {
      Date.now = () => now;
      const { storeId, grantGeneration } = await successful(owner("meta"));
      const { grantId } = await successful(owner("activate", { storeId, grantGeneration, maxAgeMs }));
      const question = { id: "cookie", sessionId: null, target: null, channel: null,
        title: "Current question", reason: "Confirm the correct chat", options: [] };
      const observedAt = new Date(now).toISOString();
      const report = { schemaVersion: 1, ...binding, observedAt, historyCoverage: "unknown", decisions: [], deliveries: [],
        sessions: [], questions: [question] };
      async function publish(revision: number, eventId: string) {
        const base = { storeId, grantId, baseRevision: revision, observedAt };
        const { attemptId } = await successful(owner("attempt", base));
        return successful(owner("publish", { ...base, attemptId, eventId, prepared: JSON.stringify({
          schemaVersion: 1, command: "prepare", status: "prepared", report,
        }) }));
      }

      const firstPublication = await publish(0, "first-publication");
      const selectors = { storeId, grantId, revision: firstPublication.revision, questionId: question.id };
      const status = (revision = selectors.revision) =>
        "question?" + new URLSearchParams({ ...selectors, revision: String(revision) });
      const destination = "https://claude.ai/code/session_fixture";
      const pair = { ...selectors, pairingProtocol: 2, url: destination };
      const pairings = db.query("SELECT * FROM pairings ORDER BY question_id");
      const receipts = db.query("SELECT * FROM pairing_receipts ORDER BY request_id");
      async function inspect(revision = selectors.revision) {
        const before = { pairings: pairings.all(), receipts: receipts.all() };
        const current = await successful(owner(status(revision)));
        expect({ pairings: pairings.all(), receipts: receipts.all() }).toEqual(before);
        expect(Object.keys(current).sort()).toEqual(["destination", "pairingId", "question"]);
        return current;
      }

      expect((await owner(status(), undefined, "wrong-boundary")).status).toBe(403);
      expect(await inspect()).toMatchObject({ question, pairingId: null, destination: null });
      // Discard the mutation response. Recovery sees current state through a separate authenticated read.
      void await owner("pair", { ...pair, expectedPairingId: null, requestId: "unseen-pair" });
      const first = await inspect();
      expect(typeof first.pairingId).toBe("string");
      expect(first).toEqual({ question, pairingId: first.pairingId, destination });
      expect(receipts.all()).toContainEqual(expect.objectContaining({ request_id: "unseen-pair" }));
      const replacement = await successful(owner("pair", { ...pair, expectedPairingId: first.pairingId, requestId: "replace-pair" }));
      expect(replacement.pairingId).not.toBe(first.pairingId);
      expect(await inspect()).toMatchObject({ question, pairingId: replacement.pairingId, destination });

      const { url: _notNeeded, ...remove } = pair;
      void await owner("unpair", { ...remove, expectedPairingId: replacement.pairingId, requestId: "unseen-unpair" });
      const retired = await inspect();
      expect(typeof retired.pairingId).toBe("string");
      expect(retired).toEqual({ question, pairingId: retired.pairingId, destination: null });
      expect(retired.pairingId).not.toBe(replacement.pairingId);
      expect(receipts.all()).toContainEqual(expect.objectContaining({ request_id: "unseen-unpair" }));
      const another = await successful(owner("pair", { ...pair, expectedPairingId: retired.pairingId, requestId: "after-unpair" }));
      expect(await inspect()).toMatchObject({ question, pairingId: another.pairingId, destination });

      const secondPublication = await publish(selectors.revision, "replacement-publication");
      expect(secondPublication.revision).toBe(selectors.revision + 1);
      const stale = await owner(status());
      expect(stale.status).toBe(409);
      expect(await stale.json()).toEqual({ schemaVersion: 1, reason: "conflict", field: "revision" });
      expect(await inspect(secondPublication.revision)).toMatchObject({ question, pairingId: null, destination: null });
      const newDestination = "codex://threads/01a22e78-1af9-7470-91a2-cb02677717d7";
      const newest = await successful(owner("pair", { ...pair, revision: secondPublication.revision, expectedPairingId: null,
        requestId: "replacement-publication-pair", url: newDestination, provider: "codex" }));
      expect(await inspect(secondPublication.revision)).toMatchObject({ question, pairingId: newest.pairingId, destination: newDestination });
      const beforeExpiry = { pairings: pairings.all(), receipts: receipts.all() };
      now += maxAgeMs;
      const expired = await owner(status(secondPublication.revision));
      expect(expired.status).toBe(422);
      expect(await expired.json()).toEqual({ schemaVersion: 1, reason: "expired_report", field: "observedAt" });
      expect({ pairings: pairings.all(), receipts: receipts.all() }).toEqual(beforeExpiry);
    } finally { db.close(); hub.close(); }
  } finally { Date.now = realNow; f.remove(); }
}, 10_000);

macTest("a new HTTPS leaf does not outlive a short-lived issuer", async () => {
  const f = fixture();
  try {
    const expires = new Date(Date.now() + 180_000);
    const endDate = expires.toISOString().slice(2, 19).replace(/[-T:]/g, "") + "Z";
    const requestFile = join(f.stateDir, "issuer.csr");
    const shortened = join(f.stateDir, "short-issuer.pem");
    const config = join(f.stateDir, "renew.cnf");
    writeFileSync(join(f.stateDir, "index"), "", { mode: 0o600 });
    writeFileSync(join(f.stateDir, "serial"), "01\n", { mode: 0o600 });
    writeFileSync(config, `[ca]
default_ca=signer
[signer]
database=index
new_certs_dir=.
serial=serial
default_md=sha256
policy=names
[names]
commonName=supplied
[issuer]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
`, { mode: 0o600 });
    function openssl(...args: string[]) {
      const result = Bun.spawnSync(["/usr/bin/openssl", ...args], { cwd: f.stateDir, stdout: "pipe", stderr: "pipe" });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    openssl("req", "-new", "-key", f.key, "-subj", "/CN=Dashboard disposable fixture issuer", "-out", requestFile);
    openssl("ca", "-batch", "-selfsign", "-notext", "-config", config, "-extensions", "issuer", "-enddate", endDate,
      "-cert", f.cert, "-keyfile", f.key, "-in", requestFile, "-out", shortened);
    copyFileSync(shortened, f.cert);
    chmodSync(f.cert, 0o600);
    const issuer = new X509Certificate(readFileSync(f.cert));
    expect(Date.parse(issuer.validTo)).toBe(Math.floor(expires.getTime() / 1000) * 1000);
    const hub = await f.start();
    try {
      expect((await request(hub.url, f.cert, "/")).status).toBe(401);
      const leaf = await new Promise<X509Certificate>((resolve, reject) => {
        const peer = connect({ host: "127.0.0.1", port: Number(hub.url.port), servername: hub.url.hostname,
          ca: readFileSync(f.cert), rejectUnauthorized: true }, () => {
          const certificate = peer.getPeerX509Certificate();
          peer.destroy();
          if (certificate) resolve(certificate);
          else reject(new Error("The TLS handshake returned no leaf"));
        });
        peer.on("error", reject);
        peer.setTimeout(3000, () => peer.destroy(new Error("TLS handshake timeout")));
      });
      expect(leaf.checkHost(hub.url.hostname, { subject: "never", wildcards: false })).toBe(hub.url.hostname);
      expect(leaf.verify(issuer.publicKey)).toBe(true);
      expect(leaf.validTo).toBe(issuer.validTo);
      const actualTime = Date.now;
      const cutoff = Date.parse(leaf.validTo);
      const authorization = "Basic " + btoa("owner:" + hub.browserSecret);
      try {
        // Keep the handshake clock unchanged so application admission is tested independently.
        Date.now = () => cutoff - 1;
        expect((await request(hub.url, f.cert, scope + "/view", { authorization })).status).toBe(200);
        Date.now = () => cutoff;
        const expired = await request(hub.url, f.cert, scope + "/view", { authorization });
        expect(expired.status).toBe(503);
        expect(expired.output.split("\r\n\r\n")[1]).toBe('{"schemaVersion":1,"reason":"certificate_expired"}');
        Date.now = () => cutoff - 1;
        expect((await request(hub.url, f.cert, "/", { authorization })).status).toBe(503);
        const meta = await fetch("http://workstream-admin.localhost" + scope + "/meta", {
          unix: hub.socket, headers: { Authorization: "Bearer " + hub.adminSecret },
        });
        expect(meta.status).toBe(200);
      } finally { Date.now = actualTime; }
    } finally { hub.close(); }
  } finally { f.remove(); }
});

macTest("issuer setup and renewal use only a protected stopped store", async () => {
  const f = fixture();
  const outside = fixture();
  try {
    const stores = join(f.stateDir, "stores-v2");
    const selected = namedStoreDir(f.stateDir, "fixture");
    symlinkSync(outside.stateDir, stores);
    expect(() => maintainDashboardIssuer(f.stateDir, "fixture", "init")).toThrow();
    expect(await Bun.file(join(outside.stateDir, "fixture", "issuer-key.pem")).exists()).toBe(false);
    rmSync(stores);
    mkdirSync(stores, { mode: 0o700 });
    chmodSync(stores, 0o770);
    expect(statSync(stores).mode & 0o777).toBe(0o770);
    expect(() => maintainDashboardIssuer(f.stateDir, "fixture", "init")).toThrow();
    expect(await Bun.file(join(selected, "issuer-key.pem")).exists()).toBe(false);
    chmodSync(stores, 0o700);
    const initial = maintainDashboardIssuer(f.stateDir, "fixture", "init");
    const originalCertificate = readFileSync(initial.certificate);
    expect(initial.certificate).toBe(join(selected, "issuer.pem"));
    expect(initial.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(() => maintainDashboardIssuer(f.stateDir, "fixture", "init")).toThrow();
    const hub = await startHub({ ...binding, stateDir: selected, settingsDir: f.stateDir });
    try {
      expect(() => maintainDashboardIssuer(f.stateDir, "fixture", "renew")).toThrow("A dashboard hub is already active");
      expect((await request(hub.url, initial.certificate, "/")).status).toBe(401);
    } finally { hub.close(); }
    const reader = lockDashboardIssuer(selected);
    try { expect(() => maintainDashboardIssuer(f.stateDir, "fixture", "renew")).toThrow("The dashboard issuer is already in use"); }
    finally { reader.close(); }
    const renewed = maintainDashboardIssuer(f.stateDir, "fixture", "renew");
    expect(renewed.fingerprint).not.toBe(initial.fingerprint);
    for (const certificate of [originalCertificate, readFileSync(renewed.certificate)]) {
      const details = Bun.spawnSync(["/usr/bin/openssl", "x509", "-noout", "-text"], { stdin: new Blob([certificate]) });
      expect(details.exitCode).toBe(0);
      const text = details.stdout.toString();
      expect(text).toContain("CA:TRUE, pathlen:0");
      expect(text).toContain("Certificate Sign");
      expect(text).toContain("X509v3 Name Constraints: critical");
      expect(text).toContain("DNS:.workstream.localhost");
      expect(text).toContain("IP:0.0.0.0/0.0.0.0");
      expect(text).toMatch(/IP:(?:0:){7}0\/(?:0:){7}0/);
    }
    const reopened = await startHub({ ...binding, stateDir: selected, settingsDir: f.stateDir });
    try {
      expect((await request(reopened.url, renewed.certificate, "/")).status).toBe(401);
    } finally { reopened.close(); }

    const history = readdirSync(selected).find(name => name.startsWith(".issuer-history-"));
    if (!history) throw new Error("Missing retained pairs");
    const operation = join(selected, ".issuer-operation");
    renameSync(join(selected, history), operation);
    const record = join(operation, "record.json");
    const data = JSON.parse(readFileSync(record, "utf8"));
    writeFileSync(record, JSON.stringify({ ...data, state: "renewing" }));
    copyFileSync(join(operation, "previous", "issuer-key.pem"), join(selected, "issuer-key.pem"));
    rmSync(join(operation, "replacement", "issuer-key.pem"));
    const database = join(selected, "dashboard.sqlite");
    const bytes = readFileSync(database);
    await expect(startHub({ ...binding, stateDir: selected, settingsDir: f.stateDir })).rejects.toThrow("issuer operation is incomplete");
    expect(() => maintainDashboardIssuer(f.stateDir, "fixture", "renew")).toThrow();
    expect(readFileSync(database)).toEqual(bytes);

    writeFileSync(record, JSON.stringify({ ...data, state: "restoring", selected: "previous" }));
    copyFileSync(join(operation, "previous", "issuer.pem"), join(selected, "issuer.pem"));
    await expect(startHub({ ...binding, stateDir: selected, settingsDir: f.stateDir })).rejects.toThrow("issuer operation is incomplete");
    expect(() => maintainDashboardIssuer(f.stateDir, "fixture", "renew")).toThrow("Finish restoring");
    const restored = maintainDashboardIssuer(f.stateDir, "fixture", "restore-previous");
    expect(restored).toEqual(initial);
    expect(readFileSync(restored.certificate)).toEqual(originalCertificate);
    expect(readFileSync(database)).toEqual(bytes);
    const afterRestore = await startHub({ ...binding, stateDir: selected, settingsDir: f.stateDir });
    try { expect((await request(afterRestore.url, restored.certificate, "/")).status).toBe(401); }
    finally { afterRestore.close(); }
  } finally { outside.remove(); f.remove(); }
});

macTest("the private browser and Unix-socket roles reject invalid requests before scope access", async () => {
  const f = fixture();
  try {
    const hub = await f.start();
    try {
      expect(hub.url.hostname).toMatch(/^[a-f0-9]{32}\.workstream\.localhost$/);
      expect(hub.url.protocol).toBe("https:");
      const browser = "Basic " + btoa("owner:" + hub.browserSecret);
      const admin = "Bearer " + hub.adminSecret;
      expect((await request(hub.url, f.cert, scope + "/view")).status).toBe(401);
      const page = await request(hub.url, f.cert, scope + "/view", { Authorization: browser });
      expect(page.status).toBe(200);
      expect(page.output).toContain('"state":"empty"');
      expect(page.output.toLowerCase()).toContain("cache-control: no-store");
      expect(page.output.toLowerCase()).toContain("frame-ancestors 'none'");
      for (const [key, value] of [["Host", "other.localhost"], ["Origin", "https://other.invalid"],
        ["Sec-Fetch-Site", "cross-site"]]) {
        expect((await request(hub.url, f.cert, scope + "/view", { [key]: value, Authorization: browser })).status).toBe(403);
      }
      expect((await request(hub.url, f.cert, scope + "/view", { Authorization: admin })).status).toBe(403);
      expect((await request(hub.url, f.cert, "/api/v1/local/other/view", { Authorization: browser })).status).toBe(404);
      const machine = (route: string, headers: HeadersInit, body?: unknown) => fetch("http://workstream-admin.localhost" + route, {
        unix: hub.socket,
        headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body), method: "POST" } : {}),
      });
      expect((await machine(scope + "/meta", {})).status).toBe(401);
      expect((await machine(scope + "/meta", { Authorization: "Bearer " + hub.browserSecret })).status).toBe(403);
      expect((await machine(scope + "/meta", { Authorization: admin, "Sec-Fetch-Site": "same-origin" })).status).toBe(403);
      expect((await machine("/api/v1/other/mac/meta", { Authorization: admin })).status).toBe(404);
      const initial = await (await machine(scope + "/meta", { Authorization: admin })).json();
      const missing = await machine(scope + "/activate", { Authorization: admin }, { schemaVersion: 1 });
      expect(missing.status).toBe(422);
      expect(await missing.json()).toMatchObject({ field: "grantGeneration" });
      expect(await (await machine(scope + "/meta", { Authorization: admin })).json()).toEqual(initial);
      for (const schemaVersion of [undefined, 7, 1]) {
        const response = await machine(scope + "/activate", { Authorization: admin }, {
          schemaVersion, storeId: initial.storeId, grantGeneration: initial.grantGeneration,
        });
        expect(response.status).toBe(schemaVersion === 1 ? 200 : 422);
        if (schemaVersion !== 1) expect(await response.json()).toMatchObject({ reason: "unsupported_api", field: "schemaVersion" });
      }
      const result = await machine(scope + "/meta", { Authorization: admin });
      expect(await result.json()).toMatchObject({ schemaVersion: 1, grantId: expect.any(String) });
      expect((await request(hub.url, f.cert, scope + "/meta", { Authorization: browser })).status).toBe(404);
      await expect(f.start()).rejects.toThrow("A dashboard hub is already active");
    } finally { hub.close(); }
  } finally { f.remove(); }
});

macTest("unsafe paths and unrelated TLS fail, and a new process identity retires the old host and credentials", async () => {
  const f = fixture();
  try {
    const unsafe = join(f.stateDir, "dashboard.sqlite");
    symlinkSync(f.cert, unsafe);
    await expect(f.start()).rejects.toThrow();
    rmSync(unsafe);
    chmodSync(f.stateDir, 0o755);
    await expect(f.start()).rejects.toThrow();
    chmodSync(f.stateDir, 0o700);
    const wrongCert = join(f.stateDir, "wrong.pem");
    writeFileSync(wrongCert, readFileSync("/etc/ssl/cert.pem"), { mode: 0o600 });
    const first = await f.start();
    try {
      await expect(request(first.url, wrongCert, "/")).rejects.toThrow();
    } finally { first.close(); }
    const second = await f.start();
    try {
      expect(second.url.hostname).not.toBe(first.url.hostname);
      expect(second.browserSecret).not.toBe(first.browserSecret);
      expect(second.adminSecret).not.toBe(first.adminSecret);
      expect((await request(second.url, f.cert, scope + "/view", {
        Authorization: "Basic " + btoa("owner:" + first.browserSecret),
      })).status).toBe(403);
      const databasePath = join(f.stateDir, "dashboard.sqlite");
      const original = readFileSync(databasePath);
      const forbidden = await fetch("http://workstream-admin.localhost" + scope + "/pair", {
        unix: second.socket, method: "POST",
        headers: { authorization: "Bearer " + first.adminSecret, "content-type": "application/json" },
        body: JSON.stringify({ schemaVersion: 1, pairingProtocol: 2 }),
      });
      expect(forbidden.status).toBe(403);
      expect(await forbidden.json()).toMatchObject({ reason: "bad_credentials" });
      expect(readFileSync(databasePath)).toEqual(original);
    } finally { second.close(); }
  } finally { f.remove(); }
});

macTest("an unsupported store is left byte-identical and no administrator socket is started", async () => {
  const f = fixture();
  try {
    const path = join(f.stateDir, "dashboard.sqlite");
    const db = new Database(path);
    db.exec("PRAGMA user_version=9; CREATE TABLE fixture (value TEXT); INSERT INTO fixture VALUES ('preserve')");
    db.close();
    chmodSync(path, 0o600);
    const original = readFileSync(path);
    await expect(f.start()).rejects.toThrow("Unsupported dashboard store schema");
    expect(readFileSync(path)).toEqual(original);
    expect(await Bun.file(join(f.stateDir, "owner.sock")).exists()).toBe(false);
  } finally { f.remove(); }
});

macTest("a named current hub uses its own issuer and leaves the preceding unnamed store alone", async () => {
  const preceding = fixture();
  const currentIssuer = fixture();
  try {
    const previousDb = join(preceding.stateDir, "dashboard.sqlite");
    const previousStage = join(preceding.stateDir, ".leaf-interrupted");
    const db = new Database(previousDb);
    db.exec("PRAGMA user_version=1; CREATE TABLE preserved (value TEXT); INSERT INTO preserved VALUES ('previous report')");
    db.close();
    chmodSync(previousDb, 0o600);
    mkdirSync(previousStage, { mode: 0o700 });
    const marker = join(previousStage, "marker");
    writeFileSync(marker, "keep this stage", { mode: 0o600 });
    const protectedPaths = [previousDb, preceding.cert, preceding.key, marker];
    const original = protectedPaths.map(path => readFileSync(path));

    for (const invalid of [undefined, "", "..", "../old", "same\n", "_first", "x".repeat(42)]) {
      expect(() => namedStoreDir(preceding.stateDir, invalid)).toThrow("Use --store");
      expect(protectedPaths.map(path => readFileSync(path))).toEqual(original);
    }
    const selected = namedStoreDir(preceding.stateDir, "same");
    expect(selected).toBe(join(preceding.stateDir, "stores-v2", "same"));
    mkdirSync(join(preceding.stateDir, "stores-v2"), { mode: 0o700 });
    mkdirSync(selected, { mode: 0o700 });
    copyFileSync(currentIssuer.cert, join(selected, "issuer.pem"));
    copyFileSync(currentIssuer.key, join(selected, "issuer-key.pem"));
    const hub = await startHub({ ...binding, stateDir: selected, settingsDir: preceding.stateDir });
    try {
      expect((await request(hub.url, currentIssuer.cert, "/")).status).toBe(401);
      await expect(request(hub.url, preceding.cert, "/")).rejects.toThrow();
      expect(protectedPaths.map(path => readFileSync(path))).toEqual(original);
    } finally { hub.close(); }
  } finally { currentIssuer.remove(); preceding.remove(); }
});

macTest("publication reports the invalid field and the HTTPS view keeps the prior report bytes", async () => {
  const f = fixture();
  try {
    const hub = await f.start();
    try {
      const owner = (endpoint: string, input?: Record<string, unknown>) =>
        fetch("http://workstream-admin.localhost" + scope + "/" + endpoint, {
          unix: hub.socket, headers: { authorization: "Bearer " + hub.adminSecret, "content-type": "application/json" },
          ...(input ? { method: "POST", body: JSON.stringify({ schemaVersion: 1, ...input }) } : {}),
        });
      const view = async () => {
        const page = await request(hub.url, f.cert, scope + "/view", {
          Authorization: "Basic " + btoa("owner:" + hub.browserSecret),
        });
        expect(page.status).toBe(200);
        const body = page.output.split("\r\n\r\n")[1];
        const { revision } = JSON.parse(body);
        const report = /,"report":(.+),"remainingMs":\d+,/.exec(body);
        if (!report) throw new Error("Missing serialized report in dashboard response");
        return { revision, reportBytes: report[1] };
      };
      const initial = await (await owner("meta")).json();
      const { storeId, grantId } = await (await owner("activate", {
        storeId: initial.storeId, grantGeneration: initial.grantGeneration,
      })).json();
      const observedAt = new Date().toISOString();
      const checkedAt = new Date(Date.parse(observedAt) - 1000).toISOString();
      const metadata = { storeId, grantId, observedAt };
      const session = { id: "worker", name: "Worker", state: "active", activity: "Working", blockers: [],
        next: "Verify", owner: "None", host: "Mac", harness: "Codex", checkedAt };
      const report = { schemaVersion: 1, ...binding, observedAt, historyCoverage: "unknown",
        sessions: [session], questions: [], deliveries: [], decisions: [] };
      const attempt = async (baseRevision: number) => {
        const response = await owner("attempt", { ...metadata, baseRevision });
        expect(response.status).toBe(200);
        return { ...metadata, baseRevision, attemptId: (await response.json()).attemptId };
      };
      const publish = (target: Awaited<ReturnType<typeof attempt>>, eventId: string, report: object) =>
        owner("publish", { ...target, eventId, prepared: JSON.stringify({
          schemaVersion: 1, command: "prepare", status: "prepared", report,
        }) });
      const receipt = (eventId: string) => owner("receipt?" + new URLSearchParams({ storeId, grantId, eventId }));
      const first = await publish(await attempt(0), "initial", report);
      expect(first.status).toBe(200);
      const originalReceipt = await first.text();
      const original = await view();
      expect(original.revision).toBe(1);
      expect(JSON.parse(original.reportBytes)).toEqual(report);
      const target = await attempt(1);
      const delivery = { id: "checked", title: "Checked dashboard", recordedAt: checkedAt,
        source: "https://github.com/example/work/pull/42" };
      const privateValue = "private-fixture-key-value";
      const unsafeKeys = ["", "nested.key", "array[0]", "path/key", "line\nfeed", "end\r",
        "nonASCIIé", "x".repeat(65), "__proto__", "prototype", "constructor", "toString"];
      const refusals = [];
      const invalidReports = [
        ["deliveries.0.recordedAt", { ...report, deliveries: [{ ...delivery, recordedAt: "invalid date" }] }],
        ["deliveries.1.id", { ...report, deliveries: [delivery, delivery] }],
        ["historyCoverage", { ...report, historyCoverage: "incomplete" }],
        ["historyRange", { ...report, historyCoverage: "partial", historyRange: { start: checkedAt } }],
        ["historyCoverge", { ...report, historyCoverge: privateValue }],
        ["deliveries.0.recordedPrecison", { ...report, deliveries: [{ ...delivery, recordedPrecison: privateValue }] }],
        ["report", { ...report, ["path/key"]: privateValue }],
        ...unsafeKeys.map((key) => ["deliveries.0", { ...report, deliveries: [{ ...delivery, [key]: privateValue }] }] as const),
        ["sessions.1.id", { ...report, sessions: [session, session] }],
        ["sessions.0.reference", { ...report, references: [{ kind: "issue", number: 12, state: "closed" }],
          sessions: [{ ...session, reference: { kind: "issue", number: 12, state: "open" } }] }],
      ] as const;
      for (const [index, [, invalid]] of invalidReports.entries()) {
        const eventId = "refused-" + index;
        const rejected = await publish(target, eventId, invalid);
        expect(rejected.status).toBe(422);
        const errorBody = await rejected.text();
        expect(errorBody).not.toContain(privateValue);
        refusals.push(JSON.parse(errorBody));
        expect(await view()).toEqual(original);
        expect((await receipt(eventId)).status).toBe(404);
        const preserved = await receipt("initial");
        expect(preserved.status).toBe(200);
        expect(await preserved.text()).toBe(originalReceipt);
      }
      expect(refusals).toEqual(invalidReports.map(([field]) => ({ schemaVersion: 1, reason: "invalid_report", field })));

      const offset = new Date(Date.parse(checkedAt) + 2 * 60 * 60 * 1000).toISOString().replace("Z", "+02:00");
      const next = await publish(target, "new-observation", {
        ...report, sessions: [{ ...session, checkedAt: offset }],
      });
      expect(next.status).toBe(200);
      const nextReceipt = await next.json();
      expect(nextReceipt.revision).toBe(2);
      expect(await (await receipt("new-observation")).json()).toEqual(nextReceipt);
      expect(await view()).toEqual({ revision: 2, reportBytes: original.reportBytes });
    } finally { hub.close(); }
  } finally { f.remove(); }
});

macTest("authorized HTTPS navigation emits the exact Codex handoff and retired links have no destination", async () => {
  const f = fixture();
  try {
    const hub = await f.start();
    try {
      const ownerPost = async (action: string, body: Record<string, unknown>) => {
        const response = await fetch("http://workstream-admin.localhost" + scope + "/" + action, {
          unix: hub.socket, method: "POST",
          headers: { authorization: "Bearer " + hub.adminSecret, "content-type": "application/json" },
          body: JSON.stringify({ schemaVersion: 1, ...body }),
        });
        expect(response.status).toBe(200);
        return response.json();
      };
      const initial = await (await fetch("http://workstream-admin.localhost" + scope + "/meta", {
        unix: hub.socket, headers: { authorization: "Bearer " + hub.adminSecret },
      })).json();
      const { storeId, grantId } = await ownerPost("activate", { storeId: initial.storeId, grantGeneration: initial.grantGeneration });
      const observedAt = new Date().toISOString();
      const { attemptId } = await ownerPost("attempt", { storeId, grantId, baseRevision: 0, observedAt });
      const { revision } = await ownerPost("publish", {
        storeId, grantId, baseRevision: 0, observedAt, attemptId, eventId: "codex-event",
        prepared: JSON.stringify({ schemaVersion: 1, command: "prepare", status: "prepared", report: {
          schemaVersion: 1, ...binding, observedAt, historyCoverage: "unknown", decisions: [], deliveries: [],
          sessions: [], questions: [
            { id: "codex-question", sessionId: null, title: "Open the local chat",
              reason: "Confirm the intended chat", options: [] },
            { id: "claude-question", sessionId: null, title: "Open the Claude connection",
              reason: "Check the active conversation", options: [] },
          ],
        } }),
      });
      const target = { storeId, grantId, revision, questionId: "codex-question" };
      const url = "codex://threads/01a22e78-1af9-7470-91a2-cb02677717d7";
      const { pairingId } = await ownerPost("pair", { ...target, requestId: "pair-codex", expectedPairingId: null, pairingProtocol: 2,
        provider: "codex", url });
      const route = scope + "/open?" + new URLSearchParams({ ...target, revision: String(revision), pairingId });
      const browser = { Authorization: "Basic " + btoa("owner:" + hub.browserSecret) };
      const claudeUrl = "https://claude.ai/code/session_fixture";
      const claude = await ownerPost("pair", { ...target, questionId: "claude-question", requestId: "pair-claude",
        expectedPairingId: null, pairingProtocol: 2, provider: "claude", url: claudeUrl });
      const view = await request(hub.url, f.cert, scope + "/view", browser);
      expect(view.status).toBe(200);
      expect(view.output).not.toContain(url);
      expect(view.output).not.toContain(claudeUrl);
      const payload = JSON.parse(view.output.split(/\r?\n\r?\n/, 2)[1]);
      expect(payload.pairings).toEqual([
        { questionId: "claude-question", pairingId: claude.pairingId, provider: "claude" },
        { questionId: "codex-question", pairingId, provider: "codex" },
      ]);
      const paired = await request(hub.url, f.cert, route, browser);
      expect(paired.status).toBe(303);
      expect(paired.output.toLowerCase()).toContain("location: " + url);
      expect(paired.output.toLowerCase()).toContain("referrer-policy: no-referrer");
      await ownerPost("unpair", { ...target, requestId: "retire-codex", expectedPairingId: pairingId, pairingProtocol: 2 });
      const retired = await request(hub.url, f.cert, route, browser);
      expect(retired.status).toBe(409);
      expect(retired.output.toLowerCase()).not.toContain("location:");
    } finally { hub.close(); }
  } finally { f.remove(); }
});
