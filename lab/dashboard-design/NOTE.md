# Dashboard design lab

A lab for the workstream page and its Canvas. It changes no file under `src/` and no spec. Four designs
read the `PrivateView` that Factory's own private API serves, and the shipped dashboard runs beside them,
unchanged, on the same data.

```sh
bun install --frozen-lockfile
bun lab/dashboard-design/serve.ts                                   # http://127.0.0.1:8983/, opens the combined design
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

Not covered: pan and zoom (no design needs a camera, because each bounds what it shows), search and
filters, sending a reply, and a screen reader pass.
