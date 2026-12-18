import { closeSync, existsSync, openSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { validateHubReport, type HubReport } from "./ledger";
import { publicLedger } from "./public-ledger";
import type { PrivateView } from "./view";
import { privateWorkspace, streamConfig } from "./private-api";
import { reportStore } from "./store";
import { dispatchJournal } from "./dispatch";
import { rehearseReply, rehearsalChoices } from "./rehearsal";
import { decisionEvidence, readContext, type ContextInventory } from "./context";
import { projectCanvas } from "./canvas-projection";
import { coordinatorConfig, coordinatorInbox } from "./coordinator-inbox";

type ServerConfig = {
  origin: URL;
  assetRoot: string;
  source?: (fresh?: boolean) => Promise<HubReport>;
  ledgerUrl?: string;
  repository?: string;
  privateApi?: (request: Request) => Promise<Response>;
  privateScope?: string;
  password?: string;
  intervalMs?: number;
  clock?: () => number;
  rehearsalOrigin?: string;
  context?: ContextInventory;
  coordinator?: ReturnType<typeof coordinatorInbox>;
  coordinatorUnavailableFor?: string;
};

const scope = "/api/v1/local/mac";
const marker = "<!-- private dashboard configuration -->";
const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

export function factoryHandler(config: ServerConfig) {
  const clock = config.clock ?? Date.now;
  const period = config.intervalMs ?? 90_000;
  const ledger = config.ledgerUrl && new URL(config.ledgerUrl);
  const repository = ledger ? ledger.origin + ledger.pathname.replace(/\/issues\/\d+$/, "") : config.repository;
  const credential = config.password ? Buffer.from("Basic " + Buffer.from("owner:" + config.password).toString("base64")) : null;
  let retained: { report: HubReport; readAt: number; revision: number } | undefined;
  let refresh: Promise<void> | undefined;
  let refreshAfter = 0;
  let failed = false;

  function update() {
    if (refresh || clock() < refreshAfter) return refresh;
    const source = config.source;
    if (!source) return;
    refresh = (async () => {
      try {
        const report = await source();
        const changed = !retained || JSON.stringify(report) !== JSON.stringify(retained.report);
        retained = { report, readAt: clock(), revision: (retained?.revision ?? 0) + Number(changed) };
        failed = false;
      } catch {
        failed = true;
      } finally {
        refreshAfter = clock() + period;
        refresh = undefined;
      }
    })();
    return refresh;
  }

  const response = (body: BodyInit | null, type: string, status = 200) =>
    new Response(body, { status, headers: { ...headers, "Content-Type": type } });

  return async (request: Request): Promise<Response> => {
    const requestUrl = new URL(request.url);
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    const navigation = requestUrl.pathname === "/" && request.method === "GET" && request.headers.get("sec-fetch-mode") === "navigate";
    const rehearsal = !config.coordinator && !config.coordinatorUnavailableFor && config.rehearsalOrigin && requestUrl.pathname === "/api/v1/rehearsal";
    if (requestUrl.host !== config.origin.host || (origin && origin !== (rehearsal ? config.rehearsalOrigin : config.origin.origin)) ||
        (!navigation && site !== null && site !== "same-origin" && site !== "none")) return response("Forbidden", "text/plain", 403);
    const coordinator = config.coordinator;
    if (coordinator && requestUrl.pathname.startsWith(scope + "/coordinator/")) {
      const action = requestUrl.pathname.slice((scope + "/coordinator/").length);
      if (request.method !== "POST") return response("Method not allowed", "text/plain", 405);
      if (action === "confirm") {
        if (origin !== config.origin.origin || !coordinator.owner(request) || request.headers.get("X-Factory-Coordinator-Confirm") !== "yes")
          return response("Forbidden", "text/plain", 403);
      } else if (!coordinator.adapter(request)) return response("Forbidden", "text/plain", 403);
      try {
        if (!request.headers.get("content-type")?.startsWith("application/json")) return response("JSON required", "text/plain", 422);
        const reader = request.body?.getReader();
        if (!reader) return response("JSON required", "text/plain", 422);
        let body = "";
        const decoder = new TextDecoder("utf-8", { fatal: true });
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          body += decoder.decode(part.value, { stream: true });
          if (body.length > 4096) { await reader.cancel(); return response("Too large", "text/plain", 413); }
        }
        body += decoder.decode();
        let data: Record<string, unknown>;
        try { data = JSON.parse(body); } catch { return Response.json({ error: "invalid_request", field: "body" }, { status: 422, headers }); }
        if (!data || typeof data !== "object" || Array.isArray(data)) return response("Invalid request", "text/plain", 422);
        if (action === "ack") {
          if (typeof data.key !== "string" || !/^[a-f0-9]{64}$/.test(data.key)) return Response.json({ error: "invalid_request", field: "key" }, { status: 422, headers });
          if (typeof data.id !== "string") return Response.json({ error: "invalid_request", field: "id" }, { status: 422, headers });
          const receipt = coordinator.ack(data.key, data.id);
          return Response.json(receipt ?? { error: "unknown_attempt" }, { status: receipt ? 200 : 409, headers });
        }
        if (action === "poll" && !coordinator.hasPending()) return Response.json({ waiting: true }, { headers });
        if (!config.source || !["confirm", "poll"].includes(action)) return response("Not found", "text/plain", 404);
        if (action === "confirm") {
          if (typeof data.key !== "string" || !/^[a-f0-9]{64}$/.test(data.key)) return Response.json({ error: "invalid_request", field: "key" }, { status: 422, headers });
          if (typeof data.choiceId !== "string" || !/^[a-zA-Z0-9_.-]{1,96}$/.test(data.choiceId)) return Response.json({ error: "invalid_request", field: "choiceId" }, { status: 422, headers });
          if (typeof data.proof !== "string" || !/^[a-f0-9]{64}$/.test(data.proof)) return Response.json({ error: "invalid_request", field: "proof" }, { status: 422, headers });
        }
        // Confirm and release against a fresh source observation, even if a cached browser report is still fresh.
        const report = await config.source(true);
        if (action === "confirm") {
          const receipt = coordinator.confirm(report, data.key, data.choiceId, data.proof);
          return Response.json(receipt ?? { error: "decision_changed" }, { status: receipt ? 200 : 409, headers });
        }
        return Response.json(coordinator.take(report) ?? { waiting: true }, { headers });
      } catch {
        return Response.json({ error: "coordinator_unavailable" }, { status: 503, headers });
      }
    }
    if (rehearsal) {
      if (origin !== config.rehearsalOrigin) return response("Forbidden", "text/plain", 403);
      if (request.method !== "POST") return response("Method not allowed", "text/plain", 405);
      const choice = request.headers.get("x-factory-rehearsal-choice");
      if (!choice || request.body) return Response.json({ error: "invalid_choice" }, { status: 422, headers });
      const receipt = rehearseReply(choice);
      return Response.json(receipt ?? { error: "invalid_choice" }, { status: receipt ? 200 : 422, headers });
    }
    if (config.privateApi && requestUrl.pathname.startsWith("/api/")) return config.privateApi(request);
    const serviceId = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/;
    const selectedWorkspace = requestUrl.searchParams.get("workspace");
    const selectedWorkstream = requestUrl.searchParams.get("workstream");
    if (config.privateApi && (selectedWorkspace !== null || selectedWorkstream !== null) &&
        !(selectedWorkspace && selectedWorkstream && serviceId.test(selectedWorkspace) && serviceId.test(selectedWorkstream))) {
      return response("Invalid workstream", "text/plain", 400);
    }
    const selection = config.privateApi && selectedWorkspace && selectedWorkstream;
    let selectedScope = selection ? `/api/v1/${selectedWorkspace}/${selectedWorkstream}` : config.privateScope;
    if (config.privateApi && config.privateScope && (requestUrl.pathname === "/" || requestUrl.pathname === "/dashboard-config.js")) {
      const authorizedHeaders = { authorization: request.headers.get("authorization") ?? "" };
      if (!selection) {
        const scopes = await config.privateApi(new Request(new URL("/api/v1/workstreams", requestUrl), { headers: authorizedHeaders }));
        if (!scopes.ok) return scopes;
        const { workstreams } = await scopes.json() as { workstreams: { workspace: string; workstream: string }[] };
        const first = workstreams[0];
        if (first) selectedScope = `/api/v1/${first.workspace}/${first.workstream}`;
      }
      const membership = await config.privateApi(new Request(new URL(selectedScope + "/view", requestUrl), { headers: authorizedHeaders }));
      if (!membership.ok) return membership;
    }
    if (credential) {
      const provided = Buffer.from(request.headers.get("authorization") ?? "");
      if (provided.length !== credential.length || !timingSafeEqual(provided, credential)) {
        return new Response("Sign in to Factory", { status: 401, headers: { ...headers, "WWW-Authenticate": 'Basic realm="Factory", charset="UTF-8"' } });
      }
    }
    if (request.method !== "GET") return new Response("Read-only workspace", { status: 405, headers: { ...headers, Allow: "GET" } });
    switch (requestUrl.pathname) {
      case "/health": return response("ok\n", "text/plain");
      case "/": {
        const html = await Bun.file(join(config.assetRoot, "src/public/index.html")).text();
        const query = selection ? `?workspace=${selectedWorkspace}&amp;workstream=${selectedWorkstream}` : "";
        return response(html.replace(marker, `<script src="/dashboard-config.js${query}"></script>`), "text/html; charset=utf-8");
      }
      case "/dashboard.css": return response(Bun.file(join(config.assetRoot, "src/public/dashboard.css")), "text/css; charset=utf-8");
      case "/dashboard.js": return response(Bun.file(join(config.assetRoot, "dist/dashboard.js")), "text/javascript; charset=utf-8");
      case "/dashboard-config.js": return response(`window.workstreamHub = ${JSON.stringify({ scope: selectedScope ?? scope, repository,
        ledger: config.ledgerUrl, preview: !config.privateApi, rehearsal: !config.coordinator && !config.coordinatorUnavailableFor && config.rehearsalOrigin && rehearsalChoices })};`,
        "text/javascript; charset=utf-8");
      case scope + "/view": {
        if (!retained) await update();
        else void update();
        if (!retained) return Response.json({ reason: "source_unavailable" }, { status: 503, headers });
        const remainingMs = failed ? 0 : Math.max(0, period * 2 - (clock() - retained.readAt));
        const inventory = config.context ?? readContext(undefined, retained.report.workstreamId);
        const view: PrivateView = { schemaVersion: 1, storeId: "factory-preview", grantId: null, revision: retained.revision,
          report: retained.report, pairings: [], state: remainingMs ? "fresh" : "stale", remainingMs,
          ...(coordinator?.owner(request) ? { coordinator: coordinator.view(retained.report, Boolean(remainingMs)) } : {}),
          ...(config.coordinatorUnavailableFor && request.headers.get("Tailscale-User-Login") === config.coordinatorUnavailableFor ? { coordinatorUnavailable: true } : {}),
          context: { ...decisionEvidence(retained.report, inventory, clock()),
            canvas: projectCanvas(retained.report, inventory, clock(), config.ledgerUrl) } };
        return Response.json(view, { headers });
      }
      default: return response("Not found", "text/plain", 404);
    }
  };
}

