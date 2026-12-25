# Dashboard design lab

A lab for the workstream page and its Canvas. It changes no file under `src/` and no spec. The designs
read the `PrivateView` that Factory's own private API serves, and the shipped dashboard runs beside them,
unchanged, on the same data. The default view, E3, is the shipped dashboard itself with additions.

```sh
bun install --frozen-lockfile
bun lab/dashboard-design/serve.ts                                   # http://127.0.0.1:8983/, opens E3
bun lab/dashboard-design/shots.ts http://127.0.0.1:8983 <output directory>
```

`/lab` lists every design in every scenario. `/current` is the shipped dashboard.

## Provenance

| What | Where it comes from |
| --- | --- |
| Base | `feature/factory-workspace` at `6cd798df`. The lab is one directory, `lab/dashboard-design/`. |
| Data path | `serve.ts` runs `privateWorkspace` on an in-memory `reportStore`, publishes each report through `POST /api/v1/lab/<stream>/reports`, and the designs read `GET /api/v1/lab/<stream>/view`. Validation, staleness, `projectCanvas` and `decisionEvidence` are the product's. |
| Shipped page | `factoryHandler` serves `/current`, `/dashboard.css`, `/dashboard.js` and `/api/` reads. `dashboard.ts` is built by the lab server into `dist/`. |
| Product code the designs import | `canvasRelationships` and `canvasLabel` (`src/canvas-model.ts`), `relationshipCurve` (`src/canvas-layout.ts`), `acceptanceDraft`, `holdAcceptanceDraft` and `acceptanceChoices` (`src/decision-draft.ts`), `ownerHolds` (`src/history.ts`), and the types in `src/view.ts` and `src/context.ts`. |
| `fixture` scenario | The triage report and context from `tests/browser-server.ts`: #318 with 92 unverified dependencies, an integration base and a cycle with #319. `docs/canvas-interface.md` names it as the Canvas verification case. |
| `busy`, `quiet` scenarios | Written for the lab in `scenarios.ts`, in the same report and context format. Sample data, no real repository. |
| Dark palette | The VH Midnight values in `src/public/dashboard.css` (`body.cockpit`). The light palette is new. |
| Draft reply wording | Copied from `draftMessage` in `src/dashboard.ts`, which is not exported. |
| Predecessor | A first lab on `michielvha/vh-adlc`, branch `lab/workstream-dashboard-design`, built on the older `prototype/workstream-page` reader. This lab replaces it. The token set, the checks script and the layered graph were carried over and adapted. |

The lab is read-only. It forwards only GET requests, sends no reply, and its draft choices copy text.

## E3: the shipped dashboard, improved (the default)

The owner's feedback on E2 (relayed by the orchestrator, 25 December 2026): the approach is fine, with two
changes. The lab's radial is worse than the shipped one, so the shipped radial canvas stays as it is and
the Flow map is added beside it. And the full decision cards from E were better than E2's compact rows.
E3 is that set. Like E and E2 it is the product's own page with one style sheet and one script
(`variants/e3.ts`) added.

| Page | What E3 shows | What an implementation changes |
| --- | --- | --- |
| Overview, **Needs you** | The full decision cards from E: target, reason, prior ruling, recommendation, and one row per choice with the exact reply and **Copy reply**. The card spans the row. | `renderOverview` in `src/dashboard.ts`: cards from the open questions and `ownerHolds` instead of `list(items...)` and the `hold-count` link. |
| Overview, one line | "6 blocked items, see what waits on what", a link to the Canvas page. | One link after `.overview-columns`, with the corrected blocked count. |
| Overview, **Latest** | The last three history entries under Next steps, with **Full history** to Runs. | A small card fed by deliveries, decisions and recorded runs. |
| Canvas | The shipped radial canvas, unchanged: its map, camera, overview map, search, filters, List and inspector. **Flow** is a third button beside Graph and List. It shows the Flow map where the radial map is and leaves everything around it in place. | One more view in `setupCanvas` (`src/canvas.ts`), drawn by `graph.ts`. |
| Runs | The **Timeline** card above the shipped list, as in E2. | A card in the Runs view. |

