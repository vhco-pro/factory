import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "node:tls";
import { Database } from "bun:sqlite";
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

function firefoxLogging(engine, fixture, name) {
  return engine === "firefox" ? { ...process.env, MOZ_LOG: "timestamp,sync,nsHttp:5",
    MOZ_LOG_FILE: join(fixture.directory, name) } : undefined;
}

function expiryPattern(engine) {
  return engine === "chromium" ? /ERR_CERT_DATE_INVALID/ : /SEC_ERROR_EXPIRED_(?:ISSUER_)?CERTIFICATE|SEC_ERROR_UNKNOWN\b/;
}

async function expiryDetails(engine, transportError, fixture, log) {
  const certificateError = transportError.match(expiryPattern(engine))?.[0];
  assert.ok(certificateError, `Could not confirm a TLS expiry from ${engine}: ${transportError}`);
  if (certificateError !== "SEC_ERROR_UNKNOWN") return { certificateError };
  // Firefox's automation protocol groups unlisted NSS errors under SEC_ERROR_UNKNOWN.
  // XPCOM's security error 0x805a1fe2 encodes NSS SEC_ERROR_BASE + 30 (expired issuer).
  const names = (await readdir(fixture.directory)).filter((name) => name.startsWith(log));
  const details = (await Promise.all(names.map((name) => readFile(join(fixture.directory, name), "utf8")))).join("\n");
  const nativeStatus = details.match(/\bnsHttpChannel::OnStopRequest \[[^\]\n]+ status=(805a1fe2)\]/i)?.[1];
  assert.ok(nativeStatus, "Firefox did not report an expired issuer in its native connection log");
  return { certificateError: "SEC_ERROR_EXPIRED_ISSUER_CERTIFICATE", nativeStatus };
}

function trackTunnels(proxy, host) {
  const open = new Set();
  let total = 0;
  proxy.on("connection", (peer) => {
    peer.once("data", (document) => {
      if (!document.toString().startsWith(`CONNECT ${host} HTTP/1.`)) return;
      open.add(peer);
      total++;
      peer.once("close", () => open.delete(peer));
    });
  });
  return {
    get total() { return total; },
    async drop() {
      const active = [...open].filter((peer) => !peer.destroyed);
      await Promise.all(active.map(async (peer) => {
        const closed = once(peer, "close");
        peer.destroy();
        await closed;
      }));
      return active.length;
    },
  };
}

function readRetainedReport(page) {
  const question = page.locator('[data-hub-question="cookie"]');
  return Promise.all([question.locator("h3").textContent(), question.locator(".choice-row code").allTextContents()]);
}

