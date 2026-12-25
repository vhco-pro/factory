---
status: draft
status_description: "Drafted from the accepted design lab variant E3. Waiting for its one spec review and the owner's acceptance. Implementation is deferred by the owner."
issue: https://github.com/vhco-pro/factory/issues/3
branch: feature/dashboard-decisions-and-flow
goal: "On one workstream's dashboard the owner reads each open decision with its replies on Overview, follows what waits on what in a Flow view of the Canvas, and sees counts that match that workstream."
covers:
  - src/dashboard.ts
  - src/canvas.ts
  - src/canvas-flow.ts
  - src/history.ts
  - src/decision-draft.ts
  - src/canvas-model.ts
  - src/canvas-projection.ts
  - src/public/dashboard.css
  - src/public/index.html
  - tests/browser.spec.ts
  - tests/canvas-flow.test.ts
  - tests/overview-counts.test.ts
  - tests/browser-server.ts
  - docs/canvas-interface.md
  - README.md
---

# Plan: Dashboard decisions and Flow view

Add decisions with their replies to Overview, a Flow view to the Canvas beside the radial map, a combined
timeline to Runs, and correct the counts and spacing defects of the workstream dashboard.

## Context

### Owner summary

You reviewed five variants in the dashboard design lab and accepted the last, E3, on 25 December 2026.
This document turns E3 into the feature to build. You deferred the implementation; accepting this
document does not start it.

The existing design stays: the sidebar, the count cards, Board, List, the Inbox and the VH Midnight look.
The feature adds to it.

- **Overview.** The Needs you card shows every open decision of the workstream as a full card: what it is
  for, the reason, any prior ruling, the recommendation, and each choice with its exact reply and a copy
  button. One line below links to the Canvas ("6 blocked items, see what waits on what"). A small Latest
  card shows the last three history entries and links to Runs.
- **Canvas.** The radial map is unchanged. Flow becomes a third view beside Graph and List. It draws the
  workstream's dependency chains left to right, folds a large fan-out into one stack, and shares the
  selection and the inspector with the radial map.
- **Runs.** A Timeline card shows runs, deliveries and recorded decisions together, above the existing list.
- **Corrections.** Needs you and the sidebar badge count this workstream only. Blocked counts every stuck
  work item. An item with a blocking dependency is labelled Blocked, where it reads Queued today. The
  bare link lists and the content that touches panel borders are fixed.

Replies are copied, not sent. You confirmed that sending from the dashboard is the goal; it is not built,
and this feature does not build it. Decisions keeps its existing confirmation flow.

Nothing here adds an API, a stored field or a permission. Every addition reads the view the dashboard
already receives. It builds on `feature/factory-workspace`, which is not merged, so its branch starts
from that work.

Proof is planned, not observed. The lab's checks passed on the lab overlay in Chromium and Firefox; the
criteria below need the same behavior from the product's own code, proven by its browser tests. One spec
review is still to run.

Accepting authorizes the task breakdown and, when you ask for it, the implementation on this branch. It
authorizes no merge and no release.

### Background

The harm: the owner of a workstream opens Overview to see what needs them and gets a wrong number and no
way to act. On the lab's busy sample the Needs you tile showed 5 for a workstream with 3 open decisions,
Blocked showed 1 while six items were stuck, and the card listed two question titles and a link reading
"5 queue holds". To read a decision's choices the owner has to leave for Decisions. To see why an item is
stuck they open the Canvas, where its two blocking prerequisites are two of fourteen spokes of equal
weight. This happens on every visit and does not heal.

The simplest alternative without new code is to keep using the Decisions inbox and the radial Canvas
as they are and fix only the CSS. That leaves the wrong counts and keeps a chain of blockers invisible
as a chain. The owner compared the alternatives in a working lab and chose this design, so the design is
the smallest set that the owner confirmed solves it.

The current state, read at `6cd798df` on `feature/factory-workspace`:

- The Blocked tile counts sessions whose state is `blocked` and nothing else (`src/dashboard.ts:788`).
- The Needs you tile and the sidebar badge sum the questions of every workstream the viewer can see when
  the attention read succeeds (`src/dashboard.ts:800`), and queue holds are counted apart
  (`src/dashboard.ts:802`).
- Overview's Needs you card lists at most three item titles and one link to the hold count
  (`src/dashboard.ts:1472`, `src/dashboard.ts:1484`).
- Decisions for other workstreams are written as `section.owner-holds` lists of plain links
  (`src/dashboard.ts:824`). In the Decisions view those sections are reset to no padding, margin or
  border (`src/public/dashboard.css:144`), and no rule styles the links.
