---
status: draft
status_description: "Drafted from the accepted design lab variant E3 and revised after its one spec review. Waiting for the owner's acceptance. Implementation is deferred by the owner."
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
  - tests/report.test.ts
  - src/ledger.ts
  - src/private-api.ts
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
- **Corrections.** Needs you and the sidebar badge count this workstream only and ignore filters. Blocked
  counts every stuck work item that passes the filters. An item with a blocking dependency is labelled Blocked, where it reads Queued today. The
  bare link lists and the content that touches panel borders are fixed.

Replies are copied, not sent. You confirmed that sending from the dashboard is the goal; it is not built,
and this feature does not build it. Decisions keeps its existing confirmation flow.

Nothing here adds an API, a stored field or a permission. Every addition reads the view the dashboard
already receives. It builds on `feature/factory-workspace`, which is not merged, so its branch starts
from that work.

If access to the workstream is withdrawn, the new parts leave the page with the rest of the view. A
passing network failure leaves them in place under the stale label.

Proof is planned, not observed. The lab's checks passed on the lab overlay in Chromium and Firefox; the
criteria below need the same behavior from the product's own code, proven by its browser tests. One spec
review ran on the first draft and returned 18 findings to fix and one nit. All 19 are applied in this
revision; it tightened the criteria and their proofs and changed no part of what you saw in the lab,
except that the document now settles cases the lab left loose: the conversation shown per reply, a hold
and a question for different revisions, and what a stale or refused read shows.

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
- `.hold-count` sets its display, gap and alignment and no padding (`src/public/dashboard.css:1002`). Rows of Next steps have no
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
| Styling | Padding, list rows, link height | `variants/e.css`, the block headed "Fixes to the shipped page" | `src/public/dashboard.css` |

The lab is an overlay: it adds a script and a style sheet to the shipped page and rewrites parts of it
after the product has drawn them. The product implements the same behavior in its own render functions.
The lab's files are the reference for behavior, layout and wording, not code to ship as they are. They
stay in the repository until this feature is complete.

Where the lab and this document differ, this document governs. The lab is known to differ in these
places, each found in review: it drops a hold whenever a question names a revision for the same item,
without comparing revisions; it does not count an item whose only blocker is a reported one as stuck; it
links a session to a ticket by reference only; it shows one reply channel per card; its Timeline and
counts ignore the shared filters; and its Flow boxes for decisions and stacks carry their own keys
instead of Canvas identities.

### Terms

| Term | Meaning in this feature |
| --- | --- |
| Open decision | A reported question the owner has not answered, or a queue hold that awaits acceptance (`ownerHolds` in `src/history.ts`), in the selected workstream. |
| Covered hold | A hold whose work item an open question also names, when the two name the same revision or the hold's revision cannot be read from its wording. A covered hold is not a decision of its own. A hold whose revision differs from the question's stays a separate decision. |
| Work item | A queue ticket, or a session with no ticket. A session belongs to a ticket when the queue entry's `sessionId` names it or the projection links the two by reference; either is enough, and the pair is one work item. References and recorded decisions are not work items. |
| Stuck work item | A work item with no open decision that has a dependency in state `blocked` or `conflict`, or a reported blocker without a verified endpoint, or a session in state `blocked`, `failed` or `unknown`. A work item is counted once, however many of those hold. |
| Flow | The Canvas view that lays dependency chains out by order. |
| Stack | One Flow box standing for four or more prerequisites of one item. |

### Overview

`renderOverview` draws the Needs you card across the full row, above In motion, and fills it with one
card per open decision in report order. A card shows, in this order:

- What it is for: the work item with its reference and, when one exact revision is named, that revision.
  A question that names no work item reads "For the whole workstream".
- The question, and the reason when it differs from the question.
- The first prior ruling from the decision evidence: its title, excerpt, time checked and source link,
  with the same state label and freshness treatment Decisions gives it (`renderDecisionEvidence` in
  `src/dashboard.ts`). A current ruling whose evidence has expired, or that is shown on a stale view,
  reads as unverified and last checked, never as current.
- The recommendation, when one is recorded.
- One row per recorded choice: its label, detail and a Recommended mark. A choice with reply text shows
  that exact text, the conversation the reply belongs in, and a **Copy reply** button. The conversation
  is the choice's own recorded channel, else the question's, else the words "No reply channel recorded".
  A choice without reply text stays readable and says "No exact reply recorded"; it has no copy button
  and no invented reply.
- A link to the source.

A queue hold that awaits acceptance of one exact revision shows the three draft choices of
`acceptanceChoices` with the wording `draftMessage` produces, and the line "These are drafts: copying one
publishes nothing." A hold whose revision cannot be read, and a question with no recorded choices, say
that no reply is recorded and link to the source. With no open decision the card reads "Nothing needs
you right now."

