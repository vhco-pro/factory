# Canvas interface

The Canvas helps an operator answer three questions about an authorized workstream. Where should I look? What depends on this item? What evidence supports that relationship?

| Area | Workstream view | Selected item |
| --- | --- | --- |
| Header | Workstream breadcrumb, search, Filters, and Graph/List | Same controls, with a shortcut back to the workstream |
| Map | Quiet membership connections and a bounded first neighborhood | Clear focus, directional dependencies, and quieter surrounding context |
| Inspector | Decisions and blocked items first, then compact rows for the rest | Status and source next to the title. Blockers, dependencies, decisions, and runs grouped by meaning |
| Evidence | Open a relationship row or its line on the graph | Show the recorded state, exact excerpt, date checked, and source. Open the related item with one action |

Use compact icon controls for camera and view changes. Label Search, Filters and the narrow Details entry. Name icon controls for keyboard and assistive technology. Keep the camera controls at the lower left and the overview map at the lower right. Search results and shared filters open above the map without moving it. Close search results when a match is selected. A collapsed filter panel shows the count of changed settings.

The inspector uses a compact identity line, a short status, and a source link. Use a distinct icon for a session, issue, pull request, run or decision. Relationship rows show up to two lines of the title. The full title remains available to assistive technology and in the selected item. Keep source prose under a disclosure so a long ledger note cannot push the controls and dependencies off screen. Preserve the authorized note on expansion and use the exact source for more context. Separate proven blocking edges from available or unresolved prerequisites. Display recorded blockers without a verified endpoint as text. Use counts for visible relationships and group filtered destinations separately. Native replies still require opening the Decisions inbox and its existing confirmation.

On a session, offer **View work item** when its structured GitHub reference exactly matches a queue item in the same report. The graph shows the association as **Tracks**, with **Sessions** on the issue’s inspector. The issue keeps its own dependencies and decisions. A shared title or number in prose cannot create the association.

On narrow screens the map and list share the same selection and open the same bottom inspector. Closing it returns focus to the control that opened it. Controls remain reachable at 390 CSS pixels. An unavailable relationship source is stated only when inspecting that relationship.

Keep Factory’s deterministic SVG positions and camera. Unity Catalog's public implementation runs a seeded, bounded force simulation over a radial seed layout, with collision recovery and a fallback. That is a layout technique. The current refinement is about information order, scan time and navigating evidence. Benchmark a force layout only if denser real neighborhoods make the deterministic layout the bottleneck. [Unity Catalog layout](https://github.com/unitycatalog/unitycatalog/blob/b71d00c6a4ce56a24d05c8c3d056de25d1f749cf/ui-new/web/src/lib/domainGraph.ts) · [Ontology Manager walkthrough](https://www.databricks.com/blog/introducing-unity-ontology-open-governed-context-layer-enterprise-ai#ontology-manager-the-control-plane-for-your-enterprise-ontology)

Verify the existing [Factory workspace criteria](specs/factory-workspace.md#acceptance-criteria) with the #318 dependency and a long session update. Confirm the inspector puts the relationship and source ahead of ledger prose. Repeat with the narrow drawer and keyboard, switch Graph/List on the same item, and open and dismiss Filters without losing selection.