- `.hold-count` sets only its display (`src/public/dashboard.css:1002`). Rows of Next steps have no
  inline end padding (`src/public/dashboard.css:988`). Heading links use a 0.75rem font and no minimum
  height (`src/public/dashboard.css:108`).
- A queued ticket's Canvas status is `awaiting-owner` or `queued` (`src/canvas-projection.ts:42`). A
  blocking dependency does not change it, so the inspector labels a blocked item Queued
  (`src/canvas.ts:13`).
- The Canvas offers Graph and List in one button group (`src/canvas.ts:84`) and keeps its selection in
  the address (`src/canvas.ts:483`).
- The Canvas design keeps the deterministic radial layout (`docs/canvas-interface.md:32`), which the
  workspace spec records the owner choosing after a fixed-column build
  (`docs/specs/factory-workspace.md:128`).

## Scope

In scope, for the workstream the dashboard has selected:

- Decision cards with copyable replies in Overview's Needs you card.
- One Overview line that links to the Canvas and states the blocked count.
- A Latest card on Overview with the last three history entries.
- A Timeline card on Runs.
- A Flow view in the Canvas, beside Graph and List, sharing selection, inspector, search and filters.
- Corrected Needs you, sidebar and Blocked counts, and the Blocked label for an item with a blocking
  dependency.
- The spacing and list styling corrections listed in Design.

Out of scope:

- Not handled: sending a reply from Overview. The owner confirmed it is the goal and deferred it. Overview
  copies the reply and links to the decision in Decisions.
- Not handled: any change to the radial map, its camera, its overview map or its List view.
- Not handled: a light theme. The lab has one for its other variants; the product stays on VH Midnight.
- Not handled: the lab's own radial canvas (`lab/dashboard-design/radial.ts`). The owner preferred the
  shipped one.
- Not handled: Queue summary's "Latest delivery: None recorded" on a report that has deliveries, and its
  raw blocker ID under "Waiting on". Both were seen in the lab and left for their own change.
- Not handled: the public ledger preview's Overview. The additions apply where the dashboard reads the
  private view with its Canvas projection; the preview keeps today's Overview.

## Design

### Design reference

The accepted design is variant **E3** of the dashboard design lab.

| What | Where |
| --- | --- |
| Lab path | `lab/dashboard-design/` |
| Lab commit | `f848b141` on `lab/factory-dashboard-design`, an ancestor of this branch |
| Accepted variant | E3: `variants/e3.ts`, with `overlay.ts`, `graph.ts`, `graph.css`, `shared.ts`, and the styles `variants/e.css`, `variants/e2.css` and `variants/e3.css` |
| Run it | `bun lab/dashboard-design/serve.ts`, then `/lab/e3?workspace=lab&workstream=busy` |
| Provenance and per-page table | `lab/dashboard-design/NOTE.md`, sections "Provenance" and "E3" |
| Owner's acceptance | 25 December 2026, relayed by the workstream orchestrator: "yeah okey for the dashboard design lab can commit the spec and the lab I will implement it at some later stage" |

Per page, from the lab's note:

| Page | Lab behavior | Lab source | Product change |
| --- | --- | --- | --- |
| Overview, Needs you | Full decision cards, card spans the row | `askCard` in `shared.ts`, `injectOverview` in `variants/e3.ts` | `renderOverview` in `src/dashboard.ts` |
| Overview, line and Latest | One link to Canvas, last three history entries | `overviewExtras` in `overlay.ts` | `renderOverview` |
| Canvas | Radial untouched, Flow as a third view | `graph.ts`, `graph.css`, `injectCanvas` in `variants/e3.ts` | `setupCanvas` in `src/canvas.ts` and a new module, `src/canvas-flow.ts` |
| Runs | Timeline above the list | `injectRuns` in `overlay.ts`, `historyList` in `shared.ts` | The Runs view in `src/dashboard.ts` |
| Counts | This workstream only; every stuck item | `counts` in `overlay.ts`, `buildModel` in `shared.ts` | `metrics` and `attentionCounts` in `src/dashboard.ts` |
| Styling | Padding, list rows, link height | `variants/e.css`, first two blocks | `src/public/dashboard.css` |

The lab is an overlay: it adds a script and a style sheet to the shipped page and rewrites parts of it
after the product has drawn them. The product implements the same behavior in its own render functions.
The lab's files are the reference for behavior, layout and wording, not code to ship as they are. They
stay in the repository until this feature is complete.

### Terms

