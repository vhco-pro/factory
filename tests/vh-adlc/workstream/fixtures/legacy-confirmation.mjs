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
  const body = `## Sub-sessions
| Feature | State | Next step |
| --- | --- | --- |
| #42 Worker | active | Read the report |

## Open decisions
- **${title}**
  Target: Documentation.
  - **${choice}**: Wait for approval.
    Authorization: ${authorization}.
    **Reply in "${label}":** "${reply}".
- **Open the separate chat.**
  Target: Notes.
  A: Read the notes.
    **Reply in "${navigationLabel}":** "check the notes".
`;
  const unexpected = [];
  const readLedger = async () => ({ body, title: "Legacy confirmation fixture", updatedAt: "2026-11-28T22:00:00.000Z" });
  const reader = await startReader({
    workspaceId: "owner", workstreamId: "legacy-confirmation", readLedger, readLedgerForReply: readLedger,
    ledgerUrl: "https://github.com/example/dashboard-fixture/issues/179",
    replies: { label, url, queue: async () => { throw new Error("The confirmation fixture must never send"); },
      withHold: async () => { throw new Error("The confirmation fixture must never reserve an attempt"); } },
    chatLinks: [{ label: navigationLabel, url: navigationUrl }],
  });
  let context;
  try {
    const origin = reader.server.url.origin;
    context = await browser.newContext({ viewport, httpCredentials: { username: reader.username, password: reader.password, origin } });
    const page = await context.newPage();
    page.setDefaultTimeout(7_000);
    await page.route("**/*", (route) => {
      const request = route.request();
      if (new URL(request.url()).origin === origin && request.method() === "GET") return route.continue();
      unexpected.push([request.method(), request.url()]);
      return route.abort();
    });
    assert.equal((await page.goto(reader.server.url.href))?.status(), 200);
    const chat = page.getByRole("link", { name: "Open chat: " + label, exact: true });
    const navigationLink = page.getByRole("link", { name: "Open chat: " + navigationLabel, exact: true });
    await chat.waitFor();
    assert.equal(await chat.getAttribute("href"), url);
    assert.equal(await navigationLink.getAttribute("href"), navigationUrl);
    const description = (link) => link.evaluate((node) => {
      const id = node.getAttribute("aria-describedby");
      const hint = id && document.getElementById(id);
      return hint && hint.checkVisibility() ? hint.textContent : null;
    });
    const descriptions = [await description(chat), await description(navigationLink)];

    await page.getByRole("button", { name: "Send reply for " + choice, exact: true }).click();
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
  } finally {
    try { await context?.close(); }
    finally { await reader.server.stop(true); }
  }
}
