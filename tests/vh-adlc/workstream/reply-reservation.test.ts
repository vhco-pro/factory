import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "bun:test";
import { claudeChat, replyDelivery, type Chat, type ConfirmedReply } from "../../../plugins/vh-adlc/scripts/workstream/replies";

const scope = "https://github.com/Example/Work/issues/42";
const alias = "https://github.com/example/work/issues/42";
const chatUrl = "https://claude.ai/code/session_fixture123";
const macTest = process.platform === "darwin" ? test : test.skip;

const answer = (askId: string, values: Partial<ConfirmedReply["decision"]> = {}): ConfirmedReply => ({
  askId,
  reply: "keep  now",
  decision: {
    format: "github-markdown", title: "Keep the check?", target: "PR #42",
    options: [{ label: "Keep", reply: "keep  now" }, { label: "Park", reply: "park" }], ...values,
  },
});

macTest("a canonical ledger and destination hold excludes different decisions before fresh validation", async () => {
  const directory = await mkdtemp("/private/tmp/vh-dashboard-reply-");
  const sent: string[] = [];
  const chat: Chat = { label: "Worker", url: chatUrl, async send(reply) { sent.push(reply); return "queued"; } };
  const first = replyDelivery(chat, scope, directory, { noPriorLegacySends: true });
  const second = replyDelivery(chat, alias, directory, { noPriorLegacySends: true });
  const inspecting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let contenderReads = 0;
  try {
    const pending = first.withHold!(async () => {
      inspecting.resolve();
      await release.promise;
      return { refused: "stale confirmation" };
    });
    await Promise.race([pending, inspecting.promise]);
    expect(await second.withHold!(async () => {
      contenderReads += 1;
      return answer("different-id");
    })).toBe("duplicate");
    expect(contenderReads).toBe(0);
    expect(sent).toEqual([]);
    release.resolve();
    expect(await pending).toEqual({ refused: "stale confirmation" });
    expect(await second.withHold!(async () => answer("different-id"))).toBe("queued");
    expect(sent).toEqual(["keep  now"]);
  } finally {
    release.resolve();
    await rm(directory, { recursive: true, force: true });
  }
});