How Flow sits in the shipped Canvas:

- The button is a copy of the product's Graph button in the same group, so it looks and focuses like its
  neighbours.
- Selecting a box in Flow selects that item in the shipped canvas, through the address the product already
  uses (`#canvas/ticket%3A420`), so the shipped inspector shows it. A decision box selects the question,
  and a stack selects the item whose prerequisites it folds.
- Flow marks whatever the shipped canvas has selected when it opens. Graph and List return to the shipped
  views with that selection kept.
- The shipped inspector, breadcrumb, search and filter controls stay visible in Flow. Search and filters
  do not narrow the Flow map yet.

No styling bug was found in the shipped radial canvas itself, so E3 changes nothing in it. One thing there
is data, not styling, and is left alone: an item with blocking dependencies is labelled Queued in the
inspector. The lab's own radial (`radial.ts`) is not used by E3. It remains in B, D, E and E2.

## E2: compact rows and the lab radial (kept for comparison)

The owner's feedback on E (relayed by the orchestrator, 25 December 2026): the additions are right, but
Overview now carries too much. E2 keeps every addition and every fix and spreads them over the shipped
pages. Like E it is the product's own page with one style sheet (`e.css` plus `variants/e2.css`) and one
script (`variants/e2.ts`) added. `overlay.ts` holds what E and E2 share. The owner also confirmed that the
dashboard is per workstream, which is the rule the corrected counts follow.

| Page | What E2 shows | What an implementation changes |
| --- | --- | --- |
| Overview, **Needs you** | Back at its shipped size beside In motion. Each decision is one row: the question (a link to it in Decisions), the item it is for, the recommended choice and how many others there are, the exact reply and a **Copy reply** button. At most three rows, then **All decisions**. A decision with several choices and none recommended shows **Choose**, which opens it in Decisions. An acceptance hold offers its accept draft. | `renderOverview` in `src/dashboard.ts`: rows from the open questions and `ownerHolds` instead of `list(items...)` and the `hold-count` link. |
| Overview, one line | "6 blocked items, see what waits on what", a link to the Canvas page. It reads "Nothing is blocked" when that is so. | One link after `.overview-columns`, with the corrected blocked count. |
| Overview, **Latest** | The last three history entries under Next steps, with **Full history** to Runs. | A small card fed by deliveries, decisions and recorded runs. |
| Canvas | The Flow map and the radial view, with the Flow and Radial switch, the shared selection, the shared legend and the inspector, in place of today's canvas. A link to one item (`#canvas/ticket%3A438`) still selects it, and on a narrow screen opens its detail. | `setupCanvas` in `src/canvas.ts` is replaced by `graph.ts`, `radial.ts` and the inspector. The lab hides the shipped canvas with CSS and leaves its code running. |
| Runs | A **Timeline** card above the shipped list: runs, deliveries and recorded decisions together by day. Runs is where the shipped navigation already keeps history, so there is no new page. | A card in the Runs view. The shipped list below it repeats the runs and deliveries; the owner can choose to keep one of the two. |

Not in E2 because the shipped Canvas page does not have them either way: search and filters do not act on
the new canvases yet, and the camera controls are gone because neither canvas needs a camera.

**Sending replies is future work.** The owner confirmed that sending a reply from the dashboard is the
goal. It is not built, so every reply control in the lab copies the exact text and says so. When sending
exists, the same button should open the product's existing confirmation with the exact reply and its
destination.

## E: the same additions, all on Overview (kept for comparison)