if (import.meta.main) {
  const env = Bun.env;
  if (Bun.argv[2] === "init-dispatch-journal") {
    const [location, marker] = Bun.argv.slice(3);
    if (!location || !marker || Bun.argv.length !== 5 || resolve(location) === resolve(marker)) {
      throw new Error("Supply the private journal and separate marker paths once, during first setup");
    }
    process.umask(0o077);
    closeSync(openSync(location, "wx", 0o600));
    closeSync(openSync(marker, "wx", 0o600));
    dispatchJournal(location, true, marker).close();
    process.exit(0);
  }
  const port = Number(env.FACTORY_PORT ?? "4329");
  const origin = new URL(env.FACTORY_ORIGIN ?? "http://127.0.0.1:" + port);
  const ledgerUrl = env.FACTORY_LEDGER;
  const fixture = env.FACTORY_REPORT_FILE;
  const configFile = env.FACTORY_ACCESS_FILE;
  if ([ledgerUrl, fixture, configFile].filter(Boolean).length !== 1) throw new Error("Configure exactly one report source");
  if (configFile && !env.FACTORY_STORE) throw new Error("Configure a private store for publication");
  const ledger = ledgerUrl && /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)$/.exec(ledgerUrl);
  if (ledgerUrl && !ledger) throw new Error("Expected a GitHub issue URL");
  if (env.FACTORY_PUBLIC_CONTEXT_FILE && !ledger) throw new Error("Public context requires the public ledger mode");
  const context = env.FACTORY_PUBLIC_CONTEXT_FILE ? readContext(await Bun.file(env.FACTORY_PUBLIC_CONTEXT_FILE).json(), "mac") : undefined;
  if (context && ledger) {
    const root = `https://github.com/${ledger[1].toLowerCase()}/`;
    const addresses = [
      ...[...context.bindings, ...context.holdBindings].flatMap(({ subject, source }) => [subject, source.url]),
      ...context.rulings.flatMap(({ subject, source, relatedTo }) => [subject, source.url, ...(relatedTo ? [relatedTo.subject] : [])]),
      ...context.dependencies.flatMap(({ from, to, source }) => [from, to, source.url]),
    ];
    if (addresses.some((address) => !address.toLowerCase().startsWith(root))) throw new Error("Public context must stay in the configured public repository");
  }
  const source = ledger ? publicLedger(`${ledger[1]}#${ledger[2]}`) : fixture ? async () => validateHubReport(await Bun.file(fixture).json()) : undefined;
  const password = env.FACTORY_PASSWORD_FILE ? (await Bun.file(env.FACTORY_PASSWORD_FILE).text()).trim() : undefined;
  if (fixture && (!password || password.length < 24)) throw new Error("Private fixture reads require a separate access credential");
  if (env.FACTORY_PASSWORD_FILE && !password) throw new Error("Access credential file is empty");
  const repository = env.FACTORY_REPOSITORY;
  if (repository && !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new Error("Expected a GitHub repository URL");
  const streams = configFile ? streamConfig(await Bun.file(configFile).json()) : undefined;
  const rehearsalOrigin = env.FACTORY_REHEARSAL_ORIGIN;
  if (rehearsalOrigin && (!ledger || URL.parse(rehearsalOrigin)?.origin !== rehearsalOrigin || !rehearsalOrigin.startsWith("https://"))) {
    throw new Error("A reply rehearsal requires an explicit HTTPS browser origin and the public ledger");
  }
  const storePath = env.FACTORY_STORE;
  if (storePath) process.umask(0o077);
  const journalPath = env.FACTORY_DISPATCH_JOURNAL;
  const markerPath = env.FACTORY_DISPATCH_MARKER;
  let journal: ReturnType<typeof dispatchJournal> | undefined;
  if (journalPath || markerPath) {
    if (!streams || !storePath || !journalPath || !markerPath || origin.protocol !== "https:") {
      throw new Error("Delivery requires private HTTPS, a dispatch journal and its independent marker");
    }
    const paths = [storePath, journalPath, markerPath];
    const files = paths.filter(existsSync).map((path) => {
      const { dev, ino } = statSync(path, { bigint: true });
      return `${dev}:${ino}`;
    });
    if (new Set(paths.map((path) => resolve(path))).size !== 3 || new Set(files).size !== files.length) {
      throw new Error("The report store, journal and marker must be separate files");
    }
    try {
      journal = dispatchJournal(journalPath, false, markerPath);
    } catch {
      console.error("Factory delivery is disabled. The dispatch journal and retained claim marker could not be verified.");
    }
  }
  const privateApi = streams && storePath && privateWorkspace(reportStore(storePath), { streams, origin: origin.origin, journal }) || undefined;
  const first = streams?.[0];
  const coordinatorPath = env.FACTORY_COORDINATOR_CONFIG;
  const coordinatorJournal = env.FACTORY_COORDINATOR_JOURNAL;
  const coordinatorMarker = env.FACTORY_COORDINATOR_MARKER;
  let coordinator: ReturnType<typeof coordinatorInbox> | undefined;
  let coordinatorUnavailableFor: string | undefined;
  if (coordinatorPath || coordinatorJournal || coordinatorMarker) {
    if (!ledgerUrl || !coordinatorPath || !coordinatorJournal || !coordinatorMarker || origin.protocol !== "https:" ||
        resolve(coordinatorJournal) === resolve(coordinatorMarker)) throw new Error("Coordinator requires the enrolled HTTPS ledger, journal and marker");
    const enrollment = coordinatorConfig(await Bun.file(coordinatorPath).json(), ledgerUrl);
    try { coordinator = coordinatorInbox(enrollment, coordinatorJournal, coordinatorMarker); }
    catch { coordinatorUnavailableFor = enrollment.ownerLogin; console.error("Factory coordinator delivery is disabled: journal recovery required."); }
  }
  const server = Bun.serve({ hostname: env.FACTORY_BIND ?? "127.0.0.1", port,
    fetch: factoryHandler({ assetRoot: env.FACTORY_ASSET_ROOT ?? process.cwd(), source, origin, ledgerUrl, password, repository, privateApi, rehearsalOrigin, context, coordinator, coordinatorUnavailableFor,
      privateScope: first && `/api/v1/${first.workspace}/${first.workstream}` }) });
  console.log(`Factory listening on ${server.hostname}:${server.port}`);
}
