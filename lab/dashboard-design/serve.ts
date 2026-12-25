// Loopback-only server for the dashboard design lab.
//
//   bun lab/dashboard-design/serve.ts
//
// It runs Factory's own private API on an in-memory store, publishes the lab
// reports through it, and serves four designs that read the resulting
// PrivateView. /current is the shipped dashboard, unchanged, on the same data.
// The lab is read-only: it forwards GET requests only and holds fixture data.
import { fileURLToPath } from "node:url";
import { dispatchJournal } from "../../src/dispatch";
import { privateWorkspace, streamConfig } from "../../src/private-api";
import { factoryHandler } from "../../src/server";
import { reportStore } from "../../src/store";
import { busy, fixture, quiet, scenarios, type Scenario } from "./scenarios";

const here = new URL("./", import.meta.url);
const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.FACTORY_LAB_PORT ?? 8983);
const origin = `http://127.0.0.1:${port}`;
const [owner, publisher] = ["lab-owner-fixture-key-local", "lab-publisher-fixture-key-local"];
const variants = { d: "Desk", a: "Brief", b: "Rings", c: "Flow" } as const;
const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
};
const reply = (body: string, type: string, status = 200) => new Response(body, { status, headers: { ...headers, "Content-Type": type + "; charset=utf-8" } });
const file = (url: URL) => Bun.file(url).text();
async function bundle(entry: URL, outfile?: string) {
  const build = await Bun.build({ entrypoints: [fileURLToPath(entry)], target: "browser", ...(outfile ? { outdir: root + "dist" } : {}) });
  if (!build.success || !build.outputs[0]) throw new Error("Could not build " + entry.pathname + "\n" + build.logs.join("\n"));
  return build.outputs[0].text();
}

// The data: real reports through the real API. The "stale" stream allows a report age of
// three seconds and its report was observed two seconds ago, so it goes stale right after start.
const now = Date.now();
const data: Partial<Record<Scenario, ReturnType<typeof busy>>> = {
  busy: busy("busy", now), stale: busy("stale", now + 178_000), loading: busy("loading", now), quiet: quiet("quiet", now), fixture: fixture("fixture", now),
};
const streams = (["busy", "stale", "loading", "quiet", "fixture", "empty"] as const).map((workstream) => ({
  workspace: "lab", workstream, epoch: "lab", publisher, owner, ...(workstream === "stale" ? { maxAgeMs: 3000 } : {}),
  ...(data[workstream] ? { context: data[workstream].context } : {}) }));
const api = privateWorkspace(reportStore(":memory:"), { origin, streams: streamConfig(streams), journal: dispatchJournal(":memory:", true) });
for (const [workstream, entry] of Object.entries(data)) {
  const seeded = await api(new Request(`${origin}/api/v1/lab/${workstream}/reports`, { method: "POST",
    headers: { authorization: `Bearer ${publisher}`, "content-type": "application/json" },
    body: JSON.stringify({ protocol: 1, epoch: "lab", sequence: 1, report: entry.report }) }));
  if (!seeded.ok) throw new Error(`Could not publish ${workstream}: ${await seeded.text()}`);
}
await bundle(new URL("../../src/dashboard.ts", here), "dist");
const shipped = factoryHandler({ assetRoot: root, origin: new URL(origin), repository: data.busy!.repository, privateApi: api, privateScope: "/api/v1/lab/busy" });
const basic = "Basic " + Buffer.from("owner:" + owner).toString("base64");
/** Hands a read to the product's own handler as the fixture owner, whatever host the lab is reached on. */
const forward = (path: string, navigate = false) => shipped(new Request(origin + path, {
  headers: { authorization: basic, ...(navigate ? { "sec-fetch-mode": "navigate" } : {}) } }));

const shell = await file(new URL("shell.html", here));
const styles = { a: ["a"], b: ["graph", "radial", "b"], c: ["graph", "a", "c"], d: ["graph", "radial", "a", "d"] };
const assets = new Map<string, { body: string; type: string }>([["/lab/tokens.css", { body: await file(new URL("tokens.css", here)), type: "text/css" }]]);
for (const key of Object.keys(variants) as (keyof typeof variants)[]) {
  const sheets = await Promise.all(styles[key].map((name) => file(new URL(["graph", "radial"].includes(name) ? name + ".css" : `variants/${name}.css`, here))));
  assets.set(`/lab/${key}.css`, { body: sheets.join("\n"), type: "text/css" });
  assets.set(`/lab/${key}.js`, { body: await bundle(new URL(`variants/${key}.ts`, here)), type: "text/javascript" });
}
const isScenario = (value: string | null): value is Scenario => value !== null && Object.hasOwn(scenarios, value);