The owner's correction (relayed by the orchestrator, 25 December 2026): the goal is good information,
properly displayed, not a restyle. The existing design stays: the original cards, the Board, the Inbox,
the sidebar and the VH Midnight look. E is therefore not a new page. `/lab/e` is the product's own
`index.html`, `dashboard.css` and `dashboard.js`, served by `factoryHandler`, with one style sheet
(`variants/e.css`) and one script (`variants/e.ts`) added. Board, List, Canvas, Decisions, Runs, Devices
and Settings are exactly the shipped views. A through D stay in the lab for comparison.

### What changed versus the shipped page

Added to Overview, inside the shipped panels (`.panel.overview-card`, `.overview-heading`):

| Addition | Where on the page | What an implementation changes |
| --- | --- | --- |
| Decisions with their replies | In the **Needs you** card, which now spans the row. Each question shows its target, reason, prior ruling, recommendation and one row per choice with the exact reply and a copy button. A queue hold that awaits one exact revision shows the three draft choices. It replaces the three-line list and the "N queue holds" link. | `renderOverview` in `src/dashboard.ts`: render the open questions and `ownerHolds` as cards instead of `list(items...)`. In the product the reply control should be the existing confirmation flow from Decisions; the lab can only copy. |
| History | A card beside **In motion**: runs, deliveries and recorded decisions in one timeline by day, with state, source link and the coverage note. | A new card in `renderOverview`, fed by `report.deliveries`, `report.decisions` and `report.recordedRuns`. |
| Flow map, "What waits on what" | A card under **Next steps**. | `graph.ts` and `graph.css` as a new module over `context.canvas`. |
| Radial canvas | The second view of that card, behind a Flow and Radial switch. One selection serves both. | `radial.ts` and `radial.css`. It can replace the layout inside the shipped Canvas view later; here it only sits on Overview. |
| Inspector | Beside the map from 1280 pixels, a dialog below that. Relationships grouped by meaning, evidence one click away. | The shipped Canvas inspector already has this content; the lab uses its own copy so the shipped view stays untouched. |

Fixed, each with its cause in the shipped source:

| Problem | Cause | Fix in `e.css` or `e.ts` |
| --- | --- | --- |
| Bare underlined links under the Decisions panel ("Platform release 0.9 / Rotate the signing key ... Queue hold #412") | `updateAttention` writes `section.owner-holds` with an `h3`, a `ul` and plain links into `#other-workstream-attention`. In the Decisions view `dashboard.css` resets `.owner-holds` to no padding, margin or border, and no rule styles the links. | The block gets padding, a divider, the heading "Other workstreams" with a count, and each link becomes a row. |
| "5 queue holds" as a bare link touching the card's left border | `.hold-count` only sets `display: inline-flex`; it has no padding or colour. | Styled and padded. In E it is hidden, because the holds are cards. |
| "Owner decision" touching the right border of Next steps | `.next-step-list li` has no end padding. | End padding on the row, and the row's start aligned with the heading. |
| "Decisions" title and its filter row touching the panel's left border | `#workstream-questions-title` and the filters inside `#workstream-questions` have no inline padding. | Padding added. |
| Needs you says 5 on a workstream with 3 open decisions | `attentionCounts` sums the questions of every workstream the owner can see, and the tile and sidebar badge show that sum under one workstream's name. Holds are counted separately and not added. | The tile and the badge show this workstream's open decisions, questions and acceptance holds together. Other workstreams keep their own list and count. |
| Blocked says 1 while six items are stuck | `metrics` counts sessions whose state is `blocked`. A work item blocked by a dependency, a failed session and an unknown session are not counted. | Blocked counts work items that have a blocking or conflicting dependency or a reported blocker, plus failed and unknown sessions. |
| "Open inbox" and similar heading links are 12 pixels tall | `.overview-heading a` sets a 0.75rem font and no minimum height. | A 24 pixel minimum height. |

Seen and left alone, because they are outside what was asked: Queue summary says "Latest delivery: None
recorded" on a report with four deliveries, and its "Waiting on" prints a raw blocker ID
("vendor-quota Registry quota from the vendor"). In the lab the "Other workstreams" list repeats one name
because three lab streams share a report title; that is the lab's data, not the page.

