# Canvas interface

The Canvas helps an operator answer three questions about an authorized workstream. Where should I look? What depends on this item? What evidence supports that relationship?

| Area | Workstream view | Selected item |
| --- | --- | --- |
| Header | Workstream breadcrumb, search, Filters, and Graph/List | Same controls, with a shortcut back to the workstream |
| Map | Quiet membership connections and a bounded first neighborhood | Clear focus, directional dependencies, and quieter surrounding context |
| Inspector | Decisions and blocked items first, then compact rows for the rest | Status and source next to the title. Blockers, dependencies, decisions, and runs grouped by meaning |
| Evidence | Open a relationship row or its line on the graph | Show the recorded state, exact excerpt, date checked, and source. Open the related item with one action |

Use compact icon controls for camera and view changes. Label Search, Filters and the narrow Details entry. Name icon controls for keyboard and assistive technology. Keep the camera controls at the lower left and the overview map at the lower right. Search results and shared filters open above the map without moving it. Close search results when a match is selected. A collapsed filter panel shows the count of changed settings.

The inspector uses a compact identity line, a short status, and a source link. Put a pending decision, recorded next step and owner request ahead of general context when each is available. Use a distinct icon for a session, issue, pull request, run or decision. Relationship rows show up to two lines of the title. The full title remains available to assistive technology and in the selected item. Keep source prose under a disclosure. Separate proven blocking edges from available or unresolved prerequisites. Display recorded blockers without a verified endpoint as text. Use counts for visible relationships and group filtered destinations separately.

## Review a decision in place

The Decisions inbox lists questions and queue holds with one selected item. Keep the current question and target together, show applicable evidence before the choices, and put the destination beside each reply. A decision opened from Canvas replaces the inspector content while keeping the map and its selection. Back to item restores the previous inspector and focus. Desktop and mobile use the same decision content and confirmation.

When an enrolled destination is available, clicking a reply opens confirmation with the exact reply and destination. The existing grant checks and receipts still govern delivery. When the source explicitly asks for acceptance of one exact revision but gives no native offer, show revision-bound local draft choices, a copyable result and the source issue. An ambiguous hold opens its source and context. Saving or copying a draft does not publish an approval.

The compact selection list borrows Uzi’s separation of a decision from its surrounding run activity. GitHub’s review flow also keeps exact evidence and the eventual submission distinct. Factory uses VH Midnight and uses Impeccable’s Operate guidance for short control labels, a quiet index and progressive context. [Uzi review gates](https://github.com/vtmocanu/uzi/blob/main/docs/run-activity.md) · [GitHub review flow](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/reviewing-proposed-changes-in-a-pull-request)

The configured preview has a **Test a reply** icon in the Canvas toolbar. It opens the test receiver in the same inspector and uses the existing confirmation dialog. Its sample receipt belongs to the disposable test receiver, separate from the workstream ledger and enrolled conversations.

On a session, offer **View work item** when its structured GitHub reference exactly matches a queue item in the same report. The graph shows the association as **Tracks**, with **Sessions** on the issue’s inspector. The issue keeps its own dependencies and decisions. A shared title or number in prose cannot create the association.

Above overview zoom in small neighborhoods, label individual arrows. On dense graphs and at Fit, show one readable relationship above the map and emphasize its arrow. Select that label to open its evidence, or choose another relationship in the inspector. **Isolate path** dims unrelated nodes and fits the camera to the two endpoints. **Show all paths** restores the previous camera. Direct relationships get space before the surrounding links. A selected path gets a slot when both endpoints are visible.

On narrow screens the map and list share the same selection and open the same bottom inspector. Closing it returns focus to the control that opened it. Controls remain reachable at 390 CSS pixels. An unavailable relationship source is stated only when inspecting that relationship.

Keep Factory’s deterministic SVG positions and camera. Unity Catalog's public implementation runs a seeded, bounded force simulation over a radial seed layout, with collision recovery and a fallback. That is a layout technique. The current refinement is about information order, scan time and navigating evidence. Benchmark a force layout only if denser real neighborhoods make the deterministic layout the bottleneck. [Unity Catalog layout](https://github.com/unitycatalog/unitycatalog/blob/b71d00c6a4ce56a24d05c8c3d056de25d1f749cf/ui-new/web/src/lib/domainGraph.ts) · [Ontology Manager walkthrough](https://www.databricks.com/blog/introducing-unity-ontology-open-governed-context-layer-enterprise-ai#ontology-manager-the-control-plane-for-your-enterprise-ontology)

Verify the existing [Factory workspace criteria](specs/factory-workspace.md#acceptance-criteria) with the #318 dependency and a long session update. Confirm the inspector puts the relationship and source ahead of ledger prose. Repeat with the narrow drawer and keyboard, switch Graph/List on the same item, and open and dismiss Filters without losing selection.