macTest("exact old markers survive a locator case change and a verified binding persists", async () => {
  const directory = await mkdtemp("/private/tmp/vh-dashboard-reply-");
  const sent: string[] = [];
  const chat: Chat = { label: "Worker", url: chatUrl, async send(reply) { sent.push(reply); return "queued"; } };
  try {
    const key = createHash("sha256").update(JSON.stringify([scope, chatUrl, "old-id"])).digest("hex");
    await writeFile(join(directory, key), "", { mode: 0o600 });
    const upgraded = replyDelivery(chat, alias, directory, { priorLedgerLocators: ["Example/Work#42"] });
    expect(await upgraded.withHold!(async () => answer("old-id"))).toBe("duplicate");
    const restarted = replyDelivery(chat, alias, directory);
    expect(await restarted.check!(answer("old-id"))).toBe("duplicate");
    expect(await restarted.withHold!(async () => answer("old-id"))).toBe("duplicate");
    expect(await readFile(join(directory, key), "utf8")).toBe("");
    expect(sent).toEqual([]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

macTest("incomplete preceding history stays navigation-only even when no old marker exists", async () => {
  const directory = await mkdtemp("/private/tmp/vh-dashboard-reply-");
  let calls = 0;
  const chat: Chat = { label: "Worker", url: chatUrl, async send() { calls += 1; return "queued"; } };
  try {
    const unverified = replyDelivery(chat, alias, directory);
    expect(await unverified.check!(answer("new-id"))).toBe("continuity_unknown");
    expect(await unverified.withHold!(async () => answer("new-id"))).toBe("continuity_unknown");
    expect(calls).toBe(0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

macTest("a queued decision survives format, style and generated ID changes", async () => {
  const directory = await mkdtemp("/private/tmp/vh-dashboard-reply-");
  const sent: string[] = [];
  const chat: Chat = { label: "Worker", url: chatUrl, async send(reply) { sent.push(reply); return "queued"; } };
  try {
    const earlier = replyDelivery(chat, scope, directory, { noPriorLegacySends: true });
    const markdown = answer("old-question", { title: "Keep  the check?", revision: "17" });
    expect(await earlier.withHold!(async () => markdown)).toBe("queued");
    const restarted = replyDelivery(chat, alias, directory);
    const equivalent = answer("structured-id", { format: "structured" });
    expect(await restarted.check!(equivalent)).toBe("duplicate");
    expect(await restarted.withHold!(async () => equivalent)).toBe("duplicate");
    const ambiguous = answer("different-shape", { format: "structured", title: "Keep or update the check?" });
    expect(await restarted.withHold!(async () => ambiguous)).toBe("continuity_unknown");
    const independent = answer("independent", { format: "structured", title: "Park the experiment?", target: "PR #57" });
    expect(await restarted.withHold!(async () => independent)).toBe("queued");
    expect(sent).toEqual(["keep  now", "keep  now"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

macTest("unknown delivery keeps the whole scope held, while a definite local rejection releases it", async () => {
  const directory = await mkdtemp("/private/tmp/vh-dashboard-reply-");
  let outcome: Awaited<ReturnType<Chat["send"]>> = "rejected";
  let calls = 0;
  const chat: Chat = { label: "Worker", url: chatUrl, async send() { calls += 1; return outcome; } };
  try {
    const first = replyDelivery(chat, scope, directory, { noPriorLegacySends: true });
    expect(await first.withHold!(async () => answer("first"))).toBe("rejected");
    outcome = "unknown";
    expect(await first.withHold!(async () => answer("second"))).toBe("unknown");
    outcome = "queued";
    const restarted = replyDelivery(chat, alias, directory);
    let read = false;
    expect(await restarted.withHold!(async () => { read = true; return answer("third"); })).toBe("duplicate");
    expect(read).toBeFalse();
    expect(calls).toBe(2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

macTest("interruption after a queue acknowledgement retains the scope hold across restart", async () => {
  const directory = await mkdtemp("/private/tmp/vh-dashboard-reply-");
  const script = join(directory, "case.ts");
  const fault = join(directory, "interruption.ts");
  const marker = join(directory, "stub-acknowledgement");
  const implementation = fileURLToPath(new URL("../../../plugins/vh-adlc/scripts/workstream/replies.ts", import.meta.url));
  try {
    await writeFile(script, `
      import { writeFile } from "node:fs/promises";
      import { replyDelivery } from ${JSON.stringify(implementation)};
      const chat = {label: "Worker", url: ${JSON.stringify(chatUrl)}, async send(reply) {
        await writeFile(${JSON.stringify(marker)}, reply, {mode: 0o600});
        return "queued";
      }};
      const delivery = replyDelivery(chat, ${JSON.stringify(scope)}, ${JSON.stringify(directory)}, { noPriorLegacySends: true });
      await delivery.withHold(async () => (${JSON.stringify(answer("before-interruption"))}));
    `, { mode: 0o600 });
    await writeFile(fault, `
      import { mock } from "bun:test";
      import * as fs from "node:fs/promises";
      const original = {...fs};
      mock.module("node:fs/promises", () => ({...original, open(path, ...args) {
        if (typeof path === "string" && /\\/receipt-[a-f0-9]{64}\\.json$/.test(path) && args[0] === "wx") {
          process.kill(process.pid, "SIGKILL");
        }
        return original.open(path, ...args);
      }}));
    `, { mode: 0o600 });
    const stopped = Bun.spawnSync([process.execPath, "--no-env-file", "--preload", fault, script]);
    expect(stopped.signalCode, stopped.stderr.toString()).toBe("SIGKILL");
    expect(await readFile(marker, "utf8")).toBe("keep  now");
    let reads = 0;
    const chat: Chat = { label: "Worker", url: chatUrl, async send() { throw new Error("must not send"); } };
    const restarted = replyDelivery(chat, alias, directory);
    expect(await restarted.withHold!(async () => { reads += 1; return answer("after-interruption"); })).toBe("duplicate");
    expect(reads).toBe(0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

macTest("the Claude adapter classifies all post-launch results except verified acknowledgement as unknown", async () => {
  const directory = await mkdtemp("/private/tmp/vh-dashboard-claude-stub-");
  const executable = join(directory, "claude");
  const oldPath = process.env.PATH;
  try {
    process.env.PATH = directory + ":/usr/bin:/bin";
    const variants = [
      ["{\"ok\":false,\"session_id\":\"session_fixture123\"}", 0, "unknown"],
      ["{\"ok\":true,\"session_id\":\"session_fixture123\"}", 2, "unknown"],
      ["{\"ok\":true,\"session_id\":\"session_other\"}", 0, "unknown"],
      ["not JSON", 0, "unknown"],
      ["{\"ok\":true,\"session_id\":\"session_fixture123\"}", 0, "queued"],
    ] as const;
    for (const [response, exit, expected] of variants) {
      await writeFile(executable, `#!/bin/sh\n/usr/bin/printf '%s' '${response}'\nexit ${exit}\n`, { mode: 0o700 });
      expect(await claudeChat(chatUrl, "Worker").send("fixture only"), response).toBe(expected);
    }
  } finally {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    await rm(directory, { recursive: true, force: true });
  }
});