Each card's question links to that decision in Decisions (`#decisions/<id>`), where the existing
confirmation flow is unchanged. Copy reply writes the reply to the clipboard, changes its label to
"Copied" for two seconds and announces "Reply copied" with the text. Where the browser refuses the
clipboard, it selects the reply text instead, changes its label to "Selected" and announces that the
reply is selected and can be copied with the keyboard. Neither outcome sends a request or changes the
size or position of anything on the page.

Under the two cards sits one link to `#canvas`: "N blocked items, see what waits on what", with N the
Blocked count, or "Nothing is blocked. See what waits on what" at zero. Under Next steps a Latest card
lists the three newest history entries, each with its title, kind, state for a run, and time, and
links to Runs as "Full history".

Counts follow the rules the workspace feature set (`docs/specs/factory-workspace.md:68`):

- Needs you, the sidebar badge and the decision cards are totals for the selected workstream. The shared
  filters do not change them, and decisions in other workstreams are never added. They come from the
  view the page holds, not from the cross-workstream attention read. On a fresh view the three agree.
- On a stale view the tile and badge keep today's rule and show no open decisions, because a stale
  question cannot be answered. The cards stay, each marked "Last known".
- Blocked and the Canvas link follow the shared filters, as Sessions and In progress do: they count the
  stuck work items that pass the filters.

Decisions for other workstreams stay in their own list. The dashboard is per workstream; the owner
confirmed that rule on 25 December 2026.

### Canvas

`setupCanvas` gains a third view, drawn by a new module, `src/canvas-flow.ts`, that holds the Flow layout apart from the page so it can be tested without a browser.
The view group holds Graph, List and Flow, and exactly one is pressed. Flow replaces the map area only.
The breadcrumb, search, Filters, the inspector and, on narrow screens, the Details drawer stay as they
are. A fresh page load opens Graph. The chosen view lasts while the page stays loaded, including when
the owner leaves the Canvas for another view and returns.

Flow draws, for the selected workstream and after the shared filters:

- A box per work item that takes part in at least one dependency, per referenced item it depends on, per
  open decision that names a work item, and per reported blocker without a verified endpoint.
- An order along the reading axis: left to right from 768 CSS pixels, top to bottom below. Outside a
  cycle, a box sits one step after the furthest thing it waits on, and a box that waits on nothing sits
  one step before the nearest thing it unblocks. Items in a reported cycle share one step and are joined
  by a bracket, so a cycle stays visible and cannot loop the layout.
- An arrow from each prerequisite to its dependent, and from each decision to the item it holds. Line
  style states the relationship: blocking is solid and heavy, base available is solid and thin,
  unverified and reported blockers are dotted, satisfied is dashed, and conflicting sources use a
  dash-dot line. A legend under the map shows each style in use, drawn with the same stroke as the
  arrows it names. Colour repeats the state and is never the only signal.
- A stack where one item has four or more prerequisites in the same state that nothing else depends on
  and that wait on nothing themselves. The stack names its count and state and the first two titles.
- Each work item box shows its state as an icon and a word, its reference, its harness when a session
  tracks it, its title, and how many boxes it waits on and unblocks.

Positions are deterministic: the same report and filters give the same layout. Flow has no camera; the
map scrolls with the page, and below 768 CSS pixels no box is clipped or wider than the viewport.

Selection is shared through the mechanism the Canvas already has: the address (`#canvas/<id>`) and the
inspector.

| Flow box | Selecting it selects | Marked when the Canvas has selected |
| --- | --- | --- |
| Work item | The ticket, or the session when there is no ticket | That ticket, a session that belongs to it, or a run recorded for it |
| Referenced item | The reference | That reference |
| Decision from a question | The question | That question |
| Decision from a hold | The held ticket | Nothing; the ticket's own box is marked |
| Stack | The item whose prerequisites it folds | Any prerequisite it folds |
| Reported blocker | Nothing; it is text and not a control | Never |

When the Canvas has selected something with no box in Flow, such as the workstream, a recorded decision
or an item outside every chain, Flow marks nothing and the inspector still shows the selection. Opening
Flow never changes the selection. Graph and List return with it kept. Selecting a search result selects
it as it does today, and Flow marks its box by the table above.

The projection reports a ticket as `blocked`, in both its display status and its filter status, when it
has a dependency in state `blocked` or `conflict` and no owner hold. The inspector, List, Flow and the
shared Status filter then all call it Blocked. An owner hold keeps `awaiting-owner`, which the owner
must clear first.