E is dark only, as the shipped page is. The lab's light palette applies to A through D.

## What is wrong today

Design intent, from `docs/canvas-interface.md`: the Canvas answers "Where should I look? What depends on
this item? What evidence supports that relationship?" with "quiet membership connections and a bounded
first neighborhood", an inspector that puts "decisions and blocked items first", and relationship labels
and arrowheads that "carry direction independently of color". The spec adds that the owner wants to
"follow a blocker to its source". Checked on the busy sample and on the #318 fixture:

- **Hierarchy.** The Canvas opens on a star. For "Cut the release candidate" the two prerequisites that
  block it are two of fourteen spokes of the same length and weight; twelve unverified changelog entries
  take the rest of the ring. The item itself is labelled **Queued**, although the inspector lists two
  blockers. On Overview the largest element is the workstream name at 52 pixels, above four count tiles.
- **Density.** Thirty circles of one size, each with a two-line label, and a "Depends on" label on every
  spoke. The label repeats thirty times and says nothing a spoke does not. The fixture shows "30 shown of
  98 nearby" with every shown node the same.
- **Scanning.** A radial layout has no reading direction, so "what must happen first" has to be read off
  arrowheads one spoke at a time. A chain of three (decision, guide, release notes, candidate) cannot be
  seen at all: each hop is another focus. Counts disagree between views: on the busy sample Overview says
  1 blocked and 5 need you, its Needs you panel lists 2 questions, and six work items are in fact stuck.
- **The canvas.** Membership edges to the workstream root are drawn as dashed lines through the middle of
  the dependency picture. Blocking and non-blocking prerequisites differ only by line colour (pink against
  blue). Base available, unverified, satisfied and conflicting all draw the same blue line; the state is
  only in the inspector. A cycle is two overlapping pink arcs.
- **States.** Fresh and stale are one small word. A conflict between sources is an ordinary line on the
  map and two grey words ("Conflicting records") in the inspector. A session that failed and one that is
  unknown look like any other circle. Overview and Decisions show unstyled links ("5 queue holds", repeated
  workstream headings) under the styled panels.
- **Colour.** Dark only. A light system setting is ignored. Teal marks issues, pull requests and the focus
  alike, whatever their state, so the map's main colour says nothing about what needs attention.
- **Typography.** Node labels are bold white with a text shadow over crossing lines, which is the hardest
  text on the page to read and also the most important. Dates are absolute.
- **Motion.** Pan and zoom are direct and respect reduced motion. Nothing tells the owner what changed
  after a refresh.
- **Accessibility.** The List view and the inspector carry the full content and keyboard support is
  careful. The graph itself is one tab stop with arrow-key movement, which is correct but undiscoverable,
  and at 390 pixels the map shows the focus and clipped labels on every edge of the viewport.

## The designs

Shared by all four: light and dark tokens with measured AA contrast, one vocabulary of icon, word and
colour for item states and another for relationship states, a line style per relationship state, relative
times with the exact time on hover, a flag on work checked long before the report, raw text for every
report field, source links that open away from the page, and evidence (excerpt, time checked, source) one
click from every relationship.

- **A. Brief** (`variants/a.ts`). No graph. A reading page: counts, every decision in full with its prior
  ruling and exact replies, then blocked work with its prerequisites as state chips and the evidence under
  a disclosure, then running, queued and finished work. History is a rail.
- **B. Rings** (`variants/b.ts`, `radial.ts`). Factory's radial Canvas kept, as the spec chose it, and
  reworked. The focus is in the middle and neighbours sit in four fixed sectors by meaning: decisions above,
  what it depends on to the left, what it blocks to the right, sessions and runs below. A sector shows its
  most pressing members and folds the rest into one count. Line style carries the state. The workstream
  view uses the same sectors for needs you, blocked, running and queued. A persistent inspector groups
  relationships by meaning.
