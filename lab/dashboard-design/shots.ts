// Screenshots and checks for the design lab.
//
//   bun lab/dashboard-design/shots.ts <base url> <output directory> [quick]
//
// For every design it captures both themes at phone, laptop and wide sizes in
// Chromium, and checks WCAG AA contrast of every text node, target size,
// horizontal overflow, layout shift after the first paint, visible focus,
// console errors and reduced motion. Firefox then repeats the busy scenario at
// phone and laptop sizes with the same checks, except layout shift, which its
// engine does not report.
import { mkdir } from "node:fs/promises";

import { chromium, firefox } from "playwright-core";

const [base, out, mode] = Bun.argv.slice(2);
if (!base || !out) throw new Error("Pass the lab URL and an output directory");
await mkdir(out, { recursive: true });

const sizes = { phone: { width: 390, height: 844 }, laptop: { width: 1366, height: 800 }, wide: { width: 1920, height: 1080 } };
const designs = (process.env.DESIGNS ?? "d,a,b,c").split(",").filter((design) => !design.startsWith("e"));
const states = ["busy", "fixture", "quiet", "empty", "stale", "error"];
const problems: string[] = [];
let browser = await chromium.launch();
let engine = "";

// Runs in the page: contrast of each text node against the nearest solid background.
function audit(scope = "body") {
  const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number);
  const luminance = ([r, g, b]: number[]) => [r, g, b].map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, c, index) => sum + c * [0.2126, 0.7152, 0.0722][index], 0);
  const failures = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement!;
    if (!node.textContent?.trim() || !parent.closest(scope) || parent.closest(".sr, .lab-bar, script, style, [hidden], dialog:not([open])")) continue;
    const style = getComputedStyle(parent);
    if (style.visibility === "hidden" || style.display === "none" || !parent.getClientRects().length || parseFloat(style.fontSize) === 0) continue;
    let ground: number[] | undefined;
    for (let element: Element | null = parent; element && !ground; element = element.parentElement) {
      const [r, g, b, a = 1] = parse(getComputedStyle(element).backgroundColor);
      if (a === 1) ground = [r, g, b];
    }
    const [l1, l2] = [luminance(parse(style.color)), luminance(ground ?? [255, 255, 255])].sort((a, b) => b - a);
    const ratio = (l1 + 0.05) / (l2 + 0.05);
    const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) failures.add(`${ratio.toFixed(2)} "${node.textContent.trim().slice(0, 30)}" in .${parent.className}`);
  }
  return {
    contrast: [...failures],
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    small: [...document.querySelectorAll<HTMLElement>("main button, main a, main summary")].filter((control) => control.closest(scope))
      .filter((control) => control.getClientRects().length && !control.closest("p, li.event, blockquote, .meta, .ask-foot, .detail-status") && (control.getBoundingClientRect().height < 24 || control.getBoundingClientRect().width < 24))
      .map((control) => control.className + " " + control.textContent?.trim().slice(0, 20)),
  };
}