Flow is drawn from `context.canvas` and the report in the view the page already holds. It adds no
request, so the authorization, staleness and membership rules of the existing projection apply
unchanged. Every report-controlled string is written as text. Only HTTPS evidence and source addresses
become links, and they open in a new tab without a referrer, as the inspector's links do.

### Runs

The Runs view gains a Timeline card above its existing list. Its heading says it covers this
workstream's current report. It shows that report's deliveries, recorded decisions and recorded runs
and nothing from other workstreams or earlier reports; the list below keeps its wider history and its
filters, which do not apply to the Timeline.

Entries are grouped by day, newest first, each with its kind (Run, Delivered, Decided), a run's state,
title, detail, time and source link. A delivery recorded to the day is placed on that calendar day and
shows no time, whatever the viewer's time zone. An entry without a time is listed last under "Undated".
Entries beyond the newest twelve are behind one disclosure. When history coverage is not complete the
card says so. Overview's Latest card uses the same entries and order.

### Styling corrections

All in `src/public/dashboard.css`:

- The list of other workstreams' decisions gets a heading "Other workstreams" with the number of
  decisions listed, inline padding that matches the panel, and each link drawn as a bordered row without
  an underline.
- Rows of Next steps get inline padding at both ends that matches the card heading.
- The Decisions title and its filter row get the panel's inline padding.
- Links in card headings get a minimum height of 24 CSS pixels.
- Controls this feature adds are at least 24 by 24 CSS pixels, and at least 44 by 44 below 768 CSS
  pixels, as the pinned frontend guide asks of phone layouts.

### Concurrency, failure and upgrade

The dashboard redraws on each read. The additions are part of the same render, so a new report replaces
them with the rest of the view. An open disclosure and keyboard focus inside a decision card or the
Timeline survive a redraw of an unchanged report, as the existing views do.

A read can fail in two ways, and the additions follow what the page already does for each
(`src/dashboard.ts:1868`):

- A transient failure, such as a timeout or a server error, leaves the last authorized view in place
  under the existing stale label. The cards, the Timeline and Flow stay readable.
- A refusal (401, 403 or 404) means access is gone. The page drops the retained view, and the decision
  cards, the Canvas link, Latest, the Timeline and Flow are removed with it, along with their copy
  buttons. Nothing they showed stays on screen or in the page.

The feature stores nothing, so there is no migration, and reverting the release restores today's
dashboard.

## Acceptance Criteria

- [ ] AC-01: On Overview, the Needs you card shows one card for every open decision of the selected
      workstream. Each card shows what it is for (a work item, or the whole workstream), the question,
      the recommendation when one is recorded, and every recorded choice with its exact reply text and
      the conversation that reply belongs in; a choice with no reply text is shown without a copy
      button.
- [ ] AC-02: A queue hold that awaits acceptance of one exact revision appears as a card with the
      accept, request changes and defer drafts for that revision and issue, and states that copying a
      draft publishes nothing. A hold that an open question covers is not shown twice, and a hold for a
      different revision than the question's is shown as its own card.
- [ ] AC-03: A decision with recorded prior evidence shows the first ruling's title, state, excerpt and
      source link on its card, and a current ruling reads as unverified once its evidence has expired or
      the view is stale.
- [ ] AC-04: Activating Copy reply puts exactly that choice's reply text on the clipboard and says so.
      Where the clipboard is refused it selects the reply text and says that instead. In both cases the
      action causes no request and nothing on the page changes size or position.
- [ ] AC-05: On a fresh view the Needs you tile, the sidebar badge and the number of decision cards are
      equal, and none of them changes when a shared filter is applied or when another workstream the
      viewer can see has open decisions.
- [ ] AC-06: The Blocked tile equals the number of stuck work items of the selected workstream that pass
      the shared filters, counting each work item once.
- [ ] AC-07: Overview shows one link that states the Blocked count, reads "Nothing is blocked" when it
      is zero, and opens the Canvas.
- [ ] AC-08: Overview shows the three newest history entries of the workstream's current report with a
      link to Runs, and Runs shows a Timeline of that report's runs, deliveries and recorded decisions
      grouped by calendar day, newest first, with undated entries last.
- [ ] AC-09: The Canvas offers Graph, List and Flow with exactly one pressed at all times, opens on
      Graph after a fresh load, keeps the chosen view when the owner leaves the Canvas and returns, and
      Graph and List behave as they did before this feature.
- [ ] AC-10: In Flow, outside a reported cycle, every prerequisite comes before each item that depends
      on it along the reading axis, every arrow points from the prerequisite to the dependent, and each
      arrow is drawn in the line style the legend gives its relationship state.
- [ ] AC-11: In Flow an item with four or more unverified prerequisites that nothing else touches shows
      them as one stack with their count, and a reported two-item cycle shows both items and an arrow
      in each direction.