| Term | Meaning in this feature |
| --- | --- |
| Open decision | A reported question the owner has not answered, or a queue hold that awaits acceptance (`ownerHolds` in `src/history.ts`), in the selected workstream. A hold that an open question already covers for the same work item and revision counts once. |
| Stuck work item | A work item with at least one dependency in state `blocked` or `conflict`, or with a reported blocker that has no verified endpoint, or whose session is `blocked`, `failed` or `unknown`. A work item with an open decision counts under Needs you, not here. |
| Work item | A queue ticket, with the session that tracks it folded in, or a session with no ticket. References and recorded decisions are not work items. |
| Flow | The Canvas view that lays dependency chains out by order. |
| Stack | One Flow box standing for four or more prerequisites of one item. |

### Overview

`renderOverview` draws the Needs you card across the full row, above In motion, and fills it with one
card per open decision in report order. A card shows, in this order: the work item it is for with its
reference and, when one exact revision is named, that revision; the question; the reason when it differs
from the question; the first prior ruling from the decision evidence with its state, excerpt, time checked
and source link; the recommendation; one row per choice with its label, detail, a Recommended mark, the
exact reply text and a **Copy reply** button; and a line naming the reply channel with a link to the
source. A queue hold that awaits acceptance of one exact revision shows the three draft choices of
`acceptanceChoices` with the wording `draftMessage` produces, and the line "These are drafts: copying one
publishes nothing." A decision with no recorded choices says so and links to its source. With no open
decision the card reads "Nothing needs you right now."

Each card's question links to that decision in Decisions (`#decisions/<id>`), where the existing
confirmation flow is unchanged. Copying uses the clipboard and, where the browser refuses, selects the
reply text so the owner can copy it. A status message announces the result. The button's label changes
to "Copied" for two seconds and nothing else on the page moves.

Under the two cards sits one link to `#canvas`: "N blocked items, see what waits on what", with N the
count of stuck work items, or "Nothing is blocked. See what waits on what" at zero. Under Next steps a
Latest card lists the three newest history entries, each with its title, kind, state for a run, and
time, and links to Runs as "Full history". History entries are the report's deliveries, recorded
decisions and recorded runs, newest first, with undated entries last.

The count tiles keep their look. Needs you shows the number of open decisions, and the sidebar badge
shows the same number. Blocked shows the number of stuck work items. Sessions and In progress are
unchanged. Decisions for other workstreams stay in their own list and are not added to either number.
The dashboard is per workstream; the owner confirmed that rule with E2.

### Canvas

`setupCanvas` gains a third view, drawn by a new module, `src/canvas-flow.ts`, that holds the Flow layout apart from the page so it can be tested without a browser. The view group holds Graph, List and Flow, and exactly one is pressed.
Flow replaces the map area only. The breadcrumb, search, Filters, the inspector and, on narrow screens,
the Details drawer stay as they are. Graph remains the default view, and the choice of view lasts for the
page visit.

Flow draws, for the selected workstream:

- A box per work item that takes part in at least one dependency, per referenced item it depends on, per
  open decision that names a work item, and per reported blocker without a verified endpoint.
- Columns by order: a box sits one column to the right of the furthest thing it waits on. A box that
  waits on nothing sits in the column just before the nearest thing it unblocks. A reported cycle stays
  visible and cannot loop the layout: a box already on the path keeps its column, and two boxes that end
  in one column are joined by a bracket on their right.
- An arrow from each prerequisite to its dependent, and from each decision to the item it holds. Line
  style states the relationship: blocking is solid and heavy, base available is solid and thin,
  unverified and reported blockers are dotted, satisfied is dashed, and conflicting sources use a
  dash-dot line. A legend under the map shows each style in use with its name. Colour repeats the state
  and is never the only signal.
- A stack where one item has four or more prerequisites in the same state that nothing else depends on
  and that wait on nothing themselves. The stack names its count and state and the first two titles.
- Each work item box shows its state as an icon and a word, its reference, its harness when a session
  tracks it, its title, and how many boxes it waits on and unblocks.

Positions are deterministic: the same report gives the same layout. Below 768 CSS pixels the columns
become rows, top to bottom, and the arrows run in a margin on the left. Flow has no camera; the map
scrolls with the page.

Selection is shared through the mechanism the Canvas already has. Selecting a box selects that item in
the Canvas, which updates the address (`#canvas/<id>`) and the inspector. A decision box selects the
question, and a stack selects the item whose prerequisites it folds, so the inspector lists them. When
Flow opens it marks the box of the current selection and emphasizes the arrows that touch it. Graph and
List return with the selection kept. Search results and the shared filters apply to Flow as they do to
Graph: a filtered-out item is not drawn, and selecting a search result marks its box.