- **C. Flow** (`variants/c.ts`, `graph.ts`). The whole workstream as one left-to-right dependency map:
  decisions and prerequisites on the left, what they unblock on the right. Four or more similar leaf
  prerequisites become one stack, so #318's 92 unverified dependencies are a single box. A reported cycle
  is bracketed. On a phone the same graph runs top to bottom with arrows in the margin.
- **D. Desk** (`variants/d.ts`), the combined design and the default. From A: decisions in full and first,
  the counts as links, the history rail. From C: the Flow map in place of a blocked list, with stacks and
  line styles. From B: the radial canvas as a second view, and the inspector grouped by meaning with
  evidence on each relationship, which takes over the rail when something is selected.

### The two canvases in D

The owner chose D with both views of the same data (relayed by the orchestrator, 25 December 2026). **Flow**
is the default and **Radial** sits beside it behind one switch in the canvas header.

| | Flow | Radial |
| --- | --- | --- |
| Shows | Every chain in the workstream at once | One item and its direct neighbours |
| Answers | What does this answer or fix unblock, and how far does it reach? | What surrounds this item, by kind? |
| Layout | Columns, prerequisites left, dependents right | Fixed sectors: decisions above, depends on left, blocks right, sessions and runs below |
| Many neighbours | Four or more similar leaves become one stack | A sector shows its most pressing members and folds the rest into a count |
| With no selection | All chains | The workstream in the middle: needs you, blocked, running, queued |

Both use the same state colours, the same line style per relationship state and the same legend
(`legendHtml` in `graph.ts`). One selection serves both: selecting a box in Flow centres Radial on it,
selecting a neighbour in Radial marks it in Flow, and both open the same inspector. Returning to the
workstream in Radial, or closing the inspector, clears the selection in both. A decision in either view
leads to its full card at the top of the page.

On a phone the radial keeps its order and becomes rows: decisions, depends on, the item, blocks, sessions
and runs. A row holds two neighbours with three lines of title each, the rest is a button in the row's
caption that lists them in the inspector, and an empty sector takes no room. On wider screens an empty
sector stays as a dashed caption with a zero, so "blocks nothing" is stated.

The spec records that the owner reviewed a fixed-column build before choosing the radial layout. C and D
use columns, with three changes from that build as the spec describes it: the map covers the whole
workstream instead of one neighbourhood, fan-out is folded, and membership edges are not drawn. B stays
with the recorded choice, and D now carries both.

## Checks

`shots.ts` captures every design in both themes at 390, 1366 and 1920 pixels in Chromium across the
busy, fixture, quiet, empty, stale, error and loading scenarios, then repeats the busy scenario in Firefox
at phone and laptop sizes. In the combined design it also switches to the radial canvas, centred on the
workstream and then on one item, and checks that no neighbour falls outside the canvas. It fails on text contrast under 4.5:1 (3:1 for large text), a control under 24
pixels, sideways scrolling, a layout shift above 0.02 after first paint or when the report arrives
(Chromium only), a keyboard stop without a 2 pixel focus ring, a console error, or an animation running
under `prefers-reduced-motion`.

For E, E2 and E3 the same checks run on what the lab added, in both engines, on the busy, fixture, quiet, stale
and empty workstreams, with more: the Needs you tile, the sidebar badge and the number of decisions shown
agree (E2 shows at most three); no bare underlined link remains in the cross-workstream list; and a
selection made in Radial is the selection in Flow. For E2 they also follow the Overview line to the Canvas
page, confirm that no part of the old canvas still shows, audit Runs and Decisions, and open a link to one
item. For E3 they confirm that the Canvas page opens on the shipped map, that Flow replaces only the map,
that selecting a box changes the address and the marked box, that Flow is the only pressed view button
while it shows, and that Graph brings the shipped map back. The shipped parts of the page are not audited.

Not covered: pan and zoom (no design needs a camera, because each bounds what it shows), search and
filters, sending a reply, and a screen reader pass.