- [ ] AC-12: Selecting a Flow box selects the item the selection table names, in the address and the
      inspector. Opening Flow marks the box the table names for the Canvas's current selection and
      never changes that selection. Returning to Graph keeps it.
- [ ] AC-13: An item with a blocking dependency and no owner hold is called Blocked in the inspector, in
      List, in Flow and in the shared Status filter.
- [ ] AC-14: A filter that hides an item in Graph hides its box in Flow and shows it again when cleared,
      and selecting a search result marks its box in Flow.
- [ ] AC-15: The list of other workstreams' decisions shows the heading "Other workstreams" with the
      number of decisions listed and one bordered row per decision with no underlined bare link, and no
      text in Next steps, the Decisions title or its filter row is closer than 8 CSS pixels to its
      panel's border.
- [ ] AC-16: At 390 CSS pixels wide, Overview and the Canvas in Flow do not scroll sideways, Flow reads
      top to bottom with no box clipped, and every control this feature adds is at least 44 CSS pixels
      in both dimensions. On desktop those controls are at least 24 CSS pixels in both dimensions, and
      the additions stay usable without sideways scrolling at 200 percent zoom.
- [ ] AC-17: Every text this feature adds has a contrast of at least 4.5 to 1 against the background it
      is drawn on, every control it adds shows a visible focus ring when reached or activated from the
      keyboard, and with reduced motion requested no animation runs while copying a reply, switching
      the Canvas view or selecting a box.
- [ ] AC-18: Report text that looks like markup is shown as text in the decision cards, the Timeline
      and Flow, and a source address is a link only when it is HTTPS.
- [ ] AC-19: After a read is refused with 401, 403 or 404, the decision cards, the Canvas link, Latest,
      the Timeline and Flow are gone from the page, while a transient read failure leaves them in place
      under the stale label.

## Test Plan

