import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";

export type WaitConfig = { origin: string; workspace: string; workstream: string; bindingId: string; credential: string;
  session: string; nativeQuestion: string; provider: "claude" | "codex" };
export type WaitingTransport = (url: URL, init: RequestInit) => Promise<Response>;

function safeId(value: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(value);
}

export async function waitingRequest(config: WaitConfig, call: Record<string, unknown>, fetchAdapter: WaitingTransport = fetch) {
  const origin = URL.parse(config.origin);
  if (!origin || origin.origin !== config.origin || origin.protocol !== "https:" ||
    ![config.workspace, config.workstream, config.bindingId, config.session, config.nativeQuestion].every(safeId) ||
    !/^[a-zA-Z0-9_-]{24,160}$/.test(config.credential)) throw new Error("Use an approved Factory HTTPS device configuration");
  const url = new URL(`/api/v1/${config.workspace}/${config.workstream}/adapter`, origin);
  const response = await fetchAdapter(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(4_000),
    headers: { authorization: `Bearer ${config.credential}`, "content-type": "application/json" },
    body: JSON.stringify({ ...call, protocol: 2, bindingId: config.bindingId, provider: config.provider, session: config.session, nativeQuestion: config.nativeQuestion }) });
  if (!response.ok) throw new Error(`Factory adapter refused the operation (${response.status})`);
  const value: unknown = await response.json();
  if (!value || typeof value !== "object") throw new Error("Invalid response from Factory");
  return value;
}

export async function waitForDecision(config: WaitConfig, settings: { timeoutMs?: number; pollMs?: number; fetchAdapter?: WaitingTransport } = {}) {
  const nonce = randomBytes(32).toString("hex");
  const deadline = Date.now() + (settings.timeoutMs ?? 120_000);
  let received = false;
  try {
    while (Date.now() < deadline) {
      const response = await waitingRequest(config, { action: "poll", nonce }, settings.fetchAdapter);
      if ("attempt" in response && response.attempt && typeof response.attempt === "object" &&
          "id" in response.attempt && typeof response.attempt.id === "string") {
        const attemptId = response.attempt.id;
        const payload = await waitingRequest(config, { action: "take", attemptId, nonce }, settings.fetchAdapter);
        if (!("attempt" in payload) || !payload.attempt || typeof payload.attempt !== "object" ||
          !("id" in payload.attempt) || payload.attempt.id !== attemptId ||
          !("reply" in payload.attempt) || typeof payload.attempt.reply !== "string") throw new Error("Invalid released reply from Factory");
        received = true;
        return { attemptId, reply: payload.attempt.reply, nonce };
      }
      if (!("waiting" in response) || response.waiting !== true) throw new Error("Invalid pending response from Factory");
      await Bun.sleep(settings.pollMs ?? 600);
    }
    throw new Error("Factory decision wait expired");
  } finally {
    if (!received) await waitingRequest(config, { action: "close", nonce }, settings.fetchAdapter).catch(() => undefined);
  }
}

if (import.meta.main) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { config: { type: "string" },
      attempt: { type: "string" }, nonce: { type: "string" }, "timeout-ms": { type: "string" } }, args: Bun.argv.slice(2) });
    const [mode] = positionals;
    if (!values.config || positionals.length !== 1 || mode !== "wait" && mode !== "ack") throw new Error("Use wait or ack and --config PRIVATE_FILE");
    const definition = await Bun.file(values.config).json() as WaitConfig;
    if (mode === "wait") {
      const timeoutMs = values["timeout-ms"] === undefined ? undefined : Number(values["timeout-ms"]);
      if (timeoutMs !== undefined && (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 120_000)) throw new Error("Invalid wait timeout");
      console.log(JSON.stringify(await waitForDecision(definition, { timeoutMs })));
    } else {
      if (!values.attempt || !values.nonce) throw new Error("Acknowledge the exact observed attempt and nonce");
      console.log(JSON.stringify(await waitingRequest(definition, { action: "ack", attemptId: values.attempt, nonce: values.nonce })));
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Factory decision wait failed");
    process.exitCode = 1;
  }
}
