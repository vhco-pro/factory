import { createHash, timingSafeEqual } from "node:crypto";
import { archivedActivity, maxHubReportBytes, validateHubReport } from "./ledger";
import type { AttentionScope, FactoryReport, HistoryReport, PrivateView } from "./view";
import type { reportStore } from "./store";
import { ownerHolds, type RecordedRun } from "./history";
import { decisionDelivery, type DeliveryGrant } from "./delivery";
import type { dispatchJournal } from "./dispatch";
import { decisionEvidence, evidenceUrl, readContext, type ContextInventory } from "./context";
import { projectCanvas } from "./canvas-projection";
import { referenceAt } from "./forge";

const id = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/;
const path = /^\/api\/v1\/([^/]+)\/([^/]+)\/(view|reports|open|confirm|adapter|history|attention)$/;
const date = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/;
const sessionTtl = 2 * 60 * 60 * 1000;
const hash = (value: string) => createHash("sha256").update(value).digest();
const noCache = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

type Pairing = { id: string; questionId: string; digest: string; provider: "claude" | "codex"; url: string; choiceId?: string; label?: string };
type Stream = { workspace: string; workstream: string; epoch: string; owner: string; viewer?: string; publisher: string;
  maxAgeMs?: number; pairings?: Pairing[]; delivery?: DeliveryGrant[]; context?: ContextInventory };

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("object");
  return input as Record<string, unknown>;
}

function identifier(input: unknown): string {
  if (typeof input !== "string" || !id.test(input)) throw new Error("identifier");
  return input;
}

function token(input: unknown): string {
  if (typeof input !== "string" || !/^[a-zA-Z0-9_-]{24,160}$/.test(input)) throw new Error("credential");
  return input;
}

function nativePairings(input: unknown): Pairing[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 2000) throw new Error("pairings");
  const seen = new Set<string>();
  const ids = new Set<string>();
  return input.map((entry) => {
    const row = record(entry);
    const provider = row.provider;
    const digest = row.digest;
    const pairing = identifier(row.id);
    const questionId = identifier(row.questionId);
    const choiceId = row.choiceId === undefined ? undefined : identifier(row.choiceId);
    const label = row.label === undefined ? undefined : text(row.label, 120, "pairings.label");
    const slot = `${questionId}/${choiceId ?? ""}`;
    const destination = row.url;
    if (provider !== "claude" && provider !== "codex" || typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest) ||
        typeof destination !== "string" || seen.has(slot) || ids.has(pairing)) throw new Error("pairings");
    const valid = provider === "claude" ? /^https:\/\/claude\.ai\/code\/(session|cse)_[A-Za-z0-9]+$/ :
      /^codex:\/\/threads\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (!valid.test(destination) || /[\r\n]/.test(destination)) throw new Error("pairings.url");
    seen.add(slot);
    ids.add(pairing);
    return { id: pairing, questionId, digest, provider, url: destination, choiceId, label };
  });
}