| Criterion | Proof |
| --- | --- |
| AC-01, AC-02, AC-03 | `tests/browser.spec.ts`, new test "Overview shows every open decision with its replies", on a new fixture workstream `overview-decisions` added to `tests/browser-server.ts`. The fixture has: a question for a work item with a recommendation, a choice sent to "Claude planner", a choice sent to "Codex worker" and a choice without reply text; a question that names no work item; the #168 hold at `89e772f6`; a #318 question at `90e3aa78` together with a #318 hold at the same revision and a #320 question at one revision with a #320 hold at another; and the prior ruling "Use direct command recovery". Assert one card per decision with the matching-revision hold absent and the different-revision hold present; "For the whole workstream" on the second; each reply text beside its own conversation; no copy button on the choice without a reply; the three drafts naming `89e772f6` and issue 168 with the draft line; and the ruling's title, excerpt, link and state label. Then expire the ruling's evidence with the fixture clock and assert the label reads unverified. Desktop Chromium and phone Firefox. |
| AC-04 | Same file, new test "Copy reply copies the exact text": in Chromium with clipboard permission, activate Copy reply, read the clipboard and compare, assert the label "Copied" and the announcement. In a context where `navigator.clipboard.writeText` is replaced by a rejecting stub, assert the reply text is the selection, the label "Selected" and its announcement. In both, record requests from the click until the label resets and assert none except reads of the view the page already polls, and assert the bounding boxes of the card, its rows and the next card are unchanged. |
| AC-05 | Same file, new test "Needs you counts this workstream": on `overview-decisions`, assert tile, badge and card count are equal; apply a Status filter that hides the decisions' work items and assert all three are unchanged; publish one more question to a sibling workstream only and assert all three are unchanged. |
| AC-06 | `tests/overview-counts.test.ts`, new unit tests of the count function. Each returns the stated number: a ticket blocked by a dependency (1); a ticket whose only blocker is a report without a verified endpoint (1); a failed session with no ticket (1); an unknown session with no ticket (1); a dependency-blocked ticket whose own session, linked by `sessionId` and not by reference, is failed (1, not 2); a blocked ticket that also has an open decision (0); two stuck tickets with a filter that hides one (1); an empty report (0). |
| AC-07 | `tests/browser.spec.ts`, new test "the blocked line leads to the Canvas": assert the line shows the Blocked tile's number, activate it and assert the Canvas view is shown; on the fixture with nothing stuck assert it reads "Nothing is blocked". |
| AC-08 | Same file, new test "history on Overview and Runs", on a fixture with fourteen entries of the three kinds across two days, one delivery recorded to the day, one run without a time, and coverage `partial`. With the browser time zone set to `Pacific/Kiritimati` and again to `Pacific/Pago_Pago`, assert Overview lists the newest three in order with a link that opens Runs; the Timeline shows day headings newest first; the day-precision delivery is under its recorded day in both zones and shows no time; the undated run is last under "Undated"; two entries are behind the disclosure; the coverage note is shown; and an entry that exists only in a sibling workstream's report is absent. |
| AC-09 | The existing Canvas tests in `tests/browser.spec.ts` pass unchanged. A new test asserts, after a fresh load, after each of Graph to Flow, Flow to List and List to Graph, and after leaving Flow for Board and returning, that exactly one view button is pressed and only that view's surface is visible; and that a reload after choosing Flow shows Graph. |
| AC-10 | `tests/canvas-flow.test.ts`, new unit tests of the Flow layout on a four-step chain and on the #318 fixture without its cycle partner: every prerequisite's step index is lower than its dependent's. A browser test on the same data asserts each arrow's start box lies before its end box on the horizontal axis at 1280 pixels and on the vertical axis at 390, and that each drawn arrow's computed stroke width and dash pattern equal those of the legend sample named for its state. |
| AC-11 | `tests/canvas-flow.test.ts`: 92 unverified leaves give one stack of 92, and three give three boxes; the #318 and #319 cycle gives two boxes in one step and two arrows, one in each direction. |
| AC-12 | `tests/browser.spec.ts`, new test "Flow shares the Canvas selection", both projects: select a work item box and assert the address and inspector title; select a stack and assert the owning item is selected; select a hold's decision box and assert the held ticket is selected; from Graph select a session that belongs to a ticket, open Flow and assert the ticket's box is marked and the address unchanged; select one of a stack's folded prerequisites through search and assert the stack is marked; select the workstream root, open Flow and assert no box is marked and the inspector still shows the workstream; return to Graph and assert the selection. Assert the reported blocker box is not focusable. |
| AC-13 | `tests/canvas-flow.test.ts`, a projection test that a ticket with a blocking dependency has `blocked` as both display and filter status and that one with an owner hold keeps `awaiting-owner`; a browser test that asserts the word Blocked for that item in the inspector, in List and in Flow, and that the Status filter offers Blocked and, when it is the only status selected, keeps that item. |
| AC-14 | `tests/browser.spec.ts`, new test "Flow follows the shared filters", on a triage fixture where #318 and #319 both have boxes: assert both boxes; filter by a status only #318 has and assert #319's box is gone and #318's remains; clear the filter and assert it returns; search for #319, select the result and assert its box is marked. |
| AC-15 | `tests/browser.spec.ts`, new test "panels keep their padding", on a fixture with two sibling workstreams holding three decisions between them: assert the heading text "Other workstreams" with the count 3, three rows each with a computed border on all sides and no underline, and at least 8 pixels between the text of each of those rows, of the Next steps rows, of the Decisions title and of its filter row and their panel's border. |
| AC-16 | `tests/browser.spec.ts`, new test "additions fit a phone", phone Firefox and a 390 pixel Chromium context: document width equals viewport width on Overview and in Flow; every Flow box's right edge is inside the viewport and each later step starts below the one before; every added control is at least 44 by 44. In desktop Chromium: every added control is at least 24 by 24, and with the viewport at 640 pixels, standing for 200 percent zoom of 1280, document width equals viewport width. |
| AC-17 | Same file, new test "additions are readable and reachable", both projects. Contrast: for every added text node, take the element's screenshot, sample the background beside the glyphs and the text colour, and assert a ratio of at least 4.5; the test first proves the sampler by failing on a deliberately grey-on-grey node injected into the page. Focus: Tab to each added control and assert an outline of at least 2 pixels, and assert the same on the control that holds focus after copying a reply, switching the view and selecting a box from the keyboard. Motion: with reduced motion emulated, assert `document.getAnimations()` is empty immediately after each of those three actions. The lab's `lab/dashboard-design/shots.ts` holds an audit to start from. |
| AC-18 | `tests/browser.spec.ts`, new test "report text stays text": publish a valid report whose question title, a choice's reply text, a delivery title and a ticket title each contain `<img src=x onerror=alert(1)>`, and assert each appears as that literal text in its decision card, Timeline entry and Flow box, that no `img` element exists inside the additions and no dialog opened. Assert an HTTPS question source renders as a link with `rel` containing `noreferrer`. In `tests/report.test.ts`, assert a report whose question source is `javascript:alert(1)` is refused at the report boundary, which is where that scheme stops. |
| AC-19 | `tests/browser.spec.ts`, new test "additions leave with access": with Overview, Runs and Flow drawn, make the view route answer 503 and assert the cards, the Canvas link, Latest, the Timeline and Flow remain under the stale label; then make it answer 403 and assert each of them is absent from the document and that no reply text remains anywhere in the page's text. |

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
| 2026-12-25 | R-1 | spec | `c8be2ed7` | gpt-6.2-sol | procedural | 18 should-fix and 1 nit. GitHub Copilot CLI route while Codex is out of quota |
| 2026-12-25 | R-1 | spec | `ae99eefc` | n/a | n/a | accepted by owner |