function refresh(page) {
  return page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

function observeRefresh(page, view) {
  return Promise.race([
    page.waitForResponse((response) => response.url() === view, { timeout: 12_000 }).then((response) => ({ response })),
    page.waitForEvent("requestfailed", { predicate: (request) => request.url() === view, timeout: 12_000 })
      .then((request) => ({ request })),
  ]);
}

function retainRefreshBody(page, view) {
  return page.evaluate((expected) => {
    const fetch = window.fetch;
    window.cutoffRefreshBody = new Promise((resolve) => {
      window.fetch = async (target, options) => {
        const url = new URL(target instanceof Request ? target.url : target, location.href);
        if (url.href !== expected) return fetch(target, options);
        window.fetch = fetch;
        try {
          const response = await fetch(target, options);
          resolve(response.clone().json().catch(() => null));
          return response;
        } catch (error) {
          resolve(null);
          throw error;
        }
      };
    });
  }, view);
}

export async function hubTlsCutoff({ chromium, firefox }, captures) {
  await mkdir(captures, { recursive: true });
  const expiresAt = Math.floor((Date.now() + 40_000) / 1000) * 1000;
  const clock = { wallMs: Date.now(), continuousMs: 1_000 };
  const fixture = await makeFixture(clock, (directory) => shortIssuer(directory, expiresAt));
  const retained = [];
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
    const view = hub.url.origin + scope + "/view";
    const engines = [["chromium", chromium], ["firefox", firefox]];
    const browserEvidence = {};
    const afterProfiles = {};
    for (const [engine, launcher] of engines) {
      const executablePath = launcher.executablePath();
      const profile = await browserProfile(engine, fixture, executablePath, engine + "-before-cutoff");
      afterProfiles[engine] = await browserProfile(engine, fixture, executablePath, engine + "-after-cutoff");
      const pageProxy = await hubProxy(() => hub);
      const tunnels = trackTunnels(pageProxy, hub.url.host);
      const log = "retained-cutoff-" + engine;
      const probe = { engine, proxy: pageProxy, tunnels, log };
      retained.push(probe);
      const context = await attachHubBrowser(launcher, { engine, fixture, hub, proxy: pageProxy, executablePath, profile,
        env: firefoxLogging(engine, fixture, log) });
      probe.context = context;
      const page = await context.newPage();
      const document = await page.goto(hub.url.href, { timeout: 7_000 });
      assert.equal(document?.status(), 200);
      const details = await document.securityDetails();
      assert.equal(details?.validTo * 1000, expiresAt);
      assert.equal(details?.subjectName, hub.url.hostname);
      await page.locator("#read-status").getByText("Fresh", { exact: true }).waitFor({ timeout: 7_000 });
      const link = page.getByRole("link", { name: "Open Claude connection", exact: true });
      const open = new URL(await link.evaluate((anchor) => anchor.href));
      probe.open = open.href;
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
      probe.page = await context.newPage();
      const retainedDocument = await probe.page.goto(hub.url.href, { timeout: 7_000 });
      assert.equal(retainedDocument?.status(), 200);
      await page.close();
      await probe.page.bringToFront();
      await probe.page.locator("#read-status .fresh").waitFor({ timeout: 7_000 });
      await probe.page.getByRole("link", { name: "Open Claude connection", exact: true }).waitFor({ timeout: 7_000 });
    }

    await Bun.sleep(Math.max(0, expiresAt - 6_000 - Date.now()));
    await Promise.all(retained.map(async (probe) => {
      const { page } = probe;
      const before = await page.locator("#read-status time").getAttribute("datetime");
      const [response] = await Promise.all([
        page.waitForResponse((response) => response.url() === view && response.status() === 200, { timeout: 5_000 }),
        refresh(page),
      ]);
      const snapshot = await response.json();
      assert.equal(snapshot.state, "fresh");
      assert.equal(snapshot.revision, pairing.revision);
      assert.ok(snapshot.remainingMs > 0);
      await page.waitForFunction((previous) =>
        document.querySelector("#read-status time")?.getAttribute("datetime") !== previous, before, { timeout: 5_000 });
      await page.getByRole("link", { name: "Open Claude connection", exact: true }).waitFor({ timeout: 5_000 });
      probe.lastRead = await page.locator("#read-status time").getAttribute("datetime");
      assert.ok(probe.lastRead);
      probe.report = await readRetainedReport(page);
      assert.deepEqual(probe.report, ["Cookie wait", ["cookie: narrow", "cookie:  park"]]);
      assert.ok(Date.now() < expiresAt, `${probe.engine} did not refresh before certificate expiry`);
    }));

    await Bun.sleep(Math.max(0, expiresAt + 1_100 - Date.now()));
    assert.deepEqual(await call(lookup("question")), confirmed);
    // A request reaching the application would persist these new clock values.
    clock.wallMs += 5_000;
    clock.continuousMs += 5_000;
    const stored = new Database(join(fixture.directory, "dashboard.sqlite"), { readonly: true });
    const storedState = () => stored.query("SELECT value FROM state WHERE singleton = 1").get().value;
    const beforeRefresh = storedState();
    const observed = {};
    try {
      try {
        const results = await Promise.allSettled(retained.map(async (probe) => {
          const { engine, page, tunnels } = probe;
          await page.locator("#read-status .fresh").waitFor({ timeout: 3_000 });
          const closedTunnels = await tunnels.drop();
          assert.ok(closedTunnels > 0, `No existing ${engine} TLS tunnel was present at cutoff`);
          const before = tunnels.total;
          await retainRefreshBody(page, view);
          const [outcome] = await Promise.all([observeRefresh(page, view), refresh(page)]);
          assert.ok(tunnels.total > before, `${engine} did not open a new connection through the proxy`);
          const record = { closedTunnels, newTunnels: tunnels.total - before };
          if (outcome.response) {
            probe.expiryResponse = await page.evaluate(() => window.cutoffRefreshBody);
            assert.ok(probe.expiryResponse, `${engine}'s real refresh did not return JSON`);
            Object.assign(record, { httpStatus: outcome.response.status(), responseFields: Object.keys(probe.expiryResponse).sort() });
          } else {
            record.transportError = outcome.request.failure()?.errorText ?? "";
          }
          observed[engine] = record;
        }));
        const failure = results.find((result) => result.status === "rejected");
        if (failure) throw failure.reason;
      } finally {
        await writeFile(join(captures, "retained-refresh-observed.json"), JSON.stringify({
          engines: observed, applicationClockChanged: storedState() !== beforeRefresh,
        }, null, 2) + "\n", { flag: "wx" });
      }

      const refusal = { schemaVersion: 1, reason: "certificate_expired" };
      for (const { engine, page, log, report, lastRead, open, expiryResponse } of retained) {
        const outcome = observed[engine];
        let transport = {};
        if (outcome.httpStatus !== undefined) {
          assert.equal(outcome.httpStatus, 503, `${engine} received application data over a retained TLS session`);
          assert.deepEqual(expiryResponse, refusal);
          const replay = await page.evaluate(async (url) => {
            const response = await fetch(url, { cache: "no-store", redirect: "manual" });
            return { status: response.status, location: response.headers.get("location"), body: await response.json() };
          }, open);
          assert.deepEqual(replay, { status: 503, location: null, body: refusal });
          transport = { refusalStatus: 503, savedLinkStatus: replay.status };
        } else {
          transport = await expiryDetails(engine, outcome.transportError, fixture, log);
        }
        await page.locator("#read-status .stale").waitFor({ timeout: 5_000 });
        const status = "Showing the last report. Native chat links are disabled.";
        assert.ok(await page.locator("#read-status").getByText(status, { exact: true }).isVisible());
        assert.equal(await page.locator("#read-status time").getAttribute("datetime"), lastRead);
        assert.deepEqual(await readRetainedReport(page), report);
        assert.equal(await page.locator("[data-native-chat][href]").count(), 0);
        assert.equal(await page.locator('[data-hub-question="cookie"] [data-native-chat]').getAttribute("aria-disabled"), "true");
        browserEvidence[engine].retainedPage = { state: "Stale", status, lastRead, question: report[0],
          choicesRetained: report[1].length, activeLinks: 0, closedTunnels: outcome.closedTunnels,
          newTunnels: outcome.newTunnels, ...transport };
        await page.screenshot({ path: join(captures, engine + "-tls-stale.png"), fullPage: true });
      }
      assert.equal(storedState(), beforeRefresh, "An expired browser request advanced the application's stored clock");
    } finally { stored.close(); }
    for (const [engine, launcher] of engines) {
      const executablePath = browserEvidence[engine].executablePath;
      const profile = afterProfiles[engine];
      const log = "cutoff-firefox";
      const env = firefoxLogging(engine, fixture, log);
      const context = await attachHubBrowser(launcher, { engine, fixture, hub, proxy, executablePath, profile, env });
      try {
        const page = await context.newPage();
        const responses = [];
        page.on("response", (response) => {
          if (response.url().startsWith(hub.url.origin + "/")) responses.push(response.status());
        });
        const checkedAt = Date.now();
        assert.ok(checkedAt > expiresAt);
        let transportError;
        await assert.rejects(page.goto(hub.url.href, { timeout: 7_000 }), (error) => {
          transportError = error.message;
          return expiryPattern(engine).test(transportError);
        });
        const reason = await expiryDetails(engine, transportError, fixture, log);
        assert.deepEqual(responses, []);
        browserEvidence[engine].after = { checkedAt, httpResponses: responses.length, ...reason };
      } finally { await context.close(); }
    }
    assert.deepEqual(await call(lookup("question")), confirmed);
    await writeFile(join(captures, "tls-cutoff.json"), JSON.stringify({
      issuerExpiry: issuer.validTo, leafExpiry: leaf.validTo, fingerprint256: leaf.fingerprint256,
      reportRevision: pairing.revision, pairingStillAuthorized: true, engines: browserEvidence,
    }, null, 2) + "\n", { flag: "wx" });
  } finally {
    await Promise.allSettled(retained.map((probe) => probe.context?.close()));
    for (const probe of retained) probe.proxy.close();
    hub?.close();
    proxy?.close();
    await fixture.close();
  }
}