async function open(design: string, scenario: string, theme: string, size: keyof typeof sizes, options: Record<string, unknown> = {}) {
  const context = await browser.newContext({ viewport: sizes[size], colorScheme: theme, ...options });
  const page = await context.newPage();
  const label = `${engine}${design}-${scenario}-${theme}-${size}`;
  page.on("console", (message: { type(): string; text(): string }) => { if (message.type() === "error" && !/503/.test(message.text())) problems.push(`${label}: console ${message.text()}`); });
  page.on("pageerror", (error: Error) => problems.push(`${label}: ${error.message}`));
  await page.addInitScript(() => {
    (window as unknown as { shifts: number }).shifts = 0;
    if (!PerformanceObserver.supportedEntryTypes.includes("layout-shift")) return;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!entry.hadRecentInput) (window as unknown as { shifts: number }).shifts += entry.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto(`${base}/lab/${design}?scenario=${scenario}`);
  return { context, page, label };
}

async function settle(page: { waitForSelector(selector: string, options?: object): Promise<unknown>; waitForTimeout(ms: number): Promise<void> }) {
  await page.waitForSelector('#view[aria-busy="false"]', { timeout: 20_000 });
  await page.waitForTimeout(250);
}

// The combined design has a second canvas. Check it centred on the workstream and on one item.
async function radial(page: any, label: string, scope = "body", frame = "#chains") {
  await page.click('[data-view="radial"]');
  for (const step of ["stream", "item"]) {
    if (step === "item") {
      await page.click('.orb[data-select="ticket:438"]');
      if (await page.locator("dialog[open]").count()) await page.click("dialog [data-close]");
    }
    await page.waitForTimeout(150);
    const result = await page.evaluate(audit, scope);
    for (const failure of result.contrast) problems.push(`${label} radial ${step}: contrast ${failure}`);
    for (const control of result.small) problems.push(`${label} radial ${step}: target under 24px ${control}`);
    if (result.overflow) problems.push(`${label} radial ${step}: page scrolls sideways`);
    const clipped = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".ring .orb")].filter((orb) => {
      const box = orb.getBoundingClientRect();
      const frame = orb.closest(".ring")!.getBoundingClientRect();
      return box.left < frame.left - 1 || box.right > frame.right + 1;
    }).length);
    if (clipped) problems.push(`${label} radial ${step}: ${clipped} neighbours fall outside the canvas`);
    await page.locator(frame).screenshot({ path: `${out}/${label}-radial-${step}.png` });
  }
}