### R-1

FINDING: F-01
KIND: factual
SEVERITY: should-fix
WHERE: Design > Canvas; Design > Concurrency, failure and upgrade; Test Plan
EVIDENCE: The spec says a failed read leaves the last view in place and stale cards remain copyable. `src/dashboard.ts:1868-1885` instead discards the retained view on 401, 403 or 404. Following the stated failure rule literally could leave private decision text, history and Flow data visible after access is revoked.
PROPOSAL: Retain the last authorized view only on transient failures. Require the new surfaces and copy controls to clear on authorization loss, and prove both paths in the browser.

FINDING: F-02
KIND: factual
SEVERITY: should-fix
WHERE: Design > Canvas; Acceptance Criteria AC-18; Test Plan AC-18
EVIDENCE: The proposed fixture cannot be published through the private report API. `src/ledger.ts:91-97,148` rejects a non-HTTPS question source, and `src/private-api.ts:319-333` returns 422. A correct renderer never sees that report. Conversely, a renderer that escapes only Overview question titles but mishandles reply text, Timeline titles or Flow titles could pass the stated DOM assertions.
PROPOSAL: Publish valid reports with inert markup-like text in fields rendered by all three surfaces and assert literal text in each. Verify allowed HTTPS links and rejected source schemes at their respective boundaries.

FINDING: F-03
KIND: factual
SEVERITY: should-fix
WHERE: Design > Canvas; Acceptance Criteria AC-10, AC-11; Test Plan AC-10, AC-11
EVIDENCE: `tests/browser-server.ts:44-48` supplies reciprocal dependencies between #318 and #319. No correct layout can put both prerequisites strictly left of their respective dependents while showing both arrows, as the combined proof requires. The unconditional left-of rule also rejects the specified top-to-bottom phone layout.
PROPOSAL: Apply the ordering rule between acyclic groups on the appropriate viewport axis. Test the cycle separately for both directed arrows, and verify that the rendered strokes match the legend rather than merely checking its labels.

FINDING: F-04
KIND: factual
SEVERITY: should-fix
WHERE: Design > Overview; Acceptance Criteria AC-04; Test Plan AC-04
EVIDENCE: A correct clipboard-denial fallback selects the reply without writing to the clipboard, so it fails the literal criterion; calling it “Copied” would also misstate the result. On success, a silent copy that shifts content elsewhere passes the planned clipboard and next-card assertions. A correct implementation could also fail a blanket no-request assertion when the existing `/view` poll fires (`src/dashboard.ts:1913-1916`).
PROPOSAL: Specify and assert distinct success and denial feedback, compare layout around the changed control, and distinguish requests caused by copying from independent dashboard reads.

FINDING: F-05
KIND: factual
SEVERITY: should-fix
WHERE: Design > Overview; Acceptance Criteria AC-01, AC-02, AC-03; Test Plan AC-01, AC-02, AC-03
EVIDENCE: The triage fixture's sole reported question has `options: []`; #168 appears only on assigned triage streams (`tests/browser-server.ts:75-85`). The lab fixture also has no optioned question (`lab/dashboard-design/scenarios.ts:142-147`). As written, the row can miss a renderer that drops recorded recommendations, omits the draft disclaimer or displays the wrong prior-ruling state.
PROPOSAL: Name a dedicated fixture that combines a genuinely optioned question, the #168 hold and the prior ruling. Assert the card's target, question, recommendation and choices, the three exact drafts and disclaimer, and the ruling's state as well as its text and link.

FINDING: F-06
KIND: factual
SEVERITY: should-fix
WHERE: Design > Overview; Acceptance Criteria AC-01; Test Plan AC-01
EVIDENCE: The report permits a question with no session, target or source, and a recorded choice without reply text (`src/ledger.ts:110-149`). The lab shows “For the whole workstream” and only offers Copy reply when a reply exists (`lab/dashboard-design/shared.ts:221-239`). The spec instead requires a work item on every card and exact reply text for every choice, which a correct renderer cannot supply for those records.
PROPOSAL: Define the whole-workstream and missing-reply states explicitly. Keep a choice readable without inventing a reply or showing a copy control, and cover both cases in the fixture.

FINDING: F-07
KIND: factual
SEVERITY: should-fix
WHERE: Design > Canvas; Acceptance Criteria AC-14; Test Plan AC-14
EVIDENCE: The named browser test starts on `test/mac`, whose fixture contains no #319 (`tests/browser.spec.ts:36-76`, `tests/browser-server.ts:19-47,75-85`). Its hidden finished session has no dependency to put it in Flow, so a Flow implementation that ignores filters could pass the absence check, while a correct implementation could not find #319 there.
PROPOSAL: Use a triage fixture where both nodes are eligible for Flow before filtering. Assert one disappears and returns as the filter changes, then select #319 from search and assert its mark.

