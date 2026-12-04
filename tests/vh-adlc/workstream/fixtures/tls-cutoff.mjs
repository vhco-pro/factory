import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "node:tls";
import { attachHubBrowser, browserProfile, hubProxy, makeFixture, owner, publish, scope } from "./private-hub.mjs";

async function shortIssuer(directory, expiresAt) {
  const config = join(directory, "cutoff.cnf");
  const key = join(directory, "issuer-key.pem");
  const cert = join(directory, "issuer.pem");
  const request = join(directory, "issuer.csr");
  const bootstrap = join(directory, "bootstrap.pem");
  await writeFile(join(directory, "index"), "", { mode: 0o600 });
  await writeFile(join(directory, "serial"), "01\n", { mode: 0o600 });
  await writeFile(config, `[ca]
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
nameConstraints=critical,permitted;DNS:.workstream.localhost
`, { mode: 0o600 });
  const openssl = (...args) => {
    const result = Bun.spawnSync(["/usr/bin/openssl", ...args], { cwd: directory,
      env: { PATH: "/usr/bin:/bin", LC_ALL: "C", OPENSSL_CONF: "/etc/ssl/openssl.cnf" }, stdout: "pipe", stderr: "pipe" });
    assert.equal(result.exitCode, 0, result.stderr.toString());
  };
  openssl("req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
    "-subj", "/CN=Workstream short issuer fixture", "-keyout", key, "-out", bootstrap);
  openssl("req", "-new", "-key", key, "-subj", "/CN=Workstream short issuer fixture", "-out", request);
  const encoded = new Date(expiresAt).toISOString().slice(2, 19).replace(/[-T:]/g, "") + "Z";
  openssl("ca", "-batch", "-selfsign", "-notext", "-config", config, "-extensions", "issuer", "-enddate", encoded,
    "-cert", bootstrap, "-keyfile", key, "-in", request, "-out", cert);
}

function inspectLeaf(url, ca) {
  return new Promise((resolve, reject) => {
    const peer = connect({ host: "127.0.0.1", port: Number(url.port), servername: url.hostname, ca,
      rejectUnauthorized: true }, () => {
      const leaf = peer.getPeerX509Certificate();
      peer.destroy();
      if (leaf) resolve(leaf);
      else reject(new Error("The TLS handshake returned no leaf"));
    });
    peer.once("error", reject);
    peer.setTimeout(3000, () => peer.destroy(new Error("TLS handshake timeout")));
  });
}