function index() {
  const pages = [...Object.keys(variants), "current"];
  const rows = Object.entries(scenarios).map(([key, label]) => `<tr><th scope="row">${label}</th>${pages.map((page) =>
    `<td><a href="${page === "current" ? "/current" : "/lab/" + page}?scenario=${key}">${page === "current" ? "Shipped" : page.toUpperCase()}</a></td>`).join("")}</tr>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Factory dashboard design lab</title><link rel="stylesheet" href="/lab/tokens.css"></head>
<body class="lab-index"><main>
<h1>Factory dashboard design lab</h1>
<p>Four designs for the workstream page and its Canvas. Each reads the view Factory's own API serves for a report published through it.
Pages follow your system theme. The bar on top of each page switches design, scenario and theme.</p>
<ul class="pitch">
<li><a href="/lab/d?scenario=busy"><strong>D. Desk</strong></a> The combined design and the one to look at first.</li>
<li><a href="/lab/a?scenario=busy"><strong>A. Brief</strong></a> A reading page: decisions, blocked work with its chain inline, running, queued, finished.</li>
<li><a href="/lab/b?scenario=busy"><strong>B. Rings</strong></a> Factory's radial Canvas kept and reworked: sectors by meaning, grouped fan-out, a persistent inspector.</li>
<li><a href="/lab/c?scenario=busy"><strong>C. Flow</strong></a> A left-to-right dependency map of the whole workstream with evidence on every arrow.</li>
<li><a href="/current?scenario=busy"><strong>Shipped</strong></a> Today's dashboard, unchanged, on the same data.</li>
</ul>
<table><caption>Every scenario in every design</caption><thead><tr><th scope="col">Scenario</th>${
    pages.map((page) => `<th scope="col">${page === "current" ? "Shipped" : page.toUpperCase()}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
</main></body></html>`;
}

const server = Bun.serve({
  hostname: "127.0.0.1", port, development: false,
  async fetch(request) {
    if (request.method !== "GET" && request.method !== "HEAD") return reply("The lab is read-only", "text/plain", 405);
    const url = new URL(request.url);
    const path = url.pathname.replace(/(.)\/$/, "$1");
    const named = url.searchParams.get("scenario");
    const scenario = isScenario(named) ? named : "busy";
    if (path === "/") return new Response(null, { status: 302, headers: { ...headers, Location: "/lab/d?scenario=busy" } });
    if (path === "/lab") return reply(index(), "text/html");
    if (path === "/favicon.ico") return new Response(null, { status: 204, headers });
    const asset = assets.get(path);
    if (asset) return reply(asset.body, asset.type);
    const key = path.startsWith("/lab/") ? path.slice(5) : "";
    if (Object.hasOwn(variants, key)) {
      const options = Object.entries(scenarios).map(([value, label]) => `<option value="${value}">${label}</option>`).join("");
      return reply(shell.replaceAll("{{key}}", key).replaceAll("{{name}}", variants[key as keyof typeof variants]).replace("{{scenarios}}", options), "text/html");
    }
    if (path === "/lab/view") {
      if (scenario === "error") return reply("Unavailable", "text/plain", 503);
      if (scenario === "loading" && url.searchParams.get("first") !== "0") await Bun.sleep(6000);
      return api(new Request(`${origin}/api/v1/lab/${scenario}/view`, { headers: { authorization: basic } }));
    }
    // The shipped dashboard: its page, assets and API reads, served by the product's handler.
    if (path === "/current") return forward(`/?workspace=lab&workstream=${scenario === "error" ? "busy" : scenario}`, true);
    if (path === "/dashboard.css" || path === "/dashboard.js" || path === "/dashboard-config.js" || path.startsWith("/api/")) return forward(path + url.search);
    return reply("Not found", "text/plain", 404);
  },
});
console.log(`Factory design lab on ${server.url.href}`);