export function streamConfig(input: unknown): Stream[] {
  if (!Array.isArray(input) || input.length === 0) throw new Error("Configure at least one scoped workstream");
  const seen = new Set<string>();
  const credentials = new Set<string>();
  const streams = input.map((entry) => {
    const row = record(entry);
    const scope = { workspace: identifier(row.workspace), workstream: identifier(row.workstream), epoch: identifier(row.epoch) };
    const key = `${scope.workspace}/${scope.workstream}`;
    if (seen.has(key)) throw new Error("Duplicate authorized workstream");
    seen.add(key);
    const owner = token(row.owner);
    const publisher = token(row.publisher);
    const viewer = row.viewer === undefined ? undefined : token(row.viewer);
    if (new Set([owner, publisher, viewer]).size !== 3) throw new Error("Use distinct role credentials");
    credentials.add(owner); credentials.add(publisher); if (viewer) credentials.add(viewer);
    const maxAgeMs = row.maxAgeMs;
    if (maxAgeMs !== undefined && (typeof maxAgeMs !== "number" || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1000 || maxAgeMs > sessionTtl)) {
      throw new Error("Invalid observation lifetime");
    }
    const pairings = nativePairings(row.pairings);
    const grants = row.delivery;
    if (grants !== undefined && (!Array.isArray(grants) || grants.length > 2000)) throw new Error("delivery");
    const delivery: DeliveryGrant[] = (grants ?? []).map((value: unknown) => {
      const grant = record(value);
      const pairing = identifier(grant.pairing);
      const target = pairings.find(({ id }) => id === pairing);
      if (!target) throw new Error("delivery.pairing");
      const session = identifier(grant.session);
      if (target.provider === "codex" && target.url.toLowerCase() !== `codex://threads/${session.toLowerCase()}`) {
        throw new Error("delivery.session does not match the approved Codex thread");
      }
      return { id: identifier(grant.id), device: text(grant.device, 120, "delivery.device"), credential: token(grant.credential),
        account: identifier(grant.account), session, nativeQuestion: identifier(grant.nativeQuestion), pairing };
    });
    if (new Set(delivery.map(({ id }) => id)).size !== delivery.length || new Set(delivery.map(({ pairing }) => pairing)).size !== delivery.length) {
      throw new Error("Duplicate delivery binding");
    }
    return { ...scope, maxAgeMs, owner, publisher, viewer, pairings, delivery, context: readContext(row.context, scope.workstream) };
  });
  for (const grant of streams.flatMap(({ delivery }) => delivery)) {
    if (credentials.has(grant.credential)) throw new Error("Use a separate credential for each delivery grant");
    credentials.add(grant.credential);
  }
  return streams;
}

function text(value: unknown, length: number, field: string) {
  if (typeof value !== "string" || !value.trim() || value.length > length || /[\u0000-\u0008\u000b-\u001f]/.test(value)) throw new Error(field);
  return value;
}

function readReport(value: unknown): FactoryReport {
  const { recordedRuns, observations, ...legacy } = record(value);
  const report: FactoryReport = validateHubReport(legacy);
  if (recordedRuns !== undefined) {
    if (!Array.isArray(recordedRuns) || recordedRuns.length > 2000) throw new Error("recordedRuns");
    const ids = new Set<string>();
    report.recordedRuns = recordedRuns.map((entry): RecordedRun => {
      const row = record(entry);
      const runId = identifier(row.id);
      if (ids.has(runId)) throw new Error("recordedRuns.id");
      ids.add(runId);
      const state = row.state;
      if (state !== "active" && state !== "done" && state !== "failed" && state !== "cancelled") throw new Error("recordedRuns.state");
      const time = row.time;
      if (time !== undefined && (typeof time !== "string" || !date.test(time) || !Number.isFinite(Date.parse(time)))) throw new Error("recordedRuns.time");
      const evidence = row.evidence === undefined ? undefined : URL.parse(text(row.evidence, 2000, "recordedRuns.evidence"));
      if (row.evidence !== undefined && (!evidence || evidence.protocol !== "https:" || evidence.username || evidence.password)) throw new Error("recordedRuns.evidence");
      const workItem = evidenceUrl(row.workItem);
      if (row.workItem !== undefined && (!workItem || !referenceAt(report.referenceRepository, workItem))) throw new Error("recordedRuns.workItem");
      return { id: runId, title: text(row.title, 500, "recordedRuns.title"), state, time, evidence: evidence?.href, workItem,
        device: row.device === undefined ? undefined : text(row.device, 200, "recordedRuns.device"),
        detail: row.detail === undefined ? undefined : text(row.detail, 8000, "recordedRuns.detail") };
    });
  }
  if (observations !== undefined) {
    const authorized = new Set([...report.deliveries, ...(report.recordedRuns ?? [])].map((entry) => entry.id));
    report.observations = Object.fromEntries(Object.entries(record(observations)).flatMap(([key, value]) => {
      if (!authorized.has(key)) throw new Error("observations.entry");
      const observation = record(value);
      if (!Array.isArray(observation.workstreams) || observation.workstreams.length === 0) throw new Error("observations.workstreams");
      const workstreams = [...new Set(observation.workstreams.map(identifier))].sort();
      const id = identifier(observation.id);
      const note = text(observation.note, 12_000, "observations.note");
      if (!workstreams.includes(report.workstreamId)) return [];
      return [[key, { id, workstreams, note }]];
    }));
  }
  return report;
}

