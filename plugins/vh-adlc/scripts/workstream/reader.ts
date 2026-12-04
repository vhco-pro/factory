import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readSnapshotIfPresent, type Question, type Snapshot } from "./ledger";
import { readMarkdownLedgerView, type MarkdownLedger } from "./markdown-ledger";
import { claudeChatLink, type ChatLink, type ConfirmedReply, type ReplyDelivery } from "./replies";

export type WorkstreamSource = {
  workspaceId: string;
  workstreamId: string;
  ledgerUrl?: string;
  demo?: boolean;
  pollIntervalMs?: number;
  replies?: ReplyDelivery;
  chatLinks?: readonly ChatLink[];
  ownerConfirmedReplyDestination?: boolean;
  readLedger(): Promise<string | MarkdownLedger>;
  readLedgerForReply?(): Promise<string | MarkdownLedger>;
};

export type DashboardView = {
  state: "current" | "stale" | "legacy" | "unavailable";
  snapshot: Snapshot | null;
  format?: "github-markdown";
  replyProblems?: ReturnType<typeof readMarkdownLedgerView>["replyProblems"];
  replyApprovals?: Record<string, ReplyApproval>;
  replyTo?: ChatLink;
  chatLinks?: ChatLink[];
  lastReadAt: string | null;
  ledgerUrl?: string;
  demo?: boolean;
};

type ReplyApproval = {
  tokens?: Record<number, string>;
  blocked?: string;
  unsafeCodePoints?: string[];
  unsafeOptions?: number[];
};

const username = "owner";
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const changedLedger = "The ledger changed or could not be checked. Refresh before sending.";
const unavailableHistory = "Earlier replies could not be reconciled. Open the chat to answer.";
const heldReply = "A send was already attempted or is in progress. Check the chat before replying again.";
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const securityHeaders = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

function authenticate(header: string | null, expected: Buffer) {
  if (!header?.toLowerCase().startsWith("basic ")) return null;
  return timingSafeEqual(digest(header.slice(6)), expected) ? { id: username } : null;
}

function authorizedStream(viewer: { id: string }, query: URLSearchParams, source: WorkstreamSource) {
  if (viewer.id !== username) return false;
  for (const key of query.keys()) {
    if ((key !== "workspace" && key !== "workstream") || query.getAll(key).length !== 1) return false;
  }
  return (query.get("workspace") ?? source.workspaceId) === source.workspaceId
    && (query.get("workstream") ?? source.workstreamId) === source.workstreamId;
}

function response(body: BodyInit, type: string, status = 200, headers: Record<string, string> = {}) {
  return new Response(body, {
    status,
    headers: { ...securityHeaders, "Content-Type": type, ...headers },
  });
}

function unsafeCharacters(fields: (string | null | undefined)[]) {
  const found = new Set<string>();
  for (const field of fields) {
    for (const character of field ?? "") {
      if (character !== " " && /[\p{White_Space}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Cs}]/u.test(character)) {
        found.add("U+" + character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0"));
      }
    }
  }
  return [...found];
}

function checkReplyUrl(url: string) {
  if (unsafeCharacters([url, decodeURIComponent(url)]).length) throw new Error("Unsafe Claude destination URL");
}

function replySafety(ask: Question, destination?: ChatLink) {
  const fields = [ask.title, ask.reason, ask.channel, ask.target, ask.recommendation, ask.source, destination?.label];
  const unsafeOptions = ask.options.flatMap(({ reply }, index) => unsafeCharacters([reply]).length ? [index] : []);
  const unsafeCodePoints = unsafeCharacters([...fields, ...ask.options.flatMap((option) => [
    option.label, option.detail, option.authorization, option.reply, option.replyChannel,
  ])]);
  return unsafeCodePoints.length ? { unsafeCodePoints, unsafeOptions } : undefined;
}

function confirmation(view: DashboardView, ask: Question, reply: string): ConfirmedReply {
  const format = view.format ?? "structured";
  const markdownTarget = view.format && /^(.*?) at ([a-f0-9]{7,40})$/i.exec(ask.target);
  return { askId: ask.id, reply, decision: { format, title: ask.title, target: markdownTarget ? markdownTarget[1] : ask.target,
    revision: ask.revision ?? (markdownTarget ? markdownTarget[2] : undefined), options: ask.options } };
}