export async function hubTlsCutoff({ chromium, firefox }, captures) {
  await mkdir(captures, { recursive: true });
  const expiresAt = Math.floor((Date.now() + 40_000) / 1000) * 1000;
  const clock = { wallMs: Date.now(), continuousMs: 1_000 };
  const fixture = await makeFixture(clock, (directory) => shortIssuer(directory, expiresAt));
  let hub;
  let proxy;
  try {
    hub = await fixture.start();
    proxy = await hubProxy(() => hub);
    const ca = await readFile(fixture.cert);
    const issuer = new X509Certificate(ca);
    const leaf = await inspectLeaf(hub.url, ca);
    assert.equal(leaf.checkHost(hub.url.hostname, { subject: "never", wildcards: false }), hub.url.hostname);
    assert.equal(leaf.verify(issuer.publicKey), true);
    assert.equal(Date.parse(issuer.validTo), expiresAt);
    assert.equal(Date.parse(leaf.validTo), expiresAt);

    // Keep report time independent from browser TLS. The certificate uses the real wall clock.
    clock.wallMs = Date.now() + 2_000;
    const call = owner(hub);
    const pairing = await publish(call, 600_000);
    const lookup = (path) => path + "?" + new URLSearchParams(pairing).toString();
    const confirmed = await call(lookup("question"));
    assert.equal(confirmed.pairingId, pairing.pairingId);
    const engines = [["chromium", chromium], ["firefox", firefox]];
    const browserEvidence = {};
    const afterProfiles = {};
    for (const [engine, launcher] of engines) {
      const executablePath = launcher.executablePath();
      const profile = await browserProfile(engine, fixture, executablePath, engine + "-before-cutoff");
      afterProfiles[engine] = await browserProfile(engine, fixture, executablePath, engine + "-after-cutoff");
      const context = await attachHubBrowser(launcher, { engine, fixture, hub, proxy, executablePath, profile });
      try {
        const page = await context.newPage();
        const document = await page.goto(hub.url.href, { timeout: 7_000 });
        assert.equal(document?.status(), 200);
        const details = await document.securityDetails();
        assert.equal(details?.validTo * 1000, expiresAt);
        assert.equal(details?.subjectName, hub.url.hostname);
        await page.locator("#read-status").getByText("Fresh", { exact: true }).waitFor({ timeout: 7_000 });
        const link = page.getByRole("link", { name: "Open Claude connection", exact: true });
        const open = new URL(await link.evaluate((anchor) => anchor.href));
        assert.equal(open.origin + open.pathname, hub.url.origin + scope + "/open");
        assert.deepEqual(Object.fromEntries(open.searchParams), Object.fromEntries(new URLSearchParams(pairing)));
        await page.route(confirmed.destination, (route) => route.abort());
        const [handoff] = await Promise.all([
          page.waitForRequest(confirmed.destination, { timeout: 7_000 }),
          link.click({ noWaitAfter: true }),
        ]);
        const original = handoff.redirectedFrom();
        assert.equal(original?.url(), open.href);
        const response = await original.response();
        assert.equal(response?.status(), 303);
        assert.equal(await response.headerValue("location"), confirmed.destination);
        const checkedAt = Date.now();
        assert.ok(checkedAt < expiresAt, "The browser pre-cutoff proof took longer than the certificate lifetime");
        const build = Bun.spawnSync([executablePath, "--version"], { stdout: "pipe", stderr: "pipe" });
        assert.equal(build.exitCode, 0, build.stderr.toString());
        browserEvidence[engine] = { executablePath, version: build.stdout.toString().trim(), validTo: details.validTo,
          before: { checkedAt, httpStatus: 200, approvedLinkStatus: response.status() } };
      } finally { await context.close(); }
    }

    await Bun.sleep(Math.max(0, expiresAt + 1_100 - Date.now()));
    assert.deepEqual(await call(lookup("question")), confirmed);
    for (const [engine, launcher] of engines) {
      const executablePath = browserEvidence[engine].executablePath;
      const profile = afterProfiles[engine];
      const log = "cutoff-firefox";
      const env = engine === "firefox" ? { ...process.env, MOZ_LOG: "timestamp,sync,nsHttp:5",
        MOZ_LOG_FILE: join(fixture.directory, log) } : undefined;
      const context = await attachHubBrowser(launcher, { engine, fixture, hub, proxy, executablePath, profile, env });
      try {
        const page = await context.newPage();
        const responses = [];
        page.on("response", (response) => {
          if (response.url().startsWith(hub.url.origin + "/")) responses.push(response.status());
        });
        const failure = engine === "chromium" ? /ERR_CERT_DATE_INVALID/ : /SEC_ERROR_EXPIRED_(?:ISSUER_)?CERTIFICATE/;
        const checkedAt = Date.now();
        assert.ok(checkedAt > expiresAt);
        let transportError;
        await assert.rejects(page.goto(hub.url.href, { timeout: 7_000 }), (error) => {
          transportError = error.message;
          return failure.test(transportError) || (engine === "firefox" && /SEC_ERROR_UNKNOWN\b/.test(transportError));
        });
        let certificateError = transportError.match(failure)?.[0];
        let nativeStatus;
        if (!certificateError) {
          // Firefox's automation protocol groups unlisted NSS errors under SEC_ERROR_UNKNOWN.
          // XPCOM's security error 0x805a1fe2 encodes NSS SEC_ERROR_BASE + 30 (expired issuer).
          const names = (await readdir(fixture.directory)).filter((name) => name.startsWith(log));
          const details = (await Promise.all(names.map((name) => readFile(join(fixture.directory, name), "utf8")))).join("\n");
          nativeStatus = details.match(/\bnsHttpChannel::OnStopRequest \[[^\]\n]+ status=(805a1fe2)\]/i)?.[1];
          assert.ok(nativeStatus, "Firefox did not report an expired issuer in its native connection log");
          certificateError = "SEC_ERROR_EXPIRED_ISSUER_CERTIFICATE";
        }
        assert.deepEqual(responses, []);
        browserEvidence[engine].after = { checkedAt, certificateError, httpResponses: responses.length, nativeStatus };
      } finally { await context.close(); }
    }
    assert.deepEqual(await call(lookup("question")), confirmed);
    await writeFile(join(captures, "tls-cutoff.json"), JSON.stringify({
      issuerExpiry: issuer.validTo, leafExpiry: leaf.validTo, fingerprint256: leaf.fingerprint256,
      reportRevision: pairing.revision, pairingStillAuthorized: true, engines: browserEvidence,
    }, null, 2) + "\n", { flag: "wx" });
  } finally {
    hub?.close();
    proxy?.close();
    await fixture.close();
  }
}