// E and E2 are the shipped page with additions. The checks cover what the lab added and the page as a
// whole for sideways scroll and console errors. The shipped parts are not audited here.
async function shippedImproved(engineName: string, variant: "e" | "e2" | "e3") {
  const added = "[data-e], dialog[open], #other-workstream-attention";
  for (const stream of mode === "quick" ? ["busy"] : ["busy", "fixture", "quiet", "stale", "empty"]) {
    for (const size of engineName ? ["phone", "laptop"] as const : Object.keys(sizes) as (keyof typeof sizes)[]) {
      if (stream !== "busy" && size === "wide") continue;
      const context = await browser.newContext({ viewport: sizes[size], colorScheme: "dark" });
      const page = await context.newPage();
      const label = `${engineName}${variant}-${stream}-${size}`;
      const address = (view: string) => `${base}/lab/${variant}?workspace=lab&workstream=${stream}#${view}`;
      page.on("console", (message: { type(): string; text(): string }) => { if (message.type() === "error") problems.push(`${label}: console ${message.text()}`); });
      page.on("pageerror", (error: Error) => problems.push(`${label}: ${error.message}`));
      const check = async (name: string) => {
        await page.waitForTimeout(400);
        const result = await page.evaluate(audit, added);
        for (const failure of result.contrast) problems.push(`${label} ${name}: contrast ${failure}`);
        for (const control of result.small) problems.push(`${label} ${name}: target under 24px ${control}`);
        if (result.overflow) problems.push(`${label} ${name}: page scrolls sideways`);
        await page.screenshot({ path: `${out}/${label}-${name}.png`, fullPage: true });
      };
      await page.goto(address("overview-view"));
      if (stream === "empty") await page.waitForTimeout(2000);
      else await page.waitForSelector("#cockpit-overview [data-e]", { timeout: 20_000 });
      await check("overview");
      if (stream !== "empty") {
        const state = await page.evaluate(() => ({ cards: document.querySelectorAll(".e-decisions .ask, .overview-card.inbox .e-row").length,
          tile: Number(document.getElementById("overview-decision-count")?.textContent), badge: Number(document.getElementById("decision-count")?.textContent),
          raw: [...document.querySelectorAll<HTMLElement>("#workstream-view a")].filter((link) =>
            link.getClientRects().length && link.closest("#other-workstream-attention, .hold-count") && getComputedStyle(link).textDecorationLine.includes("underline")).length }));
        // E and E3 show every decision. E2 shows at most three and links to the rest.
        if (state.cards !== (variant === "e2" ? Math.min(3, state.tile) : state.tile)) problems.push(`${label}: Needs you says ${state.tile} and shows ${state.cards} decisions`);
        if (state.tile && state.tile !== state.badge) problems.push(`${label}: sidebar says ${state.badge} and the tile says ${state.tile}`);
        if (state.raw) problems.push(`${label}: ${state.raw} raw underlined links remain`);
      }
      if (stream === "busy" && variant === "e3") {
        // The Overview line leads to the Canvas page. The shipped canvas is there, untouched, and Flow is one more view of it.
        await page.click(".e-line");
        await page.waitForSelector("[data-e-flow]");
        const shipped = () => page.evaluate(() => ({ map: Boolean(document.querySelector(".explorer-body svg")?.getClientRects().length),
          flow: Boolean(document.querySelector(".e-flow-map")?.getClientRects().length) }));
        const first = await shipped();
        if (!first.map || first.flow) problems.push(`${label}: the Canvas page opens with map ${first.map} and Flow ${first.flow}`);
        await page.click("[data-e-flow]");
        await check("flow");
        const shown = await shipped();
        if (shown.map || !shown.flow) problems.push(`${label}: Flow shows map ${shown.map} and Flow ${shown.flow}`);
        // Selecting a box selects the same item in the shipped canvas, which keeps its selection in the address.
        await page.click('.e-flow-map .node[data-select="ticket:420"]');
        await page.waitForTimeout(700);
        const picked = await page.evaluate(() => ({ hash: location.hash, marked: [...document.querySelectorAll<HTMLElement>('.e-flow-map .node[aria-pressed="true"]')].map((node) => node.dataset.node).join(),
          pressed: [...document.querySelectorAll('.explorer-controls [role="group"] button[aria-pressed="true"]')].map((button) => button.getAttribute("aria-label")).join() }));
        if (picked.hash !== "#canvas/ticket%3A420" || picked.marked !== "ticket:420") problems.push(`${label}: selecting #420 in Flow gave ${picked.hash} and ${picked.marked}`);
        if (picked.pressed !== "Flow") problems.push(`${label}: pressed view buttons are "${picked.pressed}" while Flow shows`);
        await page.click('[data-canvas-action="graph"]');
        await page.waitForTimeout(400);
        const back = await shipped();
        if (!back.map || back.flow) problems.push(`${label}: Graph shows map ${back.map} and Flow ${back.flow}`);
        for (const view of ["runs", "decisions"]) {
          await page.goto(address(view));
          await page.waitForTimeout(1200);
          await check(view);
        }
      }
      if (stream === "busy" && variant !== "e3") {
        if (variant === "e2") {
          // The Overview line leads to the Canvas page, where a link to one item still selects it.
          await page.click(".e-line");
          await page.waitForSelector("#cockpit-canvas .e-canvas");
          await check("canvas");
          const shipped = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#cockpit-canvas > :not([data-e])")].filter((node) => node.getClientRects().length).length);
          if (shipped) problems.push(`${label}: ${shipped} parts of the old canvas still show`);
        }
        await radial(page, label, added, ".e-canvas");
        // The radial ends centred on #438. Flow must show the same selection.
        await page.click('[data-view="flow"]');
        const marked = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.node[aria-pressed="true"]')].map((node) => node.dataset.node).join());
        if (marked !== "ticket:438") problems.push(`${label}: Flow marks "${marked}" after selecting #438 in Radial`);
        for (const view of variant === "e2" ? ["runs", "decisions"] : ["decisions"]) {
          await page.goto(address(view));
          await page.waitForTimeout(1200);
          await check(view);
        }
        if (variant === "e2") {
          await page.goto(address("canvas/ticket%3A420"));
          await page.waitForSelector(".detail-title:visible");
          const title = await page.locator(".detail-title:visible").first().textContent();
          if (!title?.includes("release notes")) problems.push(`${label}: a link to #420 on the Canvas page opened "${title}"`);
        }
      }
      await context.close();
    }
  }
}