The ticket status the projection reports becomes `blocked` when the ticket has a dependency in state
`blocked` or `conflict` and no owner hold, so the inspector, List and Flow label it Blocked. An owner
hold keeps `awaiting-owner`, which the owner must clear first.

Flow is drawn from `context.canvas` and the report in the view the page already holds. It adds no
request, so the authorization, staleness and membership rules of the existing projection apply
unchanged. Every report-controlled string is written as text. Only HTTPS evidence and source addresses
become links, and they open in a new tab without a referrer, as the inspector's links do.

### Runs

The Runs view gains a Timeline card above its existing list: every history entry grouped by day, newest
first, each with its kind (Run, Delivered, Decided), a run's state, title, detail, time and source link.
Entries beyond the newest twelve are behind one disclosure. When history coverage is not complete the
card says so. The existing list and its filters are unchanged.

### Styling corrections

All in `src/public/dashboard.css`:

- The list of other workstreams' decisions gets a heading "Other workstreams" with its count, inline
  padding that matches the panel, and each link drawn as a bordered row without an underline.
- Rows of Next steps get inline padding at both ends that matches the card heading.
- The Decisions title and its filter row get the panel's inline padding.
- Links in card headings get a minimum height of 24 CSS pixels.

### Concurrency, failure and upgrade

The dashboard redraws on each read. The additions are part of the same render, so a new report replaces
them with the rest of the view. An open disclosure and keyboard focus inside a decision card or the
Timeline survive a redraw of an unchanged report, as the existing views do. On a stale view the cards
remain readable and the existing stale label applies; copying still works because it sends nothing. A
failed read leaves the last view in place, as today. The feature stores nothing, so there is no
migration, and reverting the release restores today's dashboard.

## Acceptance Criteria

- [ ] AC-01: On Overview, the Needs you card shows one card for every open decision of the selected
      workstream, and each card shows the work item, the question, the recommendation when one is
      recorded, and every recorded choice with its exact reply text.
- [ ] AC-02: A queue hold that awaits acceptance of one exact revision appears as a card with the
      accept, request changes and defer drafts for that revision and issue, and states that copying a
      draft publishes nothing.
- [ ] AC-03: A decision with recorded prior evidence shows the first ruling's title, state, excerpt and
      source link on its card.
- [ ] AC-04: Activating Copy reply puts exactly that choice's reply text on the clipboard, announces it,
      sends no request, and moves no other content on the page.
- [ ] AC-05: The Needs you tile, the sidebar badge and the number of decision cards are equal, and none
      of them changes when another workstream the viewer can see has open decisions.
- [ ] AC-06: The Blocked tile equals the number of stuck work items of the selected workstream, counting
      items blocked by a dependency, items with a reported blocker, and failed and unknown sessions.
- [ ] AC-07: Overview shows one link to the Canvas that states the number of stuck work items, and reads
      "Nothing is blocked" when there are none.
- [ ] AC-08: Overview shows the three newest history entries with a link to Runs, and Runs shows a
      Timeline of runs, deliveries and recorded decisions grouped by day, newest first.
- [ ] AC-09: The Canvas offers Graph, List and Flow with exactly one pressed, opens on Graph, and Graph
      and List behave as they did before this feature.
- [ ] AC-10: In Flow every prerequisite is drawn in a column to the left of each item that depends on
      it, every arrow points from the prerequisite to the dependent, and the legend names each line
      style in use.
- [ ] AC-11: In Flow an item with four or more unverified prerequisites that nothing else touches shows
      them as one stack with their count, and a reported two-item cycle shows both items and both
      arrows.
- [ ] AC-12: Selecting a box in Flow sets the address to that item and shows it in the inspector. Opening
      Flow marks the box of the item the Canvas has selected. Returning to Graph keeps that selection.
- [ ] AC-13: An item with a blocking dependency and no owner hold is labelled Blocked in the inspector,
      in List and in Flow.
- [ ] AC-14: A filter that hides an item in Graph hides its box in Flow, and selecting a search result
      marks its box in Flow.
- [ ] AC-15: The list of other workstreams' decisions shows a heading with its count and one bordered
      row per decision, with no underlined bare link, and no text in Next steps, the Decisions title or
      its filter row is closer than 8 CSS pixels to its panel's border.
- [ ] AC-16: At 390 CSS pixels wide, Overview and the Canvas in Flow do not scroll sideways, Flow reads
      top to bottom, and every control this feature adds is at least 24 CSS pixels in both dimensions.