FINDING: F-08
KIND: judgement
SEVERITY: should-fix
WHERE: Scope; Design > Canvas; Acceptance Criteria AC-12, AC-14; Test Plan AC-12, AC-14
EVIDENCE: Canvas search includes sessions, runs and references across the authorized graph (`src/canvas.ts:438-450`). Flow can omit those nodes or fold them into a ticket or stack, so some valid search results and prior Graph selections have no box to mark. Reported blockers also have no selectable Canvas ID. The lab handles these differently: blocker boxes are not buttons, and hold and stack selections resolve to a work item (`lab/dashboard-design/graph.ts:69-89`, `lab/dashboard-design/variants/e3.ts:72-79`). A test using only an ordinary ticket passes without resolving any of these cases.
PROPOSAL: Define which Flow boxes are selectable and how each maps to the existing address, inspector and selection mark. Include a folded result and a result with no Flow representation in the selection proof.

FINDING: F-09
KIND: factual
SEVERITY: should-fix
WHERE: Design > Overview; Acceptance Criteria AC-01; Test Plan AC-01
EVIDENCE: The spec names a single reply channel below each card. The existing fixture sends “Wait” to Claude planner and “Go ahead” to Codex worker, with “Orchestrator” as the question-level channel (`tests/browser-server.ts:27-30`). Decisions displays the effective channel per choice (`src/dashboard.ts:941,972-974`). Overview could tell the owner to paste both replies into the wrong conversation and still pass the proposed text-only check.
PROPOSAL: Show each choice's own recorded channel when it differs, use the question channel as a fallback, and say when no channel is recorded. Assert the destinations alongside the exact reply text.

FINDING: F-10
KIND: factual
SEVERITY: should-fix
WHERE: Design reference; Design > Terms and Overview; Acceptance Criteria AC-01, AC-02, AC-05; Test Plan AC-01, AC-02, AC-05
EVIDENCE: The spec deduplicates a hold only when a question covers the same item and revision. The lab drops any hold for an item that has a question naming a revision, without comparing the hold's revision (`lab/dashboard-design/shared.ts:150-162`). Also, `holdAcceptanceDraft` does not recognize the revision in #318's reported hold wording (`src/decision-draft.ts:39-44`, `tests/browser-server.ts:77-85`). Porting the lab would hide a different-revision hold while tile, badge and card count still agree.
PROPOSAL: Define how to compare item and revision identities, and what happens when the hold revision cannot be established. Prove that matching revisions count once and different revisions remain separately visible.

FINDING: F-11
KIND: judgement
SEVERITY: should-fix
WHERE: Scope; Design > Terms and Overview; Acceptance Criteria AC-05, AC-06, AC-07; Test Plan AC-05, AC-06, AC-07
EVIDENCE: `docs/specs/factory-workspace.md:68-70` makes Overview summaries follow shared filters, with a separately defined always-available decision count. The new spec requires the card count and badge to agree but does not say which rule the replacement follows. It also does not say whether that total is derived from the retained report or from `/attention`, which excludes stale questions (`src/private-api.ts:220-230`). The planned checks can pass with the wrong filter or stale behavior, and the blocker link check can pass on text that does not navigate to Canvas.
PROPOSAL: State which new counts and cards follow filters, which are workstream totals, and how retained and stale reports affect them. Check exact totals with a filter active and after changing only a sibling workstream's decisions; follow the blocked-count link to Canvas.

FINDING: F-12
KIND: factual
SEVERITY: should-fix
WHERE: Design reference > Counts; Design > Terms and Canvas; Acceptance Criteria AC-06; Test Plan AC-06
EVIDENCE: The lab's count is not the stated count for every valid report. Its classifier records a textual blocker as `text` but does not use that state to classify an item as stuck; it also folds sessions by projected `session-for` edges (`lab/dashboard-design/shared.ts:108-133,165-180`). Those edges are built from matching references, while queue records also have `sessionId` (`src/canvas-projection.ts:39-55`). A failed session and its blocked ticket can be counted twice if the unit cases exercise each cause only in isolation.
PROPOSAL: Define the folding rule when the ticket assignment and projected reference association differ. Assert exact totals for a stuck ticket and its stuck session together, and for an otherwise queued or active item whose only blocker is a report without a verified endpoint.

