import { join } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { validateHubReport, type HubReport } from "./ledger";
import { publicLedger } from "./public-ledger";
import type { PrivateView } from "./view";

type ServerConfig = {
  origin: URL;
  assetRoot: string;
  source: () => Promise<HubReport>;
  ledgerUrl?: string;
  password?: string;
  intervalMs?: number;
  clock?: () => number;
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
  const repository = ledger ? ledger.origin + ledger.pathname.replace(/\/issues\/\d+$/, "") : undefined;
  const credential = config.password ? Buffer.from("Basic " + Buffer.from("owner:" + config.password).toString("base64")) : null;
  let retained: { report: HubReport; readAt: number; revision: number } | undefined;
  let refresh: Promise<void> | undefined;
  let refreshAfter = 0;
  let failed = false;

  function update() {
    if (refresh || clock() < refreshAfter) return refresh;
    refresh = (async () => {
      try {
        const report = await config.source();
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
    if (requestUrl.host !== config.origin.host || (origin && origin !== config.origin.origin) ||
        (site !== null && site !== "same-origin" && site !== "none")) return response("Forbidden", "text/plain", 403);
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
        const html = await Bun.file(join(config.assetRoot, "public/index.html")).text();
        return response(html.replace(marker, '<script src="/dashboard-config.js"></script>'), "text/html; charset=utf-8");
      }
      case "/dashboard.css": return response(Bun.file(join(config.assetRoot, "public/dashboard.css")), "text/css; charset=utf-8");
      case "/dashboard.js": return response(Bun.file(join(config.assetRoot, "dist/dashboard.js")), "text/javascript; charset=utf-8");
      case "/dashboard-config.js": return response(`window.workstreamHub = ${JSON.stringify({ scope, repository,
        ledger: config.ledgerUrl, preview: true })};`, "text/javascript; charset=utf-8");
      case scope + "/view": {
        if (!retained) await update();
        else void update();
        if (!retained) return Response.json({ reason: "source_unavailable" }, { status: 503, headers });
        const remainingMs = failed ? 0 : Math.max(0, period * 2 - (clock() - retained.readAt));
        const view: PrivateView = { schemaVersion: 1, storeId: "factory-preview", grantId: null, revision: retained.revision,
          report: retained.report, pairings: [], state: remainingMs ? "fresh" : "stale", remainingMs };
        return Response.json(view, { headers });
      }
      default: return response("Not found", "text/plain", 404);
    }
  };
}

if (import.meta.main) {
  const env = Bun.env;
  const port = Number(env.FACTORY_PORT ?? "4329");
  const origin = new URL(env.FACTORY_ORIGIN ?? "http://127.0.0.1:" + port);
  const ledgerUrl = env.FACTORY_LEDGER;
  const fixture = env.FACTORY_REPORT_FILE;
  if (Number(Boolean(ledgerUrl)) + Number(Boolean(fixture)) !== 1) throw new Error("Configure exactly one report source");
  const ledger = ledgerUrl && /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)$/.exec(ledgerUrl);
  if (ledgerUrl && !ledger) throw new Error("Expected a GitHub issue URL");
  const source = ledger ? publicLedger(`${ledger[1]}#${ledger[2]}`) : async () => validateHubReport(await Bun.file(fixture!).json());
  const password = env.FACTORY_PASSWORD_FILE ? (await Bun.file(env.FACTORY_PASSWORD_FILE).text()).trim() : undefined;
  if (fixture && (!password || password.length < 24)) throw new Error("Private fixture reads require a separate access credential");
  if (env.FACTORY_PASSWORD_FILE && !password) throw new Error("Access credential file is empty");
  const server = Bun.serve({ hostname: env.FACTORY_BIND ?? "127.0.0.1", port,
    fetch: factoryHandler({ assetRoot: env.FACTORY_ASSET_ROOT ?? process.cwd(), source, origin, ledgerUrl, password }) });
  console.log(`Factory listening on ${server.hostname}:${server.port}`);
}