- [ ] AC-17: Every text this feature adds has a contrast of at least 4.5 to 1 against its background,
      every control it adds shows a visible focus ring from the keyboard, and it runs no animation when
      reduced motion is requested.
- [ ] AC-18: A report title, question or reply that contains markup is shown as text in the decision
      cards, the Timeline and Flow, and only HTTPS source addresses are links.

## Test Plan

| Criterion | Proof |
| --- | --- |
| AC-01, AC-02, AC-03 | `tests/browser.spec.ts`, new test "Overview shows every open decision with its replies": on the triage fixture with one optioned question, one acceptance hold at `89e772f6` and the prior ruling "Use direct command recovery", assert a card per decision, each choice's reply text, the three draft replies naming `89e772f6` and issue 168, and the ruling's title, excerpt and source link. Runs in desktop Chromium and phone Firefox. |
| AC-04 | Same file, new test "Copy reply copies the exact text and sends nothing": grant clipboard permission, activate Copy reply, read the clipboard and compare it with the reply; record requests during the action and assert none; compare the bounding boxes of the next card before and after. In Firefox, where the permission cannot be granted, assert the reply text is selected and the status message says so. |
| AC-05 | Same file, new test "Needs you counts this workstream": with two fixture workstreams that both have open decisions, assert tile, badge and card count are equal on each, and differ between them as the fixtures do. |
| AC-06, AC-07 | `tests/overview-counts.test.ts`, new unit tests of the count function on reports with a dependency-blocked ticket, a reported blocker, a failed session, an unknown session, an item with an open decision and an empty report; and a browser test that the tile and the Overview line show that number and that the line reads "Nothing is blocked" on a report with none. |
| AC-08 | `tests/browser.spec.ts`, new test "history on Overview and Runs": on a fixture with five dated entries of the three kinds, assert Overview lists the newest three in order with a link to `#runs`, and Runs shows all five under day headings, newest first. |
| AC-09 | The existing Canvas tests in `tests/browser.spec.ts` pass unchanged, and a new test asserts three view buttons, one pressed, Graph pressed on arrival. |
| AC-10, AC-11 | `tests/canvas-flow.test.ts`, new unit tests of the Flow layout on the #318 fixture and on a four-step chain: every prerequisite's column index is lower than its dependent's, 92 unverified leaves give one stack of 92, and the #318 and #319 cycle gives two boxes and two arrows. A browser test asserts the arrows' start boxes lie left of their end boxes and the legend lists the styles drawn. |
| AC-12 | `tests/browser.spec.ts`, new test "Flow shares the Canvas selection": select a box, assert the address and the inspector title; open Flow from a selected Graph node and assert the marked box; return to Graph and assert the selection. Both projects. |
| AC-13 | `tests/canvas-flow.test.ts`, a projection test that a ticket with a blocking dependency has status `blocked` and one with an owner hold keeps `awaiting-owner`; a browser assertion of the inspector label. |
| AC-14 | `tests/browser.spec.ts`, extend "work filters persist between Board, List, Canvas and Runs" to open Flow and assert the hidden item has no box; search for #319 and assert its box is marked. |
| AC-15 | `tests/browser.spec.ts`, new test "panels keep their padding": measure the distance from the text of Next steps rows, the Decisions title, its filter row and the other-workstreams rows to their panel's border, assert at least 8 pixels, and assert no link in that list has an underline. |
| AC-16, AC-17 | `tests/browser.spec.ts`, new test "additions are readable and reachable", in phone Firefox and desktop Chromium: document width equals viewport width; every added control is at least 24 by 24; computed contrast of every added text node against its nearest solid background is at least 4.5; Tab reaches each added control with an outline of at least 2 pixels; with reduced motion emulated, `document.getAnimations()` is empty. The lab's `lab/dashboard-design/shots.ts` holds the audit function to port. |
| AC-18 | `tests/browser.spec.ts`, new test "report text stays text": publish a fixture whose question title is `<img src=x onerror=alert(1)>` and whose source is `javascript:alert(1)`, and assert the title appears as text, no `img` exists inside the additions, and the source is not a link. |

## Tasks

None yet; written once the document is planned.

## Open Questions

None.

## Deferred

- D-01: Sending a reply from Overview with the existing confirmation flow. From: owner cut on 2026-12-25. Verdict: pending.
- D-02: Queue summary shows "Latest delivery: None recorded" on a report with deliveries and prints a raw blocker ID. From: author cut. Verdict: pending.

## Review Log

| Date | Review | Kind | Commit | Model | Isolation | Outcome |
| --- | --- | --- | --- | --- | --- | --- |