FINDING: F-13
KIND: factual
SEVERITY: should-fix
WHERE: Design > Canvas; Acceptance Criteria AC-13, AC-14; Test Plan AC-13, AC-14
EVIDENCE: Tickets have separate display `status` and filter `row.status` fields (`src/canvas-projection.ts:39-43`). Canvas filters use the latter, and the dashboard builds status choices from its own ticket rows (`src/canvas.ts:114-125`, `src/dashboard.ts:1698-1712`). A patch can make the projection and inspector say Blocked while List or Flow still says Queued, or while the shared status filter still treats the ticket as Queued, and pass the proposed proof.
PROPOSAL: State whether Blocked changes filter membership as well as the label, and keep the relevant status fields consistent with that choice. Assert the visible label in all three Canvas surfaces and check the chosen filter behavior.

FINDING: F-14
KIND: factual
SEVERITY: should-fix
WHERE: Design > Overview, Runs and Concurrency, failure and upgrade; Acceptance Criteria AC-08; Test Plan AC-08
EVIDENCE: Existing Runs can combine authorized workstreams and retained reports, but `HistoryReport` and `/history` omit recorded decisions (`src/view.ts:50-51`, `src/private-api.ts:237-258`). The lab Timeline instead uses the selected report only. A five-entry fixture cannot distinguish those scopes or catch missing disclosure, coverage and undated handling. It also misses day-precision deliveries being moved to the previous local day, which existing history avoids (`src/dashboard.ts:768-771,1562-1563`).
PROPOSAL: Name the Timeline's source and scope explicitly, including how it relates to the existing Runs filters. Prove the day grouping across a date boundary, and include an undated run, a day-precision delivery, incomplete coverage and enough entries to exercise the disclosure.

FINDING: F-15
KIND: factual
SEVERITY: should-fix
WHERE: Design > Canvas; Acceptance Criteria AC-09; Test Plan AC-09
EVIDENCE: The proposed new assertion checks the pressed state only on arrival. An implementation that leaves Graph and Flow pressed together after switching, or forgets Flow when the owner leaves and returns during the same visit, can still pass. The lab has a separate assertion while Flow is active (`lab/dashboard-design/shots.ts:146-153`).
PROPOSAL: Check the sole pressed button and visible surface after each switch, after navigating away and back during the same visit, and after a fresh load.

FINDING: F-16
KIND: factual
SEVERITY: should-fix
WHERE: Design > Styling corrections; Acceptance Criteria AC-15; Test Plan AC-15
EVIDENCE: A padded, un-underlined list with no heading, the wrong count, or no bordered rows passes the proposed assertions. The lab constructs the count separately from the links (`lab/dashboard-design/overlay.ts:19-24`).
PROPOSAL: Assert the heading and its exact count, one visibly bordered row per sibling decision, and the stated spacing and underline behavior.

FINDING: F-17
KIND: factual
SEVERITY: should-fix
WHERE: Design > Canvas and Styling corrections; Acceptance Criteria AC-16, AC-17; Test Plan AC-16, AC-17
EVIDENCE: A Flow map that clips desktop columns at phone width can keep document width equal to viewport width. The nearest-solid-background calculation can miss low contrast on the translucent surfaces it skips, and an idle animation snapshot misses motion triggered by interaction (`lab/dashboard-design/shots.ts:27-56,199-209`). The pinned frontend guide also calls for 44-by-44 targets on phone layouts, while the criterion accepts 24-by-24.
PROPOSAL: Assert that the phone layout actually reorders without clipping and uses the pinned touch target sizes. Measure contrast against the rendered background and exercise keyboard focus and reduced motion during the affected interactions, including the pinned standard's zoom and visual checks.

FINDING: F-18
KIND: factual
SEVERITY: should-fix
WHERE: Design > Overview and Concurrency, failure and upgrade; Acceptance Criteria AC-03; Test Plan AC-03
EVIDENCE: Existing Decisions downgrades a “Current” ruling when its own evidence expires or the view becomes stale (`src/dashboard.ts:861-873,1839-1843`). Overview is told to show the ruling state and keep the card readable on stale views, but has no equivalent rule. Copying the last rendered state can present expired guidance as current, and the proposed fixture tests only the title, excerpt and link.
PROPOSAL: Reuse the existing freshness treatment for prior rulings on Overview. Check that a current ruling becomes last-checked evidence when its source expires or the retained view goes stale.

FINDING: F-19
KIND: factual
SEVERITY: nit
WHERE: Context > Background; Design reference > Styling
EVIDENCE: `src/public/dashboard.css:1002` sets `gap` and `align-items` as well as `display` on `.hold-count`. In `lab/dashboard-design/variants/e.css:1-29`, the first block sets palette variables; the second contains the spacing and link fixes.
PROPOSAL: Say that `.hold-count` lacks padding, and point to the lab stylesheet's “Fixes to the shipped page” block.
