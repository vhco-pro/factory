import assert from "node:assert/strict";
import { startReader } from "../../../../plugins/vh-adlc/scripts/workstream/reader.ts";

export async function verifyLegacyConfirmation(browser, viewport) {
  const label = "חדר המפעיל";
  const url = "https://claude.ai/code/session_confirmationfixture";
  const navigationLabel = "חדר העזרה";
  const navigationUrl = "https://claude.ai/code/session_navigationfixture";
  const title = "להפעיל את הבדיקה?";
  const choice = "המתן לאישור";
  const authorization = "עדכון תיעוד";
  const reply = "המתן  לאישור!";
  const guidance = "Check the active conversation in Claude before replying.";
  const fence = "\x60\x60\x60";
  const siblingTitle = "Check the separate fixture.";
  const siblingChoice = "Review the second check";
  const siblingReply = "keep  the other check";
  const duplicateExplanation = "A send was already attempted or is in progress. Check the chat before replying again.";
  const blockedTitle = "Choose an action with an invalid reply.";
  const checklist = "Read PR #41: it has the checklist.";
  const body = `${fence}This is an inline code span${fence}

## Sub-sessions
| Feature | State | Next step |
| --- | --- | --- |
| #42 Worker | active | Read the report |

## Open decisions
- **${title}**
  Target: Documentation.
  - **${choice}**: Please reply in "${label}" at 10:30 after opening [Worker desk](https://example.invalid:8443/chat_(desk)#check:guide) or https://example.invalid/archive_(desk)#check:guide. ${checklist}
    Authorization: ${authorization}.
    **Reply in "${label}":** "${reply}".
  ${fence}markdown
  ${fence}still-inside-the-fence
  **Reply in "${label}":** this example is not an exact reply.
  ${fence}
- **Open the separate chat.**
  Target: Notes.
  A: Read the notes.
    **Reply in "${navigationLabel}":** "check the notes".
- **${siblingTitle}**
  Target: Verification.
  - **${siblingChoice}**: Read the second fixture.
    **Reply in "${label}":** "${siblingReply}".
- **${blockedTitle}**
  A: Ship it. Reply in "${label}": "ship  it".
  B: Wait. Reply in Worker queue: wait now.
`;
  let replyHeld = false;
  const unexpected = [];
  const readLedger = async () => ({ body, title: "Legacy confirmation fixture", updatedAt: "2026-11-28T22:00:00.000Z" });
  const reader = await startReader({
    workspaceId: "owner", workstreamId: "legacy-confirmation", readLedger, readLedgerForReply: readLedger,
    ledgerUrl: "https://github.com/example/dashboard-fixture/issues/179",
    replies: { label, url, queue: async () => { throw new Error("The confirmation fixture must never send"); },
      withHold: async () => { throw new Error("The confirmation fixture must never reserve an attempt"); },
      check: async ({ reply: candidate }) => replyHeld && candidate === reply ? "duplicate" : "eligible" },
    chatLinks: [{ label: navigationLabel, url: navigationUrl }],
  });
  let context;
  try {
    const origin = reader.server.url.origin;
    context = await browser.newContext({ viewport, httpCredentials: { username: reader.username, password: reader.password, origin } });
    const page = await context.newPage();
    page.setDefaultTimeout(7_000);
    let failNextSnapshot = false;
    let snapshotReads = 0;
    let failedSnapshots = 0;
    await page.clock.install();
    await page.route("**/*", (route) => {
      const request = route.request();
      const requestUrl = new URL(request.url());
      if (requestUrl.origin === origin && request.method() === "GET") {
        if (requestUrl.pathname === "/api/snapshot") {
          snapshotReads += 1;
          if (failNextSnapshot) {
            failNextSnapshot = false;
            failedSnapshots += 1;
            return route.abort("failed");
          }
        }
        return route.continue();
      }
      unexpected.push([request.method(), request.url()]);
      return route.abort();
    });
    const snapshotUrl = new URL("/api/snapshot", origin).href;
    const initialSnapshot = page.waitForResponse(snapshotUrl);
    assert.equal((await page.goto(reader.server.url.href))?.status(), 200);
    const reliable = page.locator(".ask").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
    const chat = reliable.getByRole("link", { name: "Open chat: " + label, exact: true });
    const navigationLink = page.getByRole("link", { name: "Open chat: " + navigationLabel, exact: true });
    await chat.waitFor();
    assert.equal(await chat.getAttribute("href"), url);
    assert.equal(await navigationLink.getAttribute("href"), navigationUrl);
    await reliable.getByText(checklist, { exact: false }).waitFor();
    const description = (link) => link.evaluate((node) => {
      const id = node.getAttribute("aria-describedby");
      const hint = id && document.getElementById(id);
      return hint && hint.checkVisibility() ? hint.textContent : null;
    });
    const descriptions = [await description(chat), await description(navigationLink)];

    const blocked = page.locator(".ask").filter({ has: page.getByRole("heading", { name: blockedTitle, exact: true }) });
    await blocked.getByText("This question contains a malformed reply. Check the original decision.", { exact: true }).waitFor();
    assert.equal(await blocked.getByRole("button", { name: /Send reply/ }).count(), 0);

    const send = reliable.getByRole("button", { name: "Send reply for " + choice, exact: true });
    await send.click();
    const dialog = page.getByRole("dialog", { name: "Send reply" });
    const destination = dialog.getByRole("link", { name: label + " · " + url, exact: true });
    assert.equal(await destination.getAttribute("href"), url);
    descriptions.push(await description(destination));
    const fields = await dialog.evaluate((node) => {
      const selectors = ["#reply-question", "#reply-choice", "#reply-authorization-text", "#reply-text", "#reply-chat-label", "#reply-chat-url"];
      return selectors.map((selector) => {
        const field = node.querySelector(selector);
        if (!field) return null;
        const style = getComputedStyle(field);
        return [field.textContent, style.direction, ["isolate", "plaintext"].includes(style.unicodeBidi)];
      });
    });
    const nextParagraph = await dialog.locator(".reply-destination").evaluate((node) => node.nextElementSibling?.textContent);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await dialog.count(), 0);
    assert.deepEqual(unexpected, []);
    assert.deepEqual({ descriptions, nextParagraph, fields }, {
      descriptions: [guidance, guidance, guidance], nextParagraph: guidance,
      fields: [[title, "rtl", true], [choice, "rtl", true], [authorization, "rtl", true],
        [reply, "rtl", true], [label, "rtl", true], [url, "ltr", true]],
    });
    await send.click();
    const confirmSend = dialog.getByRole("button", { name: "Send now", exact: true });
    await confirmSend.waitFor();
    assert.equal(await confirmSend.isEnabled(), true);
    const enabled = async (control) => await control.count() > 0 && await control.isEnabled();
    const connectionLost = page.getByText("Dashboard connection lost. Showing the last successful read.", { exact: true });
    const beforeRefresh = snapshotReads;
    failNextSnapshot = true;
    await page.clock.fastForward(15_000);
    await connectionLost.waitFor();
    const stale = {
      question: await reliable.locator("h4").textContent(),
      reply: await reliable.locator(".reply code").textContent(),
      sendEnabled: await enabled(send),
      chatLinks: await chat.count() + await navigationLink.count(),
      confirmationEnabled: await enabled(confirmSend),
    };
    await page.clock.fastForward(15_000);
    await connectionLost.waitFor({ state: "hidden" });
    const recovered = {
      question: await reliable.locator("h4").textContent(),
      reply: await reliable.locator(".reply code").textContent(),
      sendEnabled: await enabled(send),
      chat: await chat.evaluateAll((links) => links.map((link) => link.getAttribute("href"))),
      navigation: await navigationLink.evaluateAll((links) => links.map((link) => link.getAttribute("href"))),
      dialogs: await dialog.count(),
    };
    assert.deepEqual({ stale, recovered, failedSnapshots, refreshes: snapshotReads - beforeRefresh, unexpected }, {
      stale: { question: title, reply, sendEnabled: false, chatLinks: 0, confirmationEnabled: false },
      recovered: { question: title, reply, sendEnabled: true, chat: [url], navigation: [navigationUrl], dialogs: 0 },
      failedSnapshots: 1, refreshes: 2, unexpected: [],
    });

    const sibling = page.locator(".ask").filter({ has: page.getByRole("heading", { name: siblingTitle, exact: true }) });
    const siblingSend = sibling.getByRole("button", { name: "Send reply for " + siblingChoice, exact: true });
    assert.equal(await enabled(siblingSend), true);
    const original = await (await initialSnapshot).json();
    const beforeHold = snapshotReads;
    replyHeld = true;
    const nextSnapshot = page.waitForResponse(snapshotUrl);
    await page.clock.fastForward(15_000);
    const held = await (await nextSnapshot).json();
    const approval = (view, question) =>
      view.replyApprovals?.[view.snapshot.asks.find((ask) => ask.title === question)?.id ?? ""];
    assert.equal(held.state, "current");
    assert.equal(held.snapshot.revision, original.snapshot.revision);
    assert.deepEqual({
      affectedInitiallyEligible: Boolean(approval(original, title)?.tokens?.[0]),
      affectedHeld: approval(held, title)?.blocked,
      affectedStillHasToken: Boolean(approval(held, title)?.tokens?.[0]),
      siblingStillEligible: Boolean(approval(held, siblingTitle)?.tokens?.[0]),
    }, {
      affectedInitiallyEligible: true,
      affectedHeld: duplicateExplanation,
      affectedStillHasToken: false,
      siblingStillEligible: true,
    });
    const refusal = reliable.getByText(duplicateExplanation, { exact: true });
    await refusal.waitFor({ timeout: 2_000 }).catch((error) => {
      if (error.name !== "TimeoutError") throw error;
    });
    assert.deepEqual({
      affectedSend: await send.count(),
      refusal: await refusal.count(),
      affectedReply: await reliable.locator(".reply code").textContent(),
      siblingSend: await enabled(siblingSend),
      siblingReply: await sibling.locator(".reply code").textContent(),
      refreshes: snapshotReads - beforeHold,
      unexpected,
    }, {
      affectedSend: 0, refusal: 1, affectedReply: reply,
      siblingSend: true, siblingReply, refreshes: 1, unexpected: [],
    });
  } finally {
    try { await context?.close(); }
    finally { await reader.server.stop(true); }
  }
}