async function keyboard(design: string) {
  // Keyboard: every stop shows a focus ring, and the first stop is the skip link.
  const keys = await open(design, "busy", "dark", "laptop", { reducedMotion: "reduce" });
  await settle(keys.page);
  const animated = await keys.page.evaluate(() => document.getAnimations().length);
  if (animated) problems.push(`${engine}${design}: ${animated} animations run with reduced motion`);
  for (let stop = 0; stop < 16; stop++) {
    await keys.page.keyboard.press("Tab");
    const focus = await keys.page.evaluate(() => {
      const active = document.activeElement as HTMLElement;
      const style = getComputedStyle(active);
      return { name: active.className || active.tagName, ring: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 };
    });
    if (stop === 0 && focus.name !== "skip") problems.push(`${engine}${design}: first tab stop is ${focus.name}`);
    if (!focus.ring) problems.push(`${engine}${design}: no focus ring on ${focus.name}`);
    if (stop === 12) await keys.page.screenshot({ path: `${out}/${engine}${design}-focus-dark-laptop.png` });
  }
  await keys.context.close();
}

for (const design of designs) {
  for (const theme of ["light", "dark"]) {
    for (const size of Object.keys(sizes) as (keyof typeof sizes)[]) {
      for (const scenario of mode === "quick" ? ["busy"] : states) {
        if (mode !== "quick" && scenario !== "busy" && size === "wide") continue;
        const { context, page, label } = await open(design, scenario, theme, size);
        await settle(page);
        const result = await page.evaluate(audit);
        for (const failure of result.contrast) problems.push(`${label}: contrast ${failure}`);
        for (const control of result.small) problems.push(`${label}: target under 24px ${control}`);
        if (result.overflow) problems.push(`${label}: page scrolls sideways`);
        const shifts = await page.evaluate(() => (window as unknown as { shifts: number }).shifts);
        if (shifts > 0.02) problems.push(`${label}: layout shift ${shifts.toFixed(3)}`);
        await page.screenshot({ path: `${out}/${label}.png`, fullPage: true });
        if (design === "d" && scenario === "busy") await radial(page, label);
        await context.close();
      }
    }
  }
  // Loading: the skeleton, then the report, with no shift of anything that stays on the page.
  const loading = await open(design, "loading", "light", "laptop");
  await loading.page.waitForSelector(".skeleton");
  await loading.page.screenshot({ path: `${out}/${design}-loading-light-laptop.png` });
  await settle(loading.page);
  const loadShift = await loading.page.evaluate(() => (window as unknown as { shifts: number }).shifts);
  if (loadShift > 0.02) problems.push(`${design}: layout shift ${loadShift.toFixed(3)} when the report arrives`);
  await loading.context.close();
  await keyboard(design);
}

for (const variant of ["e3", "e2", "e"] as const) if (!process.env.DESIGNS || process.env.DESIGNS.split(",").includes(variant)) await shippedImproved("", variant);
await browser.close();
browser = await firefox.launch();
engine = "firefox-";
for (const design of designs) {
  for (const theme of ["light", "dark"]) {
    for (const size of ["phone", "laptop"] as const) {
      const { context, page, label } = await open(design, "busy", theme, size);
      await settle(page);
      const result = await page.evaluate(audit);
      for (const failure of result.contrast) problems.push(`${label}: contrast ${failure}`);
      for (const control of result.small) problems.push(`${label}: target under 24px ${control}`);
      if (result.overflow) problems.push(`${label}: page scrolls sideways`);
      await page.screenshot({ path: `${out}/${label}.png`, fullPage: true });
      if (design === "d") await radial(page, label);
      await context.close();
    }
  }
  await keyboard(design);
}
for (const variant of ["e3", "e2", "e"] as const) if (!process.env.DESIGNS || process.env.DESIGNS.split(",").includes(variant)) await shippedImproved("firefox-", variant);
await browser.close();
console.log(problems.length ? problems.join("\n") : "No problems found.");
process.exit(problems.length ? 1 : 0);