function scopedHistory(report: FactoryReport, selected = new Set([report.workstreamId])): FactoryReport {
  const observations = Object.fromEntries(Object.entries(report.observations ?? {}).filter(([, entry]) =>
    entry.workstreams.includes(report.workstreamId) && entry.workstreams.every((id) => selected.has(id))));
  const scoped = <T extends { id: string; detail?: string }>(entries: T[]) => entries.map((entry) =>
    Object.hasOwn(observations, entry.id) && observations[entry.id].workstreams.length === 1 ? entry : { ...entry, detail: undefined });
  return { ...report, observations, deliveries: scoped(report.deliveries),
    recordedRuns: report.recordedRuns && scoped(report.recordedRuns) };
}

async function requestJson(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json" || !request.body) throw new Error("body");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxHubReportBytes + 1024) throw new Error("body");
      chunks.push(value);
    }
    const wire = Buffer.concat(chunks);
    return { body: record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(wire))), wire };
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export function privateWorkspace(store: ReturnType<typeof reportStore>, config: { streams: Stream[]; origin: string; clock?: () => number;
  journal?: ReturnType<typeof dispatchJournal> }) {
  const now = config.clock ?? Date.now;
  const delivery = config.journal && decisionDelivery(store, config.journal, now);
  const allowed = new Map(config.streams.map((stream) => [`${stream.workspace}/${stream.workstream}`, { ...stream,
    ownerAuth: hash(`Basic ${btoa(`owner:${stream.owner}`)}`), viewerAuth: stream.viewer && hash(`Basic ${btoa(`viewer:${stream.viewer}`)}`),
    publisherAuth: hash(`Bearer ${stream.publisher}`) }]));
  const json = (data: unknown, status: number, browser = false) => Response.json(data, { status,
    headers: { ...noCache, ...(browser && status === 401 ? { "WWW-Authenticate": 'Basic realm="Factory", charset="UTF-8"' } : {}) } });

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    if (url.host !== new URL(config.origin).host || (origin && origin !== config.origin) ||
        (site !== null && site !== "same-origin" && site !== "none")) return json({ error: "origin" }, 403);
    const auth = hash(request.headers.get("authorization") ?? "");
    const membership = [...allowed.values()].filter((entry) => timingSafeEqual(auth, entry.ownerAuth) ||
      entry.viewerAuth && timingSafeEqual(auth, entry.viewerAuth));
    if (url.pathname === "/api/v1/workstreams" && request.method === "GET") {
      return membership.length ? json({ workstreams: membership.map(({ workspace, workstream }) => ({ workspace, workstream })) }, 200) :
        json({ error: "authentication_required" }, 401, true);
    }
    const [_, workspace, workstream, route] = path.exec(url.pathname) ?? [];
    const stream = allowed.get(`${workspace}/${workstream}`);
    if (!route) return json({ error: "not_found" }, 404);
    if (route === "view" || route === "open" || route === "confirm" || route === "history" || route === "attention") {
      if (!membership.length) return json({ error: "authentication_required" }, 401, true);
      if (!stream || !membership.includes(stream)) return json({ error: "not_found" }, 404);
    }
    if (route === "adapter" && !stream?.delivery?.some(({ credential }) =>
      timingSafeEqual(auth, hash(`Bearer ${credential}`)))) {
      return json({ error: "adapter_authentication" }, 401);
    }
    if (!stream) return json({ error: "authentication_required" }, 401);
    if (route === "attention" && request.method === "GET") {
      const current = now();
      const scopes: AttentionScope[] = membership.filter((entry) => entry.workspace === workspace).flatMap((entry) => {
        const stored = store.read(workspace, entry.workstream, entry.epoch);
        if (!stored) return [];
        const { report, receivedAt } = stored;
        const fresh = current < Math.min(receivedAt, Date.parse(report.observedAt)) + (entry.maxAgeMs ?? sessionTtl);
        return [{ workstream: entry.workstream, source: report.source,
          questions: fresh ? report.questions.map(({ id, title }) => ({ id, title })) : [],
          holds: ownerHolds(report.queue ?? []).map(({ title, number }) => ({ title, number })) }];
      });
      return json({ scopes }, 200);
    }
    if (route === "history" && request.method === "GET") {
      const selected = new Set(url.searchParams.getAll("workstream"));
      if (selected.size > 50 || url.searchParams.size !== selected.size || [...selected].some((value) => !id.test(value))) {
        return json({ error: "history_scope", field: "workstream" }, 422);
      }
      const scopes = membership.filter((entry) => entry.workspace === workspace && selected.has(entry.workstream));
      if (scopes.length !== selected.size) return json({ error: "not_found" }, 404);
      const reports: HistoryReport[] = scopes.flatMap((entry) => {
        const seen = new Set<string>();
        function unique<T extends { id: string }>(kind: string, rows: T[]) {
          return rows.filter(({ id }) => {
            const key = kind + "/" + id;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        }
        return store.history(workspace, entry.workstream, entry.epoch).map((stored) => {
          const report = scopedHistory(stored.report, selected);
          const deliveries = unique("delivery", report.deliveries);
          const recordedRuns = unique("run", report.recordedRuns ?? []);
          const sessions = unique("archive", report.sessions.filter((session) => session.archived ?? archivedActivity(session.activity)));
          const observed = new Set([...deliveries, ...recordedRuns].map(({ id }) => id));
          const observations = Object.fromEntries(Object.entries(report.observations ?? {}).filter(([id]) => observed.has(id)));
          return { workstreamId: entry.workstream, referenceRepository: report.referenceRepository, observedAt: report.observedAt,
            receivedAt: new Date(stored.receivedAt).toISOString(), historyCoverage: report.historyCoverage, deliveries, recordedRuns, observations, sessions };
        });
      });
      return json({ reports }, 200);
    }
    if ((route === "confirm" || route === "adapter") && request.method === "POST") {
      if (!delivery) return json({ error: "delivery_disabled" }, 404);
      if (route === "confirm" && (origin !== config.origin || !timingSafeEqual(auth, stream.ownerAuth))) {
        return json({ error: "confirmation_authority" }, 403);
      }
      let payload;
      try { payload = (await requestJson(request)).body; }
      catch { return json({ error: "invalid_request", field: "body" }, 422); }
      const [status, response] = route === "confirm" ? delivery.confirm(stream, payload, request.headers.get("x-factory-confirmation")) :
        delivery.adapter(stream, payload, request.headers.get("authorization"));
      return json(response, status);
    }
    const maxAge = stream.maxAgeMs ?? sessionTtl;
    if ((route === "view" || route === "open") && request.method === "GET") {
      const owner = timingSafeEqual(auth, stream.ownerAuth);
      if (!(owner || route === "view" && stream.viewerAuth && timingSafeEqual(auth, stream.viewerAuth))) {
        return json({ error: "authentication_required" }, 401, true);
      }
      const entry = store.read(workspace, workstream, stream.epoch);
      const remainingMs = entry ? Math.max(0, Math.min(entry.receivedAt, Date.parse(entry.report.observedAt)) + maxAge - now()) : 0;
      const storeId = `${workspace}/${workstream}/${stream.epoch}`;
      const pairings = owner && remainingMs && entry ? (stream.pairings ?? []).filter((pairing) => {
        const question = entry.report.questions.find((item) => item.id === pairing.questionId);
        if (!question || hash(JSON.stringify(question)).toString("hex") !== pairing.digest) return false;
        if (pairing.choiceId) return question.options.some(({ id }) => id === pairing.choiceId);
        return new Set(question.options.filter(({ reply }) => reply).map(({ replyChannel }) => replyChannel ?? question.channel)).size <= 1;
      }) : [];
      if (route === "open") {
        const values = url.searchParams;
        const reserved = ["storeId", "grantId", "revision", "questionId", "pairingId"];
        const exact = reserved.every((name) => values.getAll(name).length === 1) && values.size === reserved.length;
        const pairing = exact && entry && values.get("storeId") === storeId && values.get("grantId") === stream.epoch &&
          values.get("revision") === String(entry.revision) && pairings.find(({ questionId, id }) =>
            values.get("questionId") === questionId && values.get("pairingId") === id);
        return pairing ? new Response(null, { status: 303, headers: { ...noCache, "Referrer-Policy": "no-referrer", Location: pairing.url } }) :
          json({ error: "stale_binding" }, 409);
      }
      const scoped = entry ? scopedHistory(entry.report) : null;
      const inventory = stream.context ?? readContext(undefined, workstream);
      const evidenceMembership = new Set(membership.filter((entry) => entry.workspace === workspace).map((entry) => entry.workstream));
      const result: PrivateView = { schemaVersion: 1, revision: entry?.revision ?? 0, report: scoped,
        storeId, state: remainingMs ? "fresh" : entry ? "stale" : "empty",
        grantId: pairings.length ? stream.epoch : null, pairings: pairings.map(({ id, questionId, provider, choiceId, label }) =>
          ({ pairingId: id, questionId, provider, choiceId, label })), remainingMs,
        ...(scoped ? { context: {
          ...decisionEvidence(scoped, inventory, now(), evidenceMembership),
          canvas: projectCanvas(scoped, inventory, now(), undefined, evidenceMembership),
        } } : {}),
        ...(delivery && owner && entry ? { delivery: delivery.view(stream, entry.report.questions) } : {}) };
      return json(result, 200);
    }
    if (route !== "reports" || request.method !== "POST") return json({ error: "method" }, 405);
    if (!timingSafeEqual(auth, stream.publisherAuth)) return json({ error: "authentication_required" }, 401);
    let report: FactoryReport;
    let sequence: number;
    let wire: Uint8Array;
    try {
      const requestData = await requestJson(request);
      const incoming = requestData.body;
      wire = requestData.wire;
      if (incoming.protocol !== 1) return json({ error: "invalid_report", field: "protocol" }, 422);
      if (incoming.epoch !== stream.epoch) return json({ error: "conflict", field: "epoch" }, 409);
      if (typeof incoming.sequence !== "number" || !Number.isSafeInteger(incoming.sequence) || incoming.sequence <= 0) throw new Error("sequence");
      sequence = incoming.sequence;
      report = readReport(incoming.report);
      if (report.workspaceId !== workspace || report.workstreamId !== workstream) throw new Error("scope");
      const observedAt = Date.parse(report.observedAt);
      if (observedAt > now() + 120_000 || observedAt + maxAge <= now()) throw new Error("observedAt");
    } catch (error) {
      const field = error instanceof Error && /^[a-zA-Z.]+$/.test(error.message) ? error.message : "report";
      return json({ error: "invalid_report", field }, 422);
    }
    const receipt = store.publish({ workspace, workstream, epoch: stream.epoch, sequence, report, wire, receivedAt: now() });
    return receipt.status === "conflict" ? json({ error: "conflict", field: "field" in receipt ? receipt.field : "sequence" }, 409) :
      json(receipt, receipt.status === "accepted" ? 201 : 200);
  };
}