export async function startReader(source: WorkstreamSource, transport?: {
  hostname: string;
  tls: Bun.TLSOptions;
  certificateExpired: () => boolean;
}) {
  if (!identifier.test(source.workspaceId) || !identifier.test(source.workstreamId)) {
    throw new Error("Invalid workspace or workstream ID");
  }
  if (transport && !/^[a-f0-9]{32}\.workstream\.localhost$/.test(transport.hostname)) {
    throw new Error("Invalid protected reader hostname");
  }
  if (source.ledgerUrl) {
    const url = URL.parse(source.ledgerUrl);
    if (url?.origin !== "https://github.com" || url.username || url.password) throw new Error("Invalid ledger link");
  }

  const chatLinks = source.chatLinks?.map(({ label, url }) => {
    checkReplyUrl(url);
    return claudeChatLink(url, label);
  });
  const replyTo = source.replies && { label: source.replies.label, url: source.replies.url };
  if (replyTo) {
    checkReplyUrl(replyTo.url);
    if (claudeChatLink(replyTo.url, "Verified chat").url !== replyTo.url) throw new Error("Use a canonical Claude destination URL");
  }
  const names = [...(chatLinks ?? []), ...(source.replies ? [source.replies] : [])]
    .map(({ label }) => label.toLowerCase());
  if (new Set(names).size !== names.length) throw new Error("Duplicate dashboard chat name");

  const [html, css, client] = await Promise.all([
    Bun.file(new URL("./index.html", import.meta.url)).text(),
    Bun.file(new URL("./dashboard.css", import.meta.url)).text(),
    Bun.build({ entrypoints: [fileURLToPath(new URL("./dashboard.ts", import.meta.url))], target: "browser" }),
  ]);
  const script = client.outputs[0];
  if (!client.success || !script) throw new Error("The dashboard could not be built");
  const js = await script.text();

  const password = randomBytes(18).toString("base64url");
  const auth = digest(Buffer.from(`${username}:${password}`).toString("base64"));
  const confirmationKey = randomBytes(32);
  type AcceptedLedger = Pick<DashboardView, "format" | "lastReadAt" | "replyProblems"> & { snapshot: Snapshot };
  let last: { view: AcceptedLedger; bodyDigest?: string } | undefined;
  let previous: AcceptedLedger | undefined;
  let pending: Promise<DashboardView> | undefined;
  let readOrder = 0;
  let cached: { view: DashboardView; nextReadAt: number; order: number } | undefined;
  const sourceDetails = {
    ...(source.ledgerUrl ? { ledgerUrl: source.ledgerUrl } : {}),
    ...(source.demo ? { demo: true } : {}),
    ...(chatLinks?.length ? { chatLinks } : {}),
    ...(replyTo ? { replyTo } : {}),
  };

  async function read(loader: WorkstreamSource["readLedger"]): Promise<DashboardView> {
    try {
      const ledger = await loader();
      const body = typeof ledger === "string" ? ledger : ledger.body;
      const structured = readSnapshotIfPresent(body);
      const markdown = !structured && typeof ledger !== "string" && source.ledgerUrl
        ? readMarkdownLedgerView(ledger, source.workstreamId, source.ledgerUrl) : null;
      const snapshot = structured ?? markdown?.snapshot;
      const format = markdown ? "github-markdown" : undefined;
      const bodyDigest = markdown ? digest(body).toString("hex") : undefined;
      const lastReadAt = new Date().toISOString();
      if (!snapshot) {
        if (last) throw new Error("The published snapshot disappeared");
        return { state: "legacy", snapshot: null, lastReadAt, ...sourceDetails };
      }
      if (snapshot.workstream.id !== source.workstreamId) throw new Error("Workstream identity changed");
      if (last && last.view.format === undefined && format !== undefined) throw new Error("The structured snapshot disappeared");
      if (last && last.view.format === format && (snapshot.revision < last.view.snapshot.revision ||
          (snapshot.revision === last.view.snapshot.revision && (bodyDigest !== last.bodyDigest ||
            JSON.stringify(snapshot) !== JSON.stringify(last.view.snapshot))))) {
        throw new Error("The published revision moved backwards or changed in place");
      }
      if (last && (last.view.snapshot.revision !== snapshot.revision || last.view.format !== format)) previous = last.view;
      const view: AcceptedLedger = { snapshot, lastReadAt, ...(format ? { format } : {}),
        ...(markdown && Object.keys(markdown.replyProblems).length ? { replyProblems: markdown.replyProblems } : {}) };
      last = { view, bodyDigest };
      return { state: "current", ...view, ...sourceDetails };
    } catch {
      if (last) return { state: "stale", ...last.view, ...sourceDetails };
      return { state: "unavailable", snapshot: null, lastReadAt: null, ...sourceDetails };
    }
  }

  async function readAndCache(loader: WorkstreamSource["readLedger"]) {
    const order = ++readOrder;
    const view = await read(loader);
    if (!cached || order > cached.order) cached = { view, order, nextReadAt: Date.now() + (source.pollIntervalMs ?? 0) };
    return view;
  }

  function checkLedger() {
    if (cached && Date.now() < cached.nextReadAt) return Promise.resolve(cached.view);
    pending ??= readAndCache(source.readLedger).finally(() => { pending = undefined; });
    return pending;
  }

  function explanation(view: DashboardView, ask: Question, safety = replySafety(ask, replyTo)) {
    const problem = view.replyProblems?.[ask.id];
    if (problem === "ambiguous") return "This question has ambiguous replies. Check the original decision.";
    if (problem) return "This question contains a malformed reply. Check the original decision.";
    if (safety) return "This question contains characters that cannot be confirmed safely. Open the chat to answer.";
    if (!replyTo) return undefined;
    if (ask.channel !== replyTo.label || (ask.channel === "Orchestrator chat" && !source.ownerConfirmedReplyDestination)) {
      return "This question has no verified matching answer channel.";
    }
    if (!source.readLedgerForReply || !source.replies?.withHold) return "Reply delivery could not be configured. Open the chat to answer.";
  }

  function token(view: DashboardView, ask: Question, option: number) {
    return createHmac("sha256", confirmationKey).update(JSON.stringify([
      source.ledgerUrl ?? null, source.workspaceId, source.workstreamId,
      view.format ?? "structured", view.snapshot!.revision, ask, option, ask.options[option],
      ask.options[option].reply, replyTo?.label, replyTo?.url,
    ])).digest("base64url");
  }

  async function approvalView(view: DashboardView): Promise<DashboardView> {
    const approvals: [string, ReplyApproval][] = [];
    for (const ask of view.snapshot?.asks ?? []) {
      const safety = replySafety(ask, replyTo);
      const blocked = explanation(view, ask, safety);
      if (blocked || safety) approvals.push([ask.id, { blocked, ...safety }]);
      else if (replyTo && view.state === "current" && (ask.status === undefined || ask.status === "open")) {
        const tokens: Record<number, string> = {};
        let limitation: string | undefined;
        for (const [option, choice] of ask.options.entries()) {
          if (choice.reply === undefined) continue;
          const permission = await source.replies?.check?.(confirmation(view, ask, choice.reply));
          if (permission === undefined || permission === "eligible") tokens[option] = token(view, ask, option);
          else limitation = permission === "duplicate" ? heldReply : unavailableHistory;
        }
        if (Object.keys(tokens).length) approvals.push([ask.id, { tokens }]);
        else if (limitation) approvals.push([ask.id, { blocked: limitation }]);
      }
    }
    return approvals.length ? { ...view, replyApprovals: Object.fromEntries(approvals) } : view;
  }

  function correspondingMarkdownQuestion(view: DashboardView, askId: string, revision: number) {
    if (!view.format || !previous?.format || previous.snapshot.revision !== revision) return;
    const earlier = previous.snapshot.asks?.find(({ id }) => id === askId);
    if (!earlier) return;
    const matches = view.snapshot?.asks?.filter(({ title, target }) => title === earlier.title && target === earlier.target);
    if (matches?.length === 1) return matches[0];
  }

  const certificateExpired = transport?.certificateExpired ?? (() => false);
  const expiredResponse = () => response("This dashboard certificate has expired. Restart the dashboard and use its new address.", "text/plain", 503);

  async function queueReply(request: Request, replies: ReplyDelivery) {
    const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return response("Expected JSON", "text/plain", 415);
    let input: unknown;
    try { input = await request.json(); } catch { return response("Invalid JSON", "text/plain", 400); }
    if (!input || typeof input !== "object" || Object.keys(input).length !== 4
        || !("askId" in input) || typeof input.askId !== "string" || !identifier.test(input.askId)
        || !("revision" in input) || typeof input.revision !== "number" || !Number.isSafeInteger(input.revision) || input.revision < 1
        || !("option" in input) || typeof input.option !== "number" || !Number.isSafeInteger(input.option) || input.option < 0
        || !("approvalToken" in input) || typeof input.approvalToken !== "string" || !tokenFormat.test(input.approvalToken)) {
      return response("Invalid question, revision, option or approval token", "text/plain", 422);
    }
    const { askId, revision, option, approvalToken } = input;
    const { readLedgerForReply } = source;
    if (!readLedgerForReply || !replies.withHold) return response(changedLedger, "text/plain", 409);
    if (certificateExpired()) return expiredResponse();
    const refuse = (message: string, status = 409) => ({ refused: response(message, "text/plain", status) });
    const result = await replies.withHold(async () => {
      if (certificateExpired()) return { refused: expiredResponse() };
      const latest = await readAndCache(readLedgerForReply);
      if (certificateExpired()) return { refused: expiredResponse() };
      const snapshot = latest.snapshot;
      if (latest.state !== "current" || !snapshot) return refuse(changedLedger);
      const ask = snapshot.asks?.find(({ id, status }) => id === askId && (status === undefined || status === "open"));
      // A regenerated Markdown ID can explain a refusal. It never authorizes the new choice.
      const current = ask ?? correspondingMarkdownQuestion(latest, askId, revision);
      const blocked = current && explanation(latest, current);
      if (blocked) return refuse(blocked);
      if (!ask || revision !== snapshot.revision) return refuse(changedLedger);
      const reply = ask.options[option]?.reply;
      if (reply === undefined) return refuse("This choice has no exact reply in the current ledger.", 422);
      if (!timingSafeEqual(Buffer.from(approvalToken), Buffer.from(token(latest, ask, option)))) return refuse(changedLedger);
      return confirmation(latest, ask, reply);
    });
    if (typeof result === "object") return result.refused;
    switch (result) {
      case "queued": return response('{"status":"queued"}', "application/json", 202);
      case "duplicate": return response(heldReply, "text/plain", 409);
      case "continuity_unknown": return response(unavailableHistory, "text/plain", 409);
      case "rejected": return response("The sender declined before starting Claude. Check the configured chat and try again.", "text/plain", 502);
      case "unknown": return response("Delivery could not be confirmed. Check the chat before replying again.", "text/plain", 502);
    }
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    ...(transport ? { tls: transport.tls } : {}),
    development: false,
    maxRequestBodySize: 4096,
    async fetch(request, running) {
      if (certificateExpired()) return expiredResponse();
      const host = `${transport?.hostname ?? "127.0.0.1"}:${running.port}`;
      const expectedOrigin = `${transport ? "https" : "http"}://${host}`;
      const origin = request.headers.get("origin");
      const site = request.headers.get("sec-fetch-site");
      if (request.headers.get("host") !== host) return response("Unknown host", "text/plain", 403);
      if ((origin !== null && origin !== expectedOrigin) || (site !== null && site !== "same-origin" && site !== "none")) {
        return response("Foreign origin", "text/plain", 403);
      }

      const viewer = authenticate(request.headers.get("authorization"), auth);
      if (!viewer) {
        return response("Sign-in required", "text/plain", 401, { "WWW-Authenticate": 'Basic realm="vh-adlc Workstreams", charset="UTF-8"' });
      }

      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/api/replies" && source.replies) {
        if (origin !== expectedOrigin) return response("Same-origin reply required", "text/plain", 403);
        if (!authorizedStream(viewer, url.searchParams, source)) return response("Workstream unavailable", "text/plain", 404);
        return queueReply(request, source.replies);
      }
      if (request.method !== "GET") return response("Method not allowed", "text/plain", 405, { Allow: "GET" });
      switch (url.pathname) {
        case "/": return response(html, "text/html; charset=utf-8");
        case "/dashboard.css": return response(css, "text/css; charset=utf-8");
        case "/dashboard.js": return response(js, "text/javascript; charset=utf-8");
        case "/api/snapshot": {
          if (!authorizedStream(viewer, url.searchParams, source)) return response("Workstream unavailable", "text/plain", 404);
          const view = await approvalView(await checkLedger());
          if (certificateExpired()) return expiredResponse();
          return response(JSON.stringify(view), "application/json; charset=utf-8");
        }
        default: return response("Not found", "text/plain", 404);
      }
    },
  });
  return { server, username, password };
}
