---
status: in-progress
status_description: "Building and verifying the Decisions evidence and Canvas amendments."
issue: null
branch: feature/factory-workspace
goal: "An owner follows a live workstream and answers its open decisions through a private, independently hosted dashboard."
covers:
  - AGENTS.md
  - README.md
  - package.json
  - bun.lock
  - Containerfile
  - .containerignore
  - docs/decision-adapter.md
  - playwright.config.ts
  - tsconfig.json
  - .github/workflows/
  - scripts/
  - src/
  - tests/
  - deploy/
---

# Plan: Factory workspace

Factory brings the active queue, open decisions and delivery history together. Owners can send an explicitly confirmed decision to an existing, verified conversation from the same screen.

## Context

### Owner summary

Use the same status, kind, workstream and device filters wherever Factory shows work. Keep finished items out of the active views by default and bring them back with one control. Runs opens on compact rows showing what happened, when and where to verify it. Expand an observation's shared note when all of its workstreams are visible.

Open decisions appear on Overview, on the relevant item on Board, List or Canvas, and in a Decisions inbox. Read all choices, see the recorded recommendation and choose any valid answer. Before sending, see the exact reply and destination. Factory sends only when it can verify the exact native question is still open. If a provider only has a verified handoff, Factory offers navigation and tells you to check the active conversation when opening a Claude Remote Control connection. Queue holds also appear under Needs you, including when the producer has supplied no structured question. An acknowledgement confirms that the harness accepted the reply. The harness controls execution and its own approvals.

Open a question or hold to see the earlier decision that applies, the reason it applies, and the evidence behind it before choosing a reply. Factory marks superseded rulings and identifies gaps or disagreements among the available records. In Canvas, start from an item and follow a labelled dependency to its evidence. The graph, inspector and keyboard-accessible list follow the same selection.

Factory has its own public Apache-2.0 repository and release lifecycle. The first deployment moves the dashboard service from the Mac preview to an always-on Fedora host, behind the existing tailnet-only HTTPS ingress. Sign-in, retained work and workstream-scoped access stay available when the Mac is off. Stale reports remain readable and stop offering Send. Existing workstream tools keep running independently of Factory and can opt into a versioned report and decision interface.

The public-ledger preview is running. The tests below cover the standalone implementation, move and proposed additions. Acceptance authorizes implementation and disposable rehearsals. The production cutover and first code release use their own verified candidates and delivery gates.

### Background

The current History panel repeats the same source paragraph for several delivered PRs. The screenshot in the owner feedback shows three deliveries repeating one batch note. The prototype's `dashboard.ts:1006–1012` renders the whole delivery collection through a history helper. Its buttons at `dashboard.ts:55` select one filter token. The live preview's `tools/workstream-preview.ts:142–167` allows reads and returns an empty pairing list. On 16 December, the report returned zero questions. The source issue's Open decisions section directed readers to its Queue for publication and acceptance holds. An owner who needs to decide still has to locate the source or native chat, and the preview depends on the Mac. The shared filter, attention list and revision-bound reply address those extra steps.

The dashboard repository was created as `vhco-pro/factory`. The Fedora target has Podman and lingering user services (`command -v podman`, `loginctl show-user "$USER" -p Linger` on 16 December 2026). Its user service manager reported `degraded`. The deployment rehearsal must verify the Factory unit itself before switching the route. `workstream-gui.md` in the incumbent source defines credential-free opt-in preparation, owner-controlled publication and exact native navigation. Those contracts inform the extraction.

At `1daf1f32`, `src/ledger.ts` keeps decision outcomes and open questions as separate records. Their source links and session references can point to relevant material, but the schema carries no applicability or supersession relation between the two. The #179 ledger reports direct command recovery as approved and separately holds acceptance of the revised #318 scope. Reading only the issue or treating the earlier approval as acceptance of the new revision would miss that distinction. For Canvas, `src/dashboard.ts` lays out the filtered items in status columns and draws arrows from session blockers and attached questions. Following the source links from Board or Decisions is the simplest alternative. Inline evidence and a focused map save those trips when a single item has several linked decisions, runs or dependencies. [Workstream ledger](https://github.com/michielvha/vh-adlc/issues/179#open-decisions) · [Scratch directory issue](https://github.com/michielvha/vh-adlc/issues/318)

Factory verified the archive linked from #179 against its recorded SHA-256 and rebuilt 29 decisions, nine deliveries and one #318 question with zero explicit choices. The report contained no typed run records and reported unknown history coverage. [Workstream ledger](https://github.com/michielvha/vh-adlc/issues/179#history) · [Ledger archive](https://github.com/michielvha/vh-adlc/issues/179#issuecomment-7757062760)

R-8 led to four changes in this draft (F-01 and F-09 through F-11). Its other findings remain open against the existing release work. They cover reply release after revocation (F-02), journal recovery from matching old backups (F-03), native delivery proof (F-04), grant enrollment tests (F-05), upstream access (F-06), partial report history (F-07), artifact promotion evidence (F-08) and expired exact replay receipts (F-12). The owner review of these additions leaves those release gates open.

## Scope

The first Factory release includes Overview, Board, List, Canvas, Decisions, Runs and Devices, along with a settings page for source and access details. It includes a versioned integration boundary for vh-adlc and other report producers, and a narrow reply capability on owner-enrolled Claude and Codex hosts. Preserve the existing workstream history and theme through the extraction. The existing Mac installation and its stores keep their original deployment and version selection.

The product delegates planning, agent execution, permissions, session ownership and tool approval to native clients. Transcript hosting, remote shells, arbitrary prompts, GitHub mutations, worker provisioning, automated work admission, general task dispatch and paid features are outside this release.

Decisions evidence uses already-authorized specs, issue records and ledgers. Canvas explores the real workstream and the relationships those sources establish. Cross-repository decision discovery, terminology research, semantic matching, graph authoring and inferred dependency edges are outside these additions. [Deferred vh-adlc research](https://github.com/michielvha/vh-adlc/issues/351)

## Design

### Filters across views

Put a common filter bar on every view with a work collection. Offer a **Hide finished** toggle, Archived scope, and multi-select for status, work kind, workstream and device. Work kinds include queued issues, sessions, decisions and deliveries where the view displays them. Offer **All** and **Clear** within each facet, show active filters as removable chips and show **Reset filters** on an empty result. An untouched facet includes every value. An explicit zero selection produces an empty result until changed. Match any selection within a facet and all active facets across facets. A **No device** value keeps unassigned work findable. Search matches at least an authorized item title or its exact linked issue or PR key.

The shared query controls rows, cards, Canvas items and corresponding aggregate counts. Overview summaries and Devices counts derive from the same filtered set. Devices keeps its enrollment and connection state independently of work filters. Settings has no work collection. Filters persist between views and reloads in the same browser, scoped to the signed-in identity and selected workspace. Signing out clears that session's preference access. Live refresh reapplies filters and preserves the current focus when its row remains. If the row falls out, focus returns to the view heading or list heading and the item no longer appears selected. The server applies workstream membership before supplying filter values, rows or counts.

**Finished** includes completed, delivered and cancelled work from its source lifecycle. A closed or merged forge reference alone does not finish a session or decision. Archived is its own scope, hidden in routine collections. Overview, Board, List and Canvas initially hide finished items. Runs initially includes finished items so history is immediately useful, and its filter bar reports the current state. An explicitly chosen Hide finished setting applies across all work views, including Runs, until reset. The Decisions inbox opens on outstanding questions. An unresolved decision remains independently visible and contributes to an always-available count over authorized workstreams, even if its parent is finished, archived or filtered out. Filters can still hide decision rows. A count click opens the inbox with restrictive view filters cleared. A separately labeled count identifies source-recorded holds without decision details. A hold with no structured question links to the recorded evidence and stays out of the send flow.

### Open decisions and exact replies

Show each open decision with its prompt, scope, source, age, status and any reported recommendation. Place compact choice rows and exact reply previews in the decision detail. A recorded recommendation is a label, with no preselected Send action. The owner selects a choice, then confirms exact text and its verified provider, device and chat label. Each choice uses its own binding when the recorded destinations differ. Free text is available only if a typed question declares it as an allowed answer. Legacy decisions with any malformed reply declaration remain navigation only. An unverified or offline destination also exposes the reason and the safe native way to continue when available. A locally scoped app link on another device shows which device it belongs to. A chat label or an issue link alone supplies no send authority.

An optionless acceptance hold may name an exact revision and an issue in its own repository. In that case the Decisions view offers three local drafting choices for the recorded issue and revision. The selected draft persists in the browser and resets for a changed proposal. It confers no delivery authority. The linked issue remains available beside the choices.

Use a workspace-scoped browser session with server-side membership for each workstream and viewer or owner roles within that membership. Evaluate membership before serving any record, facet value, count, device metadata, note, link or write. Check the browser origin and CSRF token for writes. A trusted local operator bootstraps the first owner. Only an authenticated owner of that workstream can issue, replace or revoke publication grants, enroll or revoke devices, and approve a provider-account-conversation binding after verifying a challenge from that device. A producer may publish facts under its grant and suggest a destination. Owner approval is a separate grant. The publisher's credential can never create a delivery binding or approve a reply. Device credentials can claim and acknowledge eligible attempts for their approved binding and offer no browser or publication authority. Replacing or revoking a grant invalidates associated unclaimed work. An already claimed attempt remains in the journal and enters reconciliation if its result cannot be established.

Expose report, enrollment, decision and receipt capabilities through the versioned API so the browser and adapters use the same authority checks. Use 409 for conflicting current state and 422 for well-formed invalid fields, naming the field. An identical idempotent retry returns the prior receipt. Return instants as UTC RFC 3339 and keep reported day precision as a separate date. Before reservation and again at claim, verify the current open decision, action schema, expected revision, exact answer, owner binding and adapter freshness. Each binding identifies the authorized workstream, provider, approved workstation and provider account, opaque native session and exact question. Factory keeps a question identity stable across routine report refresh. A material change to options, destination or permissions invalidates an old confirmation, and a new native question gets its own identity.

Allow one authorized publication epoch per workstream. Accept an increasing source sequence in that epoch and bind its digest to a receipt. A byte-exact replay returns the prior receipt. An earlier sequence or conflicting digest cannot replace the retained snapshot. The owner sets freshness at enrollment. It defaults to two hours from the reported observation time, capped by the server's receipt time so clock skew cannot extend the window. Refuse observation times more than two minutes ahead and refuse live publication for observations that have already expired. A stopped producer leaves the last snapshot readable with a stale label, separately from current decisions. Send is disabled on expiry, grant retirement or missing liveness. An accepted report that closes a question removes it from the current inbox. Preserve the previous epoch as history and require a fresh authorized report before enabling a new epoch.

Reserve the attempt durably by stable decision identity before an enrolled adapter polls through an outbound, authenticated connection. Store the exact pending reply in the private store only until verified receipt or expiry, then retain the minimum correlation metadata and receipt. Parallel submits and browser retries return the original attempt or a version conflict. At claim, verify the exact authorized identity and append the claim to the durable dispatch journal before returning it. The adapter verifies its lease and invokes a provider operation conditional on the still-open native question or an equivalent native gate bound to that question. A same-session lookup followed by a generic unconditional send fails this requirement. With a native condition, a replacement, closing question or preflight failure produces a refusal without a message. After claim, a crash or missing acknowledgement leaves **Delivery unconfirmed** and blocks repeat sends until an owner reconciles in the native client. A failure proven to occur before dispatch permits another explicit attempt. Expiry before claim closes an undelivered attempt. An independently recorded external answer cancels any unclaimed reply. A claimed reply may be in flight, so the UI displays its actual receipt status independently of the external answer.

Display **Pending delivery**, **Accepted by Claude/Codex**, **Delivery unconfirmed**, or the actual refusal. An acknowledgement identifies the native question, session and correlated attempt. It records acceptance of the reply. Keep the claim journal and its verified high-water mark outside the replaceable report snapshot. A restored instance can accept sends only after it verifies coverage through the last active claim position. If the journal is missing or incomplete, keep sending disabled for the affected destinations until their native history has been reconciled. Acknowledgement and claim receipts survive a restart and an older report restore. A rollback build without compatible journal validation starts read-only.

Use the existing provider interface when it proves conditional delivery and a usable receipt for the enrolled conversation. A generic Claude Cloud follow-up addresses the session only. Codex App Server's `item/tool/requestUserInput` is a candidate when the existing owning client can answer the exact request. Its resolved event can also signal cancellation, so it alone is insufficient proof of delivery. A generic `turn/steer` request identifies an active turn and needs independent evidence that its condition names the pending decision. Prove the exact question and receipt on the existing owning client before enabling those capabilities. Use **Open Claude connection** for a verified Remote Control URL and ask the owner to check the active conversation after navigation, since the connection can follow a terminal switch. Label exact native thread links as **Open chat**. A fallback never starts a new session, drives a keyboard through the remote browser or guesses an active chat. The first send-enabled release needs real positive and negative delivery proofs for both Claude and Codex on a supported subtype. If one provider can only offer navigation, an owner decision is needed before releasing the narrower send scope.

### Decisions proposal: prior rulings and evidence

Place **Prior decision** between the question or hold summary and the reply choices. Give the ruling, its scope and revision, the reason Factory matched it, its status, and a short evidence excerpt with a source link. Keep a second source or a superseded ruling behind an expandable history row. The same panel can open from Overview or from the Canvas inspector. An optionless hold remains a hold, with its existing local drafts where eligible.

Recognize three source shapes from the workstream's authorized inventory. A spec contributes an explicit acceptance or recorded Design ruling tied to an exact commit and section. An issue contributes a recognized owner decision on the issue or an exact comment, with the owner identity matched to workspace configuration. A ledger contributes an explicitly attributed recorded decision, including retained archive entries with verified provenance. A checked commit, an issue body digest or a verified archive digest pins the evidence bytes. A mutable issue or ledger link says when it was observed and may later show changed text. Review findings, implementation proof and unattributed notes can support a ruling but have no owner authority on their own. Keep the ruling and each evidence record separately scoped. A verified publisher may attach a reference through the workstream's source inventory. Acceptance claims still need an attributable owner record from a recognized source.

An applicable ruling needs a verified relation to the open item. Require an exact same-workstream subject and decision key with matching scope. A direct reference is a lookup hint. It establishes applicability only when an authoritative record verifies those same fields or explicitly binds the ruling to this question or hold, including its scope and revision. A publisher's link by itself has no owner authority. The subject uses a fully qualified repository plus issue or PR kind and number, or a registered spec and section. The decision key identifies the choice under review, such as `scratch.recovery-mode` versus `scratch.scope-acceptance`. A revision-bound ruling matches only the named revision unless the owner explicitly carried it forward. A standing ruling may cover a later proposal when its recorded scope says so. A same-issue outcome with a different key may appear as **Related context** only when an explicit source connects it, with the scope difference visible. Legacy records without enough structured identity may show their checked source as context. Bare issue numbers, shared titles, dates, text similarity and order of appearance carry no applicability evidence.

Show **Current** only for one supported ruling whose applicable scope survives the recorded replacement chain and whose sources are checked for the applicable decision scope. **Superseded** requires an explicit, verified replacement in the same scope or an authorized carry-forward record naming the replaced scope and version. Keep its old source and the visible replacement link. Forked or cyclic replacements and incompatible authorized rulings with no established ordering show **Conflicting records** with both available sources and no selected ruling. Missing subject, authority, scope, source or replacement evidence shows **Applicability unverified** when authorized material can be shown, or **No applicable decision evidenced** when none can. History coverage and last checked time describe the authorized evidence seen. A source outage keeps the last authorized observation available with a stale marker and an unverified current status. Retried source observations deduplicate by workstream, source identity and digest. An amended source creates a new observation, and an older or incomplete read cannot replace a newer accepted observation. Show each result from one consistent set of observations.

Resolve the requested item, ruling, each excerpt, link and its metadata on the server under current workstream membership and proven source disclosure scope. Withhold unclassified excerpts. Show a mixed-scope excerpt only when the user has membership for every declared scope and the source is authorized for the current view. An unrelated public URL cannot authorize a private annotation. Apply the same rule to relation existence, conflict counts, replacement IDs, search suggestions and response metadata. Hidden sources cannot change observable labels, counts or order. Direct IDs for absent and unauthorized records have the same response. Serve private evidence with `Cache-Control: no-store`, clear it on sign-out or a denied refresh, and render snippets as plain text with validated HTTPS anchors. Browsers receive only the scoped projection, including in the old-report and read-only views. The old report format still opens with context where verified and an empty evidence state elsewhere.

The evidence read has no effect on choice selection, confirmation tokens, delivery eligibility or receipts. The existing reservation, claim and native question checks still decide whether a reply can be sent. A change to evidence alone does not reset a valid draft. A material change to the reply, destination or question still invalidates its old confirmation. Unsupported readers omit the optional projection and retain the established reply contract.

### Canvas: follow a blocker to its source

Keep Factory's sidebar, dark theme and faint square grid. Use the Databricks reference for the interaction pattern of a central graph, workstream breadcrumb, quiet neighboring context and a persistent inspector. Use Factory's own labels, typography, markers and status colors. The inspector remains present on desktop and shows status, **Blocked by**, **Blocks**, related decisions, reported runs and evidence or source links for the selected node or relationship. A selected item has a visible label and outline. Relationship labels and arrowheads carry direction independently of color. [Ontology Manager](https://www.databricks.com/blog/introducing-unity-ontology-open-governed-context-layer-enterprise-ai#ontology-manager-the-control-plane-for-your-enterprise-ontology) · [Walkthrough](https://www.databricks.com/sites/default/files/blog_images/introducing-unity-ontology-the-open-governed-context-blog-img-1.gif)

The graph uses authorized workstreams, work items, runs and decisions with stable workstream-scoped identities. An item can point to its prerequisite with **depends on**. The prerequisite's reverse inspector row says **blocks** only while the dependency is reported as blocking. Use **decision for**, **run for** and **belongs to** for recorded associations. Associations, observed prerequisites and unresolved blockers have distinct labels and accessible text. Keep a satisfied prerequisite labelled as such while its evidence is useful. Treat a legacy blocker label without a verified endpoint as a source-backed unresolved blocker note. A label, shared date, shared PR or identical issue number never creates an edge. Closed or hidden parents still follow the shared Decisions and filter rules. Treat a delivery as evidence unless an explicit run record establishes the run. Display a conflict in the inspector when authorized sources contradict the blocker state, and link both. A reported cycle remains visible as a cycle and the explorer stops revisiting it.

The server checks access to the edge, endpoints and evidence before search, counts, expansion or serialization. For hidden workstreams, omit names, edges, counts, IDs, placeholders and search hits. Filters can collapse accessible neighbors with an exact hidden-by-filter count and a way to clear the filter. Absent or unauthorized direct links give the same response and recover to the authorized workstream view. A fetched neighborhood carries the revision of the authorized records it represents. Expansion against a newer report refreshes the projection atomically, retaining authorized selection and positions where possible. Failed fetch shows **Retry** and the last authorized view only while access still holds. Older reports and rollback readers keep their existing rendering affordances.

Start in the selected workstream with a small subgraph around the chosen item. Without a deep link or restored focus, use the workstream root and a short list of entry points including blocked items. Search authorized node names and fully qualified issue or PR references across that entire workstream. Search results excluded by the current filters show the active reason. Offer **Clear blocking filters and focus** for an excluded result or dependency. That explicit action clears only the incompatible shared facet values, Hide finished or archive selection and states the change. Dismissing it preserves filters and selection. Back restores the previous focus and its filter state if still authorized. Selecting a visible result loads its immediate prerequisites and dependents plus linked runs and decisions. Show up to 30 nodes and 60 edges initially, prioritizing the focus, active blockers and their evidence-bearing relations. Expose remaining authorized neighbors through ordered, paginated inspector rows and **Show more**. Inspector pagination can reach all authorized neighbors and does not consume graph capacity. Expand one neighbor or one page of nodes at a time, keeping a hard budget of 80 mounted nodes and 160 edges. At the budget offer **Read relationship evidence** in place and **Focus here** to recenter and free space, with Back restoring the previous focus. Keeping a node at its existing coordinates across ordinary refresh and expansion is the default. Selecting an edge or its inspector row opens the same evidence and highlights any mounted endpoint. Filter changes, Back and deep links share the graph, list and inspector selection state. If selection disappears, clear stale details, announce the reason and move focus to authorized results or the workstream heading.

On desktop, place search, type/status facets and workstream breadcrumb above the graph, with the inspector alongside it at widths of 960 CSS pixels and above. Provide drag and touch pan, keyboard pan, visible zoom in and out, **Fit** for the shown neighborhood and **Reset view** for the default viewport around the selected node. Respect reduced motion and leave a stable selection when zooming. Below 960 CSS pixels, place **Details** beside the view toggle and open the inspector in a full-width drawer. Following a dependency in the drawer changes the selected item immediately and keeps the new evidence in view. Closing the drawer returns focus to its opener or the selected list row if the opener is gone. At 390 CSS pixels the page and inspector fit the viewport, with panning confined to the graph.

Offer **Graph** and **List** at every size. The list uses ordinary headings, buttons and links for matching nodes and directed relationship rows. It includes the same sources, details and expansion actions. In Graph, Tab walks the toolbar, a single graph entry and the inspector. Arrow keys move among visible nodes in deterministic directional order while the graph node has focus. Enter or Space selects the focused item. Pan keys apply only when the viewport itself has focus. Announce selection and authorized result changes concisely. A modal narrow drawer has labelled close and Escape actions, contains focus while open, and returns it on dismissal. Activating a link in the inspector never changes the graph's node selection unless it is a link to another Canvas item.

#### Canvas layout choice

The December 17 alpha uses a deterministic radial layout with compact circular nodes after the owner reviewed the fixed-column build. Stagger the rings so a direct relationship does not appear to pass through a nearer item. Each mounted node keeps its slot across selection and ordinary refresh. The SVG camera supports direct drag, wheel zoom centered on the pointer, and two-finger pinch. The desktop overview map can move the camera. Start the workstream view with a small ring of relevant entries and let the owner expand the neighborhood in batches. Draw edge labels in their own layer. Place labels for the selected item first and keep them clear of node titles and other placed labels. Every visible path still opens its evidence when a label cannot fit. In the inspector, relationships that pass the active filters appear before the ones hidden by those filters. At overview scale, the selected item stays labelled and relationship text remains available from List or Details.

Keep the SVG/HTML renderer for bounded neighborhoods and calculate positions separately from the camera. The first dependency explorer used columns with fixed slots. The radial layout retains those stability rules and uses the edges to carry direction. Keep labelled connections and the equivalent HTML list with any layout choice.

| Layout | Stability and direction | Cost and decision |
| --- | --- | --- |
| Fixed dependency columns with the existing renderer | Stable slots and an explicit direction. Dense cycles and fan-out can create crossings. | Used for the first preview. R-11 measured good interaction latency and observed obscured labels. |
| Deterministic radial layout | The focus has a stable anchor. New nodes fill spare positions on successive rings, and reciprocal edges bend away from one another. | Use for the alpha. The native camera and layout need no new runtime package. |
| `d3-force` | Seeded, finite ticks can reproduce a layout for the same graph. Changing the graph can still move neighbors unless they are pinned. Direction and edge labels need additional constraints and routing. | Suitable for clustered overviews. No continuous simulation. Reconsider only if the focused design needs a clustered overview. |
| Dagre | Directed layered ranks support blocker paths. Re-ranking and tie order across incremental graphs need explicit handling. | Benchmark as the lightweight fallback if the fixed layout fails readability. Keep the same semantic nodes and inspector. |
| ELK Layered | Port and orthogonal routing can help dense crossings. Verify growth, job cancellation and retained positions. | Compare only if Dagre cannot route the bounded fixtures. Measure bundle and worker costs on the supported browsers. |

Unity Catalog's public implementation uses a seeded, bounded `d3-force` simulation with collision recovery and a fallback seed. The managed walkthrough's renderer library is unverified. Before adding a dependency, compare layouts with identical deterministic fixtures and record selected-node drift, clipped labels, ambiguous paths, median and p95 interaction latency, and compressed client bytes. A layout succeeds only if the owner can trace the example path and the AC-09 budgets hold. [Unity Catalog layout source](https://github.com/unitycatalog/unitycatalog/blob/b71d00c6a4ce56a24d05c8c3d056de25d1f749cf/ui-new/web/src/lib/domainGraph.ts) · [D3 simulation](https://d3js.org/d3-force/simulation) · [Dagre](https://github.com/dagrejs/dagre) · [ELK Layered](https://eclipse.dev/elk/reference/algorithms/org.eclipse.elk.layered.html)

#### Owner walkthrough using the #318 work item

| Step | Desktop graph and inspector | Narrow view |
| --- | --- | --- |
| Find what blocks progress | Search `michielvha/vh-adlc#318`. Select **Scratch directory for /tmp checkouts**. The inspector shows **Awaiting owner acceptance** for `90e3aa78` and the ledger link. | Open **List**, search `#318`, then open its **Details** drawer. The hold and revision are visible without moving the graph. |
| Follow the dependency | Follow **Depends on · integration base** to **PR #340**, or choose its inspector row. Show **Base available** and the recorded merge `bb2dae17`. The owner comment names the dependency and the PR establishes the merge. Show exact proposal integration as unverified when the workstream has no checked ancestry observation for that proposal. | Tap the same relationship in the drawer. It shows the PR, relationship evidence and **Back to #318**. Graph and List highlight the PR when the drawer closes. |
| Read the decision evidence | Return to #318, then open its acceptance hold. The ledger reports direct command recovery as a prior owner choice. Its applicability to the new revision is unverified through the available records, so show the source under **Related context** and leave the revised scope open. Review R-5 is linked as supporting evidence when its exact source is accessible. | The same prior context appears above reply choices when opening **Decisions** from the drawer. An optionless hold uses its existing draft controls. |

The observed public records establish the hold, prerequisite and merge. The owner comment names an earlier draft. A read-only local check `git merge-base --is-ancestor bb2dae17 90e3aa78` in vh-adlc returned 0 for the exact proposed revision. Display integration as verified only after the workstream publishes such an authorized observation for the selected revision. A run node appears only if a real run record is present. Use a clearly labelled fixture for a run or supersession chain when reviewing those states. [Ledger](https://github.com/michielvha/vh-adlc/issues/179#open-decisions) · [Owner's integration-base comment](https://github.com/michielvha/vh-adlc/issues/318#issuecomment-7759203384) · [Merged PR #340](https://github.com/michielvha/vh-adlc/pull/340)

### History that can be read at a glance

In Runs, show **Runs**, **Deliveries** and **Archived sessions** as kinds in the same history collection. A compact row shows the observed outcome, exact GitHub work item when known, time or reported day, source, and device or harness when reported. A typed producer can report a run with a stable run ID, workstream, state, known times, optional work item and device, and a validated evidence reference. A run and a delivery about the same work item keep separate rows. Newest supported date or timestamp sorts first, with stable ties. Unknown date or status remains explicit.

Group entries sharing a validated source observation ID. Keep each delivery's row, evidence, qualifiers and corrections. Show the shared note once, when its declared disclosure scope lies entirely within both the user's memberships and the selected workstreams. For mixed or unknown scopes, omit the shared note from the API and show the selected entries' separately scoped evidence, where available. Withheld shared text never enters the browser as a hidden element. Free prose of unknown scope also stays withheld for older reports. Older records with verifiable single-workstream provenance may expand their exact source text on their own row. Preserve known complete, partial and unknown history coverage. A historical delivery never creates a run, and a shared date or GitHub URL never establishes common provenance.

### Repository and Fedora deployment

Keep the current TypeScript and Bun foundation. Export only the allow-listed browser views, report schema and synthetic fixtures from vh-adlc commit `662582e169af8626ac07803c72b9851fbccc48e5`, recording source provenance and licence notices. Keep private refs, real reports, tokens, reply content, deployment settings, attachments and uncommitted work outside the public tree. Publish the versioned schema and capability contract independently of a running dashboard. Keep vh-adlc's execution and CLI lifecycle intact. Older supported reports still render authorized facts and can never acquire send authority from text. Compare original retained counts, IDs, times and link evidence with the independently rebuilt dataset.

Use the locked package inputs, `Containerfile` and release scripts to produce the Linux OCI server image and versioned adapter packages for supported operating systems. `.github/workflows/check.yml` runs `bun run check`, including type checks, contract and store tests, and Playwright journeys against an actual built app and deterministic fixtures. `.github/workflows/release.yml` uses the same scripts to build from the exact selected commit and stages the image digest, adapter archives and checksums for pre-release verification. The final publication promotes those exact artifacts to the public GHCR package and the matching GitHub Release assets without rebuilding. Exercise the Fedora deployment and provider tests with those staged artifacts and record the digest on each proof. The public scripts and fixtures use synthetic data.

Run the pinned build on Fedora under a dedicated service identity with a rootless Podman Quadlet, a private state volume, automatic restart and startup without a desktop login. Verify that identity's startup independently of the current desktop user. The existing DNS-only record and home resolver point to the separate tailnet ingress host, which terminates HTTPS with the current DNS-01 certificate process and forwards over Tailscale to Fedora. The Factory sign-in handler and retained data run on Fedora. The Mac remains optional as a producer or session host. Use a staged private endpoint before switching the stable name. Keep the listener off public interfaces, and keep deployment inventory and credentials out of the public tree. For the preview source, use allow-listed public inputs. For private data, use an explicit versioned export or report publication from an authorized producer. Leave the existing Mac state directories and credentials in their matched installation.

Initial setup needs the current artifact digest, the approved package and a local administrator on Fedora or an independently reachable console. Maintain a digest-verified local image export, encrypted backup, verified journal manifest and printed or offline copy of the recovery steps. Keep the decryption material in separate owner-controlled offline custody, accessible at the console without the registry, secret service, browser service or the Mac. Start the staged candidate from a new volume. Before cutover, rehearse a console restore to a fresh volume using only those items. Compare the staged read paths against the current preview. At cutover, prove normal DNS, TLS, a fresh sign-in and retained data through the stable name from another tailnet client with the Mac excluded from every part of that request path. A failure returns the route to the previous read-only preview if available, or to a maintenance response. Only one instance may grant send leases. Stop dispatch, settle or hold in-flight claims, and verify the journal high-water mark before switching. Preserve the pre-cutover store throughout rehearsal and rollback.

Restored private reads require current membership and revocation state verified independently of the restored backup. Until then, serve offline verification only under a freshly authorized recovery identity on the console-bound recovery instance. Keep the normal private read route closed until current access state is available. This covers the evidence and graph projections as well as retained reports and history.

## Acceptance Criteria

- [ ] AC-01: Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
- [x] AC-02: An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
- [ ] AC-03: A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
- [x] AC-04: Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
- [ ] AC-05: The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
- [ ] AC-06: Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history, enforce current access and prevent duplicate dispatch.
- [ ] AC-07: Before choosing a reply, an owner can read a verified applicable prior decision and its exact evidence from a question or hold. Current, superseded, conflicting, unresolved and stale records are distinguishable. Workstream access protects records, excerpts, links, metadata and indirect discovery. Reading or changing evidence grants no reply authority.
- [ ] AC-08: Desktop and narrow Canvas users can find a work item, identify its blockers, follow a labelled dependency and read its source with a synchronized selection in Graph, List and inspector. Keyboard-only operation reaches the same evidence and controls as pointer operation. Only authorized, evidenced nodes and relationships appear.
- [x] AC-09: Initial Canvas neighborhoods and expansions stay within the mounting budgets. An unchanged node keeps its position across selection and ordinary refresh. Labels and direction remain readable for the representative path, high fan-out and cycle fixtures. In production builds at the stated budgets, selecting a shown node or toggling Graph/List updates the inspector within 100 ms p95 on the desktop reference and 200 ms p95 on the narrow reference. A same-origin expansion of data already received paints within 300 ms p95 on both.

**Implementation review evidence.** R-12 verified AC-02 at `98f3f5d9`. It returned AC-01, AC-04 and AC-07 through AC-09 as not met, AC-05 as not verified, and AC-03 and AC-06 as untested.

R-13 confirmed the scoped refresh, Graph focus and narrow drawer fixes. The follow-up tests cover assigned work in Board and List, Runs with only a work-item source, duplicate observations and replacement aliases, List focus after a title refresh, and dependency paths at the mounting budget. The browser delivery test opens the exact confirmation from Canvas and receives a receipt from the local recording adapter.

R-14 verified AC-02 and AC-09 at `b60a752f`. It returned AC-01, AC-04, AC-05, AC-07 and AC-08 as not met. AC-03 and AC-06 remain untested. F-01 advises a manual Retry action on Canvas.

Follow-up proof for R-14 covers assigned Board focus after publication, separate run evidence and work-item links, retained history across same-epoch partial reports and an existing database, identical source digests with expanded excerpts, narrow Canvas relationship-caption focus, and manual recovery from a 503. Existing report stores backfill their latest retained report per epoch; revisions overwritten before this change cannot be recovered from that store alone.

The native Codex Canvas rehearsal used the Fedora-built `b60a752f` adapter and two disposable authenticated conversations. The intended conversation acknowledged the exact reply and its sibling refused it. In a separate closure rehearsal both conversations refused, no reply was released, and the claim remained recorded. The file-backed recovery test restores a report backup predating both accepted and unconfirmed attempts, rejects an older journal and verifies neither attempt can be released again after reconnection. These observations cover the Codex and local backup portions of AC-03. Native Claude, matched Mac store and independent Fedora recovery proofs remain open.

The private Fedora preview also exposes a labelled **Test a reply** action from the Canvas toolbar when a sample receiver is configured. Desktop Chromium and narrow Firefox exercised cancellation, confirmation and the resulting receipt alongside a real revision-bound local hold draft. The sample receiver has its own endpoint and does not change the live report.

R-15 verified AC-02, AC-04 and AC-09 at `00d637e7`. AC-01, AC-07 and AC-08 still require refresh and observation-identity repairs. AC-05 was not verified and AC-03 and AC-06 remain untested. The exact Fedora-built adapter subsequently acknowledged the Canvas reply in a disposable Codex conversation, denied the sibling and denied both after report closure while retaining the claim. The exact staged OCI archive passed its smoke checks on Fedora, and the live preview passed the desktop and narrow browser journeys.

The R-15 follow-up tests reproduce a session rename and a dependency evidence-link refresh through actual report publication as well as a corrected display title for the same verified source digest. Both browser projects retain the focused session, expanded details, assigned issue link and inspector evidence link; the source replay remains one ruling with its complete excerpt. The restored-report test now opens private reads with independently rotated access and refuses the revoked owner before and after the current journal is restored. The [Fedora restore procedure](../../deploy/README.md#restore-and-cutover-rehearsal) records the console-only recovery and current-membership checks for the pending deployment rehearsal.

Candidate `040be7dcad5b43fb7f3a3a0382da521794f9fa0f` passed 34 Bun tests and 46 browser journeys, with two viewport-specific skips. Fedora built and served image `f1c1b0a8c2dda499a95d6f1a0cb9d1e2785ad9043df3b1a86f70f692147af431`. Desktop Chromium and narrow Firefox passed the live hold draft and sample-receiver confirmation, cancellation and receipt journey, and the isolated 80-node, 160-edge density fixture. The exact extracted adapter passed both isolated native Codex Canvas rehearsals. A disposable loopback recovery container on Fedora restored its earlier SQLite history byte for byte, denied the old owner and absent scope, authorized the current owner, and kept dispatch disabled. Both ongoing Factory services stayed active. Full offline recovery and stable authenticated cutover, the matched Mac store proof, and native Claude remain open. No release gate is claimed for this candidate.

## Test Plan

| Criterion | Proof |
| --- | --- |
| AC-01 | With Playwright and owned synthetic fixtures against the built app, seed two workstreams, two devices, unassigned work, mixed kinds and states, a queue hold, and a finished parent with an open decision. In desktop Chromium and phone Firefox, toggle finished and archive, combine facets, select all, clear values, reset and reload. Compare counts across Overview, Board, List, Canvas, Runs and Devices. Verify keyboard focus and both Needs you counts after a report refresh. Verify an intentionally empty result and an empty collection. |
| AC-02 | In Playwright, test owner and viewer journeys with two valid choices and different exact destinations, missing bindings and malformed legacy replies. In the UI and normal API, make an owner of one workstream try a sibling workstream in the same workspace through direct IDs, links, notes, counts, filters, device lists and sends. Check stale and blocked Send states. Open a verified disposable Claude Remote Control connection, switch its terminal conversation while retaining the URL and confirm the on-screen instruction asks the owner to check the active conversation. |
| AC-03 | Use the staged adapter packages and two disposable conversations per real provider. Deliver a controlled answer to one still-open native question and correlate its receipt, with zero messages in the sibling. Replace the question in the same conversation before another claim, then close one between claim and provider acceptance, and require zero messages. With a recording adapter, exercise publish-only authority, revoked or replaced binding, simultaneous confirmations, mismatched text or device, replay after refresh, pre-send rejection, disconnect after claim, late acknowledgement, restart, closure and expiry. Restore a backup predating both an accepted and an unconfirmed reply. Verify neither can replay or become eligible on re-enable or adapter reconnection. Repeat outside the journal's known coverage and require read-only recovery. |
| AC-04 | Rebuild a synthetic report with one explicit run and an independent delivery for the same work item, shared and distinct source observations, a date correction, source links, unknown time and an archive row. In Playwright assert distinct kinds, original link targets, coverage, order and expanded notes. Use a mixed-workstream observation and filter each side independently. Assert the scoped evidence remains, the shared note is withheld in both directions, and the hidden workstream's content is absent from the API and browser. |
| AC-05 | Build and stage the server and adapter artifacts from a clean clone using the release workflow, verify the source export manifest and artifact digests, then run `bun run check` against the built app and API. In a separate checkout run the normal vh-adlc status workflow with Factory stopped. Publish a sequence through the real ingestion route, close a decision, replay a delayed earlier snapshot and simulate producer outage. Verify inbox membership, freshness, refusals and Send availability. Compare rebuilt history with the authorized snapshot, exercise an older report and unknown schema, and reopen candidate and predecessor Mac stores with their matched versions. |
| AC-06 | Stage the released digest-pinned build under the Fedora service identity and restart without desktop login. Rehearse console restore to a fresh volume with the registry, management plane, secret service and Mac unavailable to the candidate. Verify an authenticated read using the offline recovery material. Restore a backup predating an access revocation and prove the revoked identity cannot read private reports, evidence or graph records, including after normal private reads resume. At cutover use an independent allowed tailnet client for fresh login, DNS, TLS and retained data through the stable name with the Mac out of DNS, TLS, proxy, sign-in and data paths. Probe a denied ingress and wrong browser origin. Simulate failed cutover, inspect the fallback and verify the original receipts and claims survive. |
| AC-07 | Through the real private API and inbox, exercise reviewed spec acceptance at an exact commit, a verified owner comment, a ledger archive and the #318 hold example. Test an exact match, a publisher-supplied link to a genuine ruling with the wrong decision key, two different decision keys on the same issue, a foreign same-number issue, a new revision, a valid replacement, fork, cycle, missing source and stale source. Replay identical and older observations. Compare authorized responses for absent versus hidden evidence, including labels, excerpts, links, metadata, suggestions and counts. Use two workstreams, owner and viewer roles, scope revocation, source loss and mixed-scope excerpts. Verify that changing evidence alone leaves an eligible existing draft and confirmation valid, and that stale or malformed replies and replaced questions still fail the existing checks. |
| AC-08 | Use the #318 scenario and deterministic declared run and decision fixtures against the built app at 1280 and 390 CSS pixels. Search by title and qualified issue, traverse the dependency in graph, inspector and list, compare the linked comment and merge evidence, and follow the decision back to the inbox. Require the exact ancestry observation before showing verified integration. Hide an authorized search result with a shared filter. Verify that dismissing the reveal prompt preserves state, explicitly clearing its blocking filters opens it, and Back restores the earlier filters and selection. Exercise pan, zoom, Fit, Reset, filters, history Back, edge selection and focus restoration with keyboard, mouse and touch where supported. Verify no page overflow and that every evidence and navigation action is available in List. Check heading, focus order and announcements with a screen reader. Test authorization revocation, absent and unauthorized direct IDs, scoped search, explicit conflicting edge evidence and a legacy label without a target. |
| AC-09 | Use the production bundle at 1280 CSS pixels in Chromium and 390 CSS pixels in Firefox with a documented clean machine profile, plus a phone-class run or 4× Chromium CPU throttling. Record native input to next painted inspector state for 30 warmed repetitions per interaction and viewport, including the throttled run. Use deterministic small, 30-node, maximum 80-node/160-edge, high fan-out and cyclic fixtures. Place a required blocker beyond the initial page and mounting limit. Use the keyboard to page to it, read its evidence, refocus and return to the original selection within both caps. Record mounted elements, compressed JS bytes and unchanged coordinates before and after selection, source refresh, expansion and layout comparison. Record screenshots at 100% and Fit, checking clipped labels and traceable arrow paths. Use a disconnected neighbor and a failed fetch to verify the retained authorized view and retry. |

## Implementation Phases

1. Extract and load reports in the standalone repo. Ship the shared filters, pending inbox in read mode and readable Runs history to a private staging endpoint.
2. Verify the Fedora service, history rebuild, auth, startup and ingress handoff. Cut over the read-only preview once the staging evidence is accepted.
3. Add enrolled-device decision sends and show confirmed delivery state. Enable sends only after independent exact-target proofs for each supported provider, with the read-only mode available for rollback.
4. Project authorized evidence for the Decisions inbox. Implement the Canvas with the same scoped records, first proving the dependency layout and graph/list/inspector journey in a representative fixture, then exercising large and narrow views. Both additions are read-only and can be verified without a provider session.

## Tasks

- [x] T1 `src/`, `tests/report.test.ts`, `package.json` - Import the exact allow-listed browser and report files, prove their provenance, and serve a rebuilt public ledger plus deterministic local reports from a clean Factory checkout. (AC-05)
- [x] T2 `src/dashboard.ts`, `src/filters.ts`, `tests/filters.test.ts` - Verify filter combinations, empty selections, restored preferences and archive handling, then apply the shared controls to each work view. (AC-01)
- [x] T3 `src/dashboard.ts`, `src/history.ts`, `tests/history.test.ts` - Verify distinct run rows, grouped evidence and scoped notes, then render the compact history and the decision and hold inbox. (AC-02, AC-04)
- [ ] T4 `src/server.ts`, `src/store.ts`, `tests/store.test.ts` - Use the built API to verify authorized membership, ordered reports, freshness, scoped links and refusal of stale confirmations. (AC-02, AC-05, AC-06)
- [ ] T5 `Containerfile`, `deploy/`, `.github/workflows/`, `tests/browser.spec.ts` - Build through the release candidate path, run deterministic Playwright journeys and verify a separately staged Fedora deployment and rollback. (AC-01, AC-02, AC-04, AC-05, AC-06)
- [ ] T6 `src/dispatch.ts`, `src/decision-wait.ts`, `tests/dispatch.test.ts` - Verify the durable claim journal and each provider with real exact-question receipts, refusal and no replay after recovery. (AC-03, AC-06)
- [ ] T7 `src/`, `tests/` - Project checked prior decisions and source evidence on the server. Prove matching, replacement, workstream access and unchanged reply checks through the inbox and private API. (AC-07)
      Evidence: `bun test tests/context.test.ts` first failed because the evidence projection was absent. It now covers exact matching, scoped excerpts and links, supersession, conflicts, staleness, publisher refusal and invalidation after a hold changes. The existing browser test still exercises exact reply confirmation and native adapter response with disposable data.
      Evidence: The explicit-binding regression verifies that a source survives binding expiry with its applicability marked unverified. Local `bun run check` passed 24 Bun tests and 20 browser checks. The Fedora read-only fixture verified the real #318 hold and question with the earlier acceptance marked as related context.
      Evidence: The R-9 follow-up simulates a 503 refresh in both browser engines. The inbox keeps the prior source and replaces its Current badge with the last-checked marker. The full suite passed 24 Bun tests and 24 browser checks.
      Evidence: The R-10 follow-up exercises a 503 with both an unchanged related ruling and a current ruling. Both retain the earlier evidence link and gain a last-checked marker. The live Fedora report closed the #318 hold and opened the PR #352 authorization question. Its earlier linked #341 decision is shown as related context under the current question.
      Evidence: The R-11 follow-up verifies the same mixed-scope ruling through the private API with a reader who belongs to both workstreams and a viewer who belongs to only one. Only the first reader receives its excerpt and link. The publisher still cannot write owner context.
- [ ] T8 `src/`, `tests/` - Compare layouts with the bounded fixtures. Implement the graph, list and inspector with shared selection, accessible controls and workstream-scoped navigation. Prove the representative journey, narrow viewport and performance budgets before staging. (AC-08, AC-09)
      Evidence: The Canvas evidence journey initially failed because the inspector was absent. The subsequent browser suite passed in 1280-pixel Chromium and 390-pixel Firefox. Both followed the dependency to its issue comment and from the inspector to the inbox. Both reached a dependency beyond the mounting limit by keyboard and returned to their prior selection. Full latency, assistive-technology and release checks remain open.
      Evidence: The desktop and narrow checks now compare unchanged graph coordinates after selecting the already-mounted prerequisite and verify that List announces the same selection. At `ff871bdd`, a local high-fan-out benchmark measured selection and Graph/List p95s of 33 ms or less in Chromium, Firefox and Chromium with fourfold CPU throttling. That benchmark used the initial 30-node neighborhood. It leaves the full expansion and assistive-technology proofs open.
      Evidence: At `e1bbb9a1` a temporary production build measured 80 mounted nodes and 79 edges, with selection and Graph/List p95 below 33 ms and expansion p95 at or below 50 ms across desktop Chromium, narrow Firefox and narrow Chromium with fourfold CPU throttling. The R-9 follow-up checks distinct cycle labels, evidence on a relationship between two neighbors, consistent linked-issue search and unchanged coordinates when following a dependency beyond the mounting limit.
      Evidence: At `bf5b5db3` a temporary production build measured 80 mounted nodes and 80 edges. Selection, view changes and expansion met their latency budgets in desktop Chromium, narrow Firefox and narrow Chromium with fourfold CPU throttling. The R-10 follow-up verified qualified archive search on Board, List and Runs, visible alternate evidence actions at overview zoom and focus return to a narrow List opener. `bun run check` passed 24 Bun tests and 24 browser checks. The final candidate still needs independent verification.
      Evidence: R-11 was recorded against `27cbcc3e`. The radial alpha tests verify qualified searches for linked runs, return of drawer focus to a relationship row, stable radial positions, separate reciprocal labels, and camera navigation through wheel zoom, drag, the overview map and expansion. The first local alpha run passed 27 Bun tests and 25 browser journeys. The pointer-only journey runs in desktop Chromium.

## Open Questions

None. The Fedora target, public source repository and private deployment are the owner's stated choices. If a provider cannot demonstrate exact existing-thread delivery, the milestone's proposed limit requires an owner decision before release.

## Review Log

| Date | Review | Kind | Commit | Model | Isolation | Outcome |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-16 | R-1 | spec | `35a90acc48f3cac8137c87f61fee7e7275058b70` | gpt-6.2-sol | procedural | 12 should-fix findings |
| 2026-12-16 | R-1 | spec | `8f7dfaf1cba7972336fe3ad20c928ab132305b3d` | n/a | n/a | accepted by owner |
| 2026-12-16 | R-2 | implementation | `7af6a709bb56b1258e5ccd3c020c52d1c568ea5b` | gpt-6.2-sol | procedural | 5 not met, 1 not verified |
| 2026-12-16 | R-3 | implementation | `79c609b299f72a764562e7e130a35fd4dfe65a9c` | gpt-6.2-sol | procedural | 5 not met, 1 not verified |
| 2026-12-16 | R-4 | implementation | `27a581d820a11666e325f7876abbaf751aeec6aa` | gpt-6.2-sol | procedural | 5 not met, 1 not verified |
| 2026-12-16 | R-5 | implementation | `7da0bb640f53a009ede35c86ee2dc8e164c4b682` | gpt-6.2-sol | procedural | 4 not met, 1 untested, 1 not verified |
| 2026-12-16 | R-6 | implementation | `77e27ee6aab3925f3987ec4f47fbbd862817c51d` | gpt-6.2-sol | procedural | 3 not met, 2 not verified, 1 untested |
| 2026-12-16 | R-7 | implementation | `843e1a601f63bf3d9e9290473395ae00716e7e91` | gpt-6.2-sol | procedural | 3 not met, 2 not verified, 1 untested |
| 2026-12-16 | R-8 | spec | `3d8d424d48e39bd1771537ecae6adc359fa5df76` | gpt-6.2-sol | procedural | 12 should-fix findings |
| 2026-12-16 | R-8 | spec | `a9bdd3edf7c7dd9fbe5aebb9b234bbe8d7acebab` | n/a | n/a | accepted by owner |
| 2026-12-16 | R-9 | implementation | `e1bbb9a1a32eb8cd210e206effa83471bd0721c0` | gpt-6.2-sol | procedural | 1 met, 4 not met, 2 not verified, 2 untested |
| 2026-12-16 | R-10 | implementation | `bf5b5db3fec2dce5a813a441f3905764cf84b50f` | gpt-6.2-sol | procedural | 1 met, 4 not met, 2 not verified, 2 untested |
| 2026-12-17 | R-11 | implementation | `27cbcc3e2bd91ce160fa53511aad8d65d51c5314` | gpt-6.2-sol | procedural | 2 met, 4 not met, 1 not verified, 2 untested |
| 2026-12-17 | R-12 | implementation | `98f3f5d9f9816215f0582bc26019241d36a1d657` | gpt-6.2-sol | procedural | 1 met, 5 not met, 1 not verified, 2 untested |
| 2026-12-17 | R-13 | implementation | `d230611f672217b4529a6c2e404ab24876d0e536` | gpt-6.2-sol | procedural | 1 met, 5 not met, 1 not verified, 2 untested |
| 2026-12-18 | R-14 | implementation | `b60a752fbc02cc63e4c7bd985de3069e7371e8b2` | gpt-6.2-sol | procedural | 2 met, 5 not met, 2 untested, 1 advisory finding |
| 2026-12-18 | R-15 | implementation | `00d637e7176780e3014bbc0a57d6b7e63ec8f9ee` | gpt-6.2-sol | procedural | 3 met, 3 not met, 1 not verified, 2 untested |

### R-1

FINDING: F-01
KIND: factual
SEVERITY: should-fix
WHERE: Owner summary, Open decisions and exact replies, AC-03, Test Plan AC-03
EVIDENCE: `docs/specs/factory-workspace.md:56-62,80,91` promises delivery to the confirmed decision version. The real-provider test only checks that one message arrived in the intended conversation and none arrived in its sibling. Claude's documented cloud follow-up queues a message by session ID, and its success response identifies the session without identifying an open question. The test can pass after the intended question has closed or been replaced in that same conversation. [Claude Code cloud follow-ups](https://code.claude.com/docs/en/claude-code-on-the-web#send-follow-ups-from-the-cli)
PROPOSAL: Require each send-enabled subtype to prove delivery against the still-open native question and correlate its acknowledgement with the attempt. Test on both real providers that closing or replacing the question between confirmation and dispatch results in no message, and require an owner decision if a subtype can only support native navigation.

FINDING: F-02
KIND: factual
SEVERITY: should-fix
WHERE: Scope, Open decisions and exact replies, Repository and Fedora deployment, AC-02, AC-03, Test Plan AC-02 and AC-03
EVIDENCE: `docs/specs/factory-workspace.md:38,54-58,70-72,90-91` names an authoritative producer, an owner binding and an authenticated adapter. It leaves undefined who can establish or replace each grant, whether a report publisher can nominate a send binding, and what happens to reserved replies when an owner revokes enrollment. The incumbent `workstream-gui.md:42-54,88-105` at `662582e169af8626ac07803c72b9851fbccc48e5` gives report preparation, publication and pairing separate authority and retires pending attempts on grant replacement.
PROPOSAL: Specify who may issue, replace and revoke publication and delivery grants, and require claim-time checks of the exact authorized workstream, device, provider account and conversation. Prove that a report publisher cannot grant send authority and that a revoked enrollment cannot claim a queued reply.

FINDING: F-03
KIND: factual
SEVERITY: should-fix
WHERE: Open decisions and exact replies, Repository and Fedora deployment, AC-03, AC-06, Test Plan AC-03 and AC-06
EVIDENCE: `docs/specs/factory-workspace.md:58-60,74,91,94` preserves reservations in the current journal and starts a rollback build read-only if it cannot read that journal. A compatible backup taken before an accepted or unconfirmed send can still open successfully with no record of that attempt. Reconciliation against that backup alone can therefore clear the way for a duplicate after owner re-enable.
PROPOSAL: Keep sending disabled until recovery establishes that the journal includes all claims made since the backup or the affected destinations have been reconciled. Restore a backup taken before both an accepted send and an unconfirmed send, then verify that neither can be sent again through re-enable, replay or adapter reconnection.

FINDING: F-04
KIND: factual
SEVERITY: should-fix
WHERE: Owner summary, Filters across views, Open decisions and exact replies, History that can be read at a glance, AC-02, AC-06, Test Plan AC-02 and AC-06
EVIDENCE: `docs/specs/factory-workspace.md:26,46-50,56,66,79,83,90,94` promises workstream-scoped access but specifies a workspace role and tests viewer versus owner, an unauthorized submit and denied ingress. Those checks can pass if a signed-in owner of one workstream can read another workstream in the same workspace through a direct API request, count, device listing or expanded note.
PROPOSAL: Define server-side workstream membership checks for reads, aggregates, links and writes before applying view filters. Use two workstreams in one workspace and verify that an owner of only one cannot discover, read or answer the other's records through the UI or API.

FINDING: F-05
KIND: factual
SEVERITY: should-fix
WHERE: Owner summary, Repository and Fedora deployment, AC-06, Test Plan AC-06
EVIDENCE: `docs/specs/factory-workspace.md:26,72-74,83,94` promises the stable hostname with the Mac unreachable. The test isolates only Fedora's staging runtime from the Mac, so it can pass while the browser still depends on a proxy, DNS service or login component on the Mac. The incumbent `workstream-gui.md:185-188` at `662582e169af8626ac07803c72b9851fbccc48e5` describes preview ingress through a Mac Tailscale origin and gives no evidence that the route already has an independent front end.
PROPOSAL: Identify which hosts own DNS, TLS, routing and sign-in for the cutover. From an independently allowed tailnet client, prove a fresh login and retained workstream read through the stable hostname with the Mac unavailable to the entire request path.

FINDING: F-06
KIND: factual
SEVERITY: should-fix
WHERE: Goal, Filters across views, Open decisions and exact replies, Repository and Fedora deployment, AC-01, AC-02, AC-05, Test Plan AC-01, AC-02 and AC-05
EVIDENCE: `docs/specs/factory-workspace.md:5,48,56,72,89-90,93` describes a live workstream and an offline cache. One publication and a UI refresh can pass the plan even if the dashboard keeps presenting cached questions as current when a producer stops, or lets a delayed older report reopen a question. Testing a stale confirmation revision against a newer report does not cover either case.
PROPOSAL: Define how accepted publications advance source state and when retained observations become stale and read-only. Drive successive reports through the production ingestion path, including an answered question, a delayed earlier report and a producer outage, and verify the inbox, freshness label and send availability throughout.

FINDING: F-07
KIND: factual
SEVERITY: should-fix
WHERE: Owner summary, Open decisions and exact replies, AC-02, Test Plan AC-02
EVIDENCE: `docs/specs/factory-workspace.md:24,54,62,90` offers a verified chat handoff and checks that it opens the expected URL. Claude documents that messages on a Remote Control connection can follow a terminal-side conversation switch. The incumbent `workstream-gui.md:28-31,82-84` at `662582e169af8626ac07803c72b9851fbccc48e5` requires the owner to check the active conversation before answering. A URL-only check can pass while the owner lands in a connection that now answers a different conversation. [Claude Remote Control conversation switching](https://code.claude.com/docs/en/remote-control#what-connected-devices-see)
PROPOSAL: Preserve the connection-specific label and active-conversation guidance for Claude Remote Control. Add a handoff check in which the terminal switches conversations while the connection URL remains the same.

FINDING: F-08
KIND: factual
SEVERITY: should-fix
WHERE: Repository and Fedora deployment, AC-06, Test Plan AC-06
EVIDENCE: `docs/specs/factory-workspace.md:74,94` promises local-console recovery when the registry or browser service is unavailable. It calls for an encrypted backup but leaves access to its decryption key and the pinned artifact unspecified under those failure conditions. The rehearsal can restore a backup with all normal dependencies available and satisfy the written test. `conventions/feature-documents.md:101-111` requires independent access to recovery keys and instructions and a failure scenario for material recovery promises.
PROPOSAL: Specify how an authorized operator obtains the artifact, recovery keys and instructions with normal management and secret services unavailable. Rehearse a console restore to a fresh volume under those outage conditions and verify an authenticated read.

FINDING: F-09
KIND: factual
SEVERITY: should-fix
WHERE: History that can be read at a glance, AC-04, Test Plan AC-04
EVIDENCE: `docs/specs/factory-workspace.md:66,81,92` requires reported runs, deliveries and archived sessions to appear distinctly. The fixture names deliveries and an archived session but no recorded native run. The incumbent report validator at `662582e169af8626ac07803c72b9851fbccc48e5`, `plugins/vh-adlc/scripts/workstream/ledger.ts:260-263,311-319`, has no run collection, so rebuilding an incumbent report cannot prove the new run path.
PROPOSAL: Specify how the new report contract carries a recorded run and include one in the end-to-end fixture alongside a delivered PR for the same work item. Assert that both appear as separate entries with their own kinds and evidence.

FINDING: F-10
KIND: factual
SEVERITY: should-fix
WHERE: Owner summary, History that can be read at a glance, AC-04, Test Plan AC-04
EVIDENCE: `docs/specs/factory-workspace.md:22,66,92` promises the full shared source note and forbids exposing an unselected workstream. When a single batch note describes deliveries in two workstreams and only one is selected, the spec gives no rule for displaying that note. Filtering a whole observation out of the fixture does not test the conflict.
PROPOSAL: Define when a shared note may be shown in full and what scoped evidence remains visible when an observation spans selected and unselected workstreams. Add a mixed-workstream observation to the proof and verify that filtering either side preserves its evidence without disclosing the other side.

FINDING: F-11
KIND: factual
SEVERITY: should-fix
WHERE: Frontmatter covers, Repository and Fedora deployment, AC-05, AC-06, Test Plan AC-05 and AC-06, Implementation Phases
EVIDENCE: `docs/specs/factory-workspace.md:6-11,70-74,93-100` calls for a public source release, a digest-pinned Fedora build and versioned host adapters. It leaves the artifact build and publication paths unspecified. A clean-clone build and a staged container can pass even if the release workflow builds a different artifact or leaves adapters out. `conventions/delivery.md:115-121` requires naming and exercising the actual publication paths.
PROPOSAL: Identify the extraction source commit, the released artifacts and their build and publication workflows. Include the build inputs and workflows in `covers`, and use the release path to produce the Fedora and adapter artifacts exercised in the rehearsal.

FINDING: F-12
KIND: factual
SEVERITY: should-fix
WHERE: Test Plan AC-01, AC-02, AC-04 and AC-05
EVIDENCE: `docs/specs/factory-workspace.md:89-93` permits manually seeded walkthroughs, while `conventions/frontend-testing.md:10-14,26-33,81-89` requires reproducible fixtures, automated Playwright journeys through the real application and a documented aggregate check. The current proof can pass without leaving a repeatable check for the shared filters or the decision flow.
PROPOSAL: Require an owned, repeatable fixture and an automated Playwright check of populated and empty views, filter persistence, and owner and viewer decision journeys against the real Factory API. Include the suite in the documented aggregate verification and CI path.

### R-2

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: `bun review-browser.ts` exercised the built target with a synthetic report in desktop Chromium and phone Firefox. Both showed the pending decision and queue hold while their finished parent was hidden. With Archived only selected and Hide finished cleared, Overview counted zero sessions while List showed one archived session.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: not met
EVIDENCE: The synthetic owner journey against the built target showed both exact replies in Chromium and Firefox, but offered no confirmation or verified destination per choice. The loopback API returned one approved navigation pairing for the whole question. `src/private-api.ts:33-50,165-181` keys that pairing by question ID and rejects a second pairing for the same question.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: not met
EVIDENCE: The built target offered no send or confirmation control in either browser. `bun review-api.ts` observed an HTTP 303 native chat redirect for the approved Codex action. The target exposes only `view`, `reports` and `open` in `src/private-api.ts:8`, with no claim, acknowledgement or delivery operation. The review made no live provider calls.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: not met
EVIDENCE: The synthetic Runs journey in Chromium and Firefox showed a shared note once, withheld mixed-scope text and retained the scoped delivery link. It rendered the oldest delivery before a newer delivery because `src/history.ts:11-20` groups rows after sorting them. It also omitted a valid HTTPS CI evidence link from the run row.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not met
EVIDENCE: `git ls-tree` at the target showed a check workflow and a local image build script, with no release workflow or adapter packaging path. The image build could not run because Podman was absent. The loopback API accepted a report that closed a decision, rejected an older sequence with HTTP 409, showed the expired report as stale and retained the delivery ID after reopening SQLite. With Factory stopped, the incumbent `hub prepare --fixture-seed` ran and the matched-store test reopened both exact Mac payloads with their original report and receipt bytes. `bun run check` passed type checking, ten Bun tests and the build. Both browser journeys failed on each engine at the Archive or queue-hold locator. The scratch run used an alternate loopback port and disabled Firefox’s subprocess sandbox for the synthetic fixtures.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history and prevent duplicate dispatch.
VERDICT: not verified
EVIDENCE: The loopback target returned HTTP 401 to an unauthenticated read and HTTP 403 to a foreign origin. The manual Fedora rehearsal in the Test Plan requires a released digest, independent tailnet clients and offline console access. The target provides a public-ledger staging recipe, and the review had no released artifact or Fedora console for the stable-hostname, failed-cutover or offline-restore checks.

FINDING: F-01
KIND: factual
SEVERITY: should-fix
WHERE: `covers` in `docs/specs/factory-workspace.md:7-18`
EVIDENCE: The feature omits `public/` from `covers`. `src/server.ts:89-93` serves the HTML and stylesheet from that directory, and `Containerfile:5,12` ships both in the image. Changes to those files can affect the reviewed interface while falling outside the feature’s covered paths.
PROPOSAL: Add `public/` to `covers` so changes to the shipped HTML and CSS are included in the feature’s review checks.

### R-3

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: `bun run check` passed the archived count regression in desktop Chromium and phone Firefox. In both browsers, a separate test against the built dashboard applied a search that excluded the finished parent. Overview's Needs you metric showed zero while the inbox badge showed one. Clicking the metric kept the search and hid the pending decision. The separate queue hold link cleared the search and showed the hold. A report refresh also moved keyboard focus from a still-visible session to the queue heading. Firefox required `MOZ_DISABLE_CONTENT_SANDBOX=1` after its content process crashed on startup.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: not met
EVIDENCE: The browser suite showed both exact replies and their separate owner-only handoff links. With two synthetic workstreams configured in the real server, the second stream's owner received HTTP 200 from its view API and HTTP 401 from the dashboard, which opened only the first stream. The first stream's owner received HTTP 401 for the configured sibling and HTTP 404 for an absent stream, disclosing which sibling existed. The owner journey stopped at handoff with no confirmation control.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: not met
EVIDENCE: The owner browser journey found zero Send controls. The running server returned HTTP 404 for a confirmation request, and the target's API exposes only `view`, `reports` and `open`. The approved handoffs exercised by the suite were redirects. No reply was delivered to either provider and no claim or recovery journal was exercised.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: not met
EVIDENCE: The browser suite found the exact CI run evidence link, and a loopback publication with declared mixed scope withheld the note and retained the delivery link. In both browsers, a separate Runs fixture placed a run at `00:00:00Z` ahead of a newer run at `00:00:00.500Z`. The same fixture showed that a legacy delivery with no note provenance sent its free prose in the API and displayed it in an expandable Runs row.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not met
EVIDENCE: `git ls-tree` showed one check workflow and a server image build script, with no release workflow or adapter packaging path. The image build stopped because Podman was unavailable. The loopback server accepted successive publications, returned HTTP 409 for a delayed sequence and for an older observation submitted under a higher sequence, and returned the original delivery ID and evidence URL. The Bun suite observed stale retained data. With Factory stopped, the incumbent `hub prepare --fixture-seed` returned a prepared report and the matched installation test reopened the `662582e1` and `a6886b6f` stores with their original reports and receipts.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history and prevent duplicate dispatch.
VERDICT: not verified
EVIDENCE: The loopback server returned HTTP 401 to an unauthenticated private read and HTTP 403 to a foreign origin. The manual Fedora proof in the Test Plan requires a released digest, independent tailnet clients and offline console access. Those were unavailable for the stable-hostname sign-in, failed cutover and offline restore checks.

### R-4

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: `bun run check` passed 14 Bun tests and four Playwright journeys. In a separate loopback check, desktop Chromium and phone Firefox both restored finished work on Board, then reset Hide finished when I opened Decisions through the sidebar. The pending decision and the hold assigned to its hidden parent were both visible. Firefox ran with `MOZ_DISABLE_CONTENT_SANDBOX=1`.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: not met
EVIDENCE: The built app showed both exact fixture replies and their separate owner-only handoff links. The owner had no confirmation control. In a separate three-workstream fixture, the picker listed only the two authorized workstreams and switched between them in both browsers. The unauthorized and nonexistent view routes returned identical HTTP 404 responses.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: not met
EVIDENCE: The owner journeys found zero Send or Confirm controls. The executed API tests returned HTTP 303 redirects for approved Claude and Codex handoffs. The target's API has no confirmation, adapter claim or acknowledgement route. No live provider delivery or recovery test ran.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: not met
EVIDENCE: A synthetic report published through `79c609b2` and reopened from the same SQLite store at the target still returned delivery prose without provenance. Both browsers put that prose in an expandable Runs row and omitted the evidence link for an archived session with a recorded GitHub issue. Fractional timestamps sorted correctly, and the two scoped workstream reads withheld their shared note while retaining their separate delivery links.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not met
EVIDENCE: `git ls-tree` showed one check workflow and a local image build script, with no release workflow or adapter packaging path. The image build stopped because Podman was unavailable. The loopback server accepted a report that closed a decision, retained the delivery ID and evidence, and returned HTTP 409 for a delayed replacement. The Bun suite verified stale reads. With Factory stopped, the incumbent `hub prepare --fixture-seed` succeeded and the matched installation test reopened the `662582e1` and `a6886b6f` stores with their original reports and receipts.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history and prevent duplicate dispatch.
VERDICT: not verified
EVIDENCE: The loopback server returned HTTP 401 to an unauthenticated private read and HTTP 403 to a foreign origin. The Fedora rehearsal requires the target image digest, independently allowed tailnet clients and offline console access. Those were unavailable for the stable-hostname sign-in, failed cutover and offline restore checks.

### R-5

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: `bun run check` passed 16 Bun tests and 10 Playwright journeys. A separate loopback fixture in desktop Chromium and phone Firefox restored finished work independently of archived work and found a decision and queue hold attached to a hidden parent. In both browsers, opening Decisions from the sidebar preserved Hide finished but reset Archive from All to Current and erased the search. Firefox ran with its content sandbox disabled for these synthetic fixtures.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: not met
EVIDENCE: The existing browser suite showed the choices and verified handoff labels. In a separate loopback fixture, Factory accepted an enrolled Codex pairing without the optional label. Both browsers displayed the exact reply and enabled Send reply, but the destination read `Codex · codex · Device One`. The confirmation omitted both the enrolled chat label and its thread ID. I canceled without sending.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: untested
EVIDENCE: `bun run check` exercised a synthetic waiting client, one-time claim and acknowledgement, and rejection of an older journal against the retained marker. The Playwright test polls and acknowledges the Factory API directly. The Bun test supplies an in-process transport to the waiting client. Both can pass if neither native provider delivers a reply or if a question closes after claim. The target has no executable check that establishes native acceptance or refusal in either provider.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: not met
EVIDENCE: The built app showed distinct run, delivery and archive rows. In a two-workstream fixture, Chromium and Firefox showed a single-workstream note once and retained the delivery evidence when a shared note was withheld. The same owner had access to both workstreams, but the Runs facet offered only the currently open workstream. Switching workstreams still withheld the shared note. The owner had no way to select both workstreams and see the shared note.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not met
EVIDENCE: The locally compiled server accepted successive reports with HTTP 201, closed the decision, rejected a delayed snapshot with 409 and an unknown protocol with 422, and reopened the stale SQLite report with the original delivery ID and evidence URL. With Factory stopped, incumbent `hub prepare --fixture-seed` succeeded and the matched installation test reopened the `662582e1` and `a6886b6f` stores with their original report and receipt bytes. `sh scripts/build-adapter.sh` produced a checksum-valid archive, but it also packaged identical adapter bytes from the target checkout while recording `27a581d8` as the source revision. `.github/workflows/release.yml:31-44` runs its checks before building the artifacts, then checks archive hashes and uploads the files. It does not execute or promote the staged artifacts. Podman was unavailable for the local OCI build.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history and prevent duplicate dispatch.
VERDICT: not verified
EVIDENCE: The loopback server returned HTTP 401 to an unauthenticated read and HTTP 403 to a foreign origin. The prescribed Fedora rehearsal needs the exact staged image, an independent tailnet client and offline console access. Those were unavailable, so I could not observe stable-hostname sign-in, failed cutover or offline restore.

FINDING: F-01
KIND: factual
SEVERITY: should-fix
WHERE: `covers` in `docs/specs/factory-workspace.md:7-18`
EVIDENCE: The target omits `.containerignore` and `docs/decision-adapter.md` from `covers`. The image build uses the former for its build context, and `scripts/build-adapter.sh:21` includes the latter in the shipped archive. Either file can change a deliverable without making the feature review stale.
PROPOSAL: Add both files to `covers` so changes to the image inputs and packaged adapter instructions trigger the feature's freshness checks.

### R-6

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: `bun run check` passed 16 Bun tests and 12 Playwright journeys, including filter persistence across sidebar navigation. In a separate fixture with one open decision in each of two authorized workstreams, both Needs you counts showed 1 and the inbox showed only the selected workstream's decision. The second decision appeared after switching workstreams. In Runs, searching `#45` hid the delivery whose recorded source was PR #45. Both results reproduced in desktop Chromium and phone Firefox. Firefox ran with its content sandbox disabled.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: not verified
EVIDENCE: In both browsers, a separate fixture displayed the recommendation and the exact reply and thread ID for each of two choices with unlabeled Codex destinations. Viewer, stale, malformed legacy and unverified cases showed no Reply controls. Requests for an unauthorized sibling and an absent workstream returned identical HTTP 404 responses. The suite exercised a synthetic Claude handoff. No verified disposable Claude Remote Control connection was available to run the conversation-switch check in the Test Plan.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: untested
EVIDENCE: The dispatch tests refused publisher confirmation, a second take, a take after the published question closed, and a journal older than its retained marker. The closure test changes the Factory report before the adapter takes the reply. The Codex rehearsal checks a tool reply and sibling refusal, but it does not close the native question between claim and provider acceptance. No adequate check for that race or equivalent native Claude delivery was present at the target. No live provider calls ran in this review.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: not met
EVIDENCE: Both browsers showed distinct row kinds and retained each side's evidence link when the shared note was withheld. After an authorized publication corrected the note while keeping the same observation ID and disclosure scope, both browsers displayed two expandable notes for that observation, one original and one corrected. `src/history.ts:20` includes the note text in its deduplication key. The Runs view also omitted the recorded device and history coverage from the fixture.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not met
EVIDENCE: The compiled server accepted successive reports with HTTP 201, closed the decision, rejected a delayed report with 409 and reopened the stale SQLite report with delivery `evidence-36` and its original PR URL. After rotating the authorized publication epoch and accepting its first report, `/history` omitted that retained delivery. With Factory stopped, `hub prepare --fixture-seed` succeeded and the matched installation test reopened the `662582e1` and `a6886b6f` stores with their original report and receipt bytes. The adapter archive passed its checksum and the build refused the previous SHA. The OCI build stopped because Podman was unavailable. Release promotion was not exercised.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history and prevent duplicate dispatch.
VERDICT: not verified
EVIDENCE: The compiled loopback server returned HTTP 401 to an unauthenticated private read and HTTP 403 to a foreign origin. The prescribed rehearsal requires the exact staged image, independent tailnet clients and Fedora console access. Those were unavailable, so the review could not observe a fresh sign-in at the stable hostname, a failed cutover or an offline restore.

### R-7

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: `bun run check` passed 18 Bun tests and 12 Playwright journeys after a local Firefox content sandbox workaround. In a separate loopback check, I enabled Hide finished in Runs and clicked Browse archived sessions. Both desktop Chromium and phone Firefox switched Archive to Archived and turned off the explicit Hide finished preference. `src/dashboard.ts:1375` changes both settings in the same action.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: not met
EVIDENCE: The browser suite showed the recorded choices, exact reply preview and scoped handoffs. In a separate fixture, an owner opened Decisions from an authorized workstream awaiting its first report. The badge showed two current decisions in sibling workstreams, but the inbox and both decision links were hidden in desktop Chromium and phone Firefox. `src/dashboard.ts:1521` hides the container holding the sibling links when the selected workstream has no report. The owner had to switch workstreams to reach the decisions.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: untested
EVIDENCE: The dispatch tests rejected publisher confirmation, a second take after restart, a journal behind its retained marker, and a take after the published question closed. The new `--close-before-take` mode in `scripts/rehearse-codex.ts` removes the question from the Factory report. The native wait stays open, so this check can pass even if the implementation fails to detect native closure between claim and provider acceptance. The target has no adequate check for that race or for real Claude delivery. No native provider calls ran in this review.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: not met
EVIDENCE: The browser suite showed distinct row kinds and preserved the selected delivery's evidence when the shared note was withheld. In a separate fixture, an authorized publication corrected a shared note while preserving its observation ID and disclosure scope. Both browsers showed the correction once until I searched for the older delivery's title. With both workstreams still selected, Runs restored the superseded note. `src/dashboard.ts:1301-1304` filters rows before `historyTimeline` selects the latest note.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not verified
EVIDENCE: The compiled loopback server accepted successive reports, removed a closed question, returned 409 for a delayed report and 422 for an unsupported schema, marked the report stale, and preserved the original delivery ID and evidence URL across an epoch rotation and restart. With Factory stopped, incumbent `hub prepare --fixture-seed` succeeded and the matched installation test reopened the `662582e1` and `a6886b6f` stores with their original report and receipt bytes. The exact adapter archive passed its checksum and runtime checks, and the builder refused the previous SHA. The OCI build stopped because Podman was unavailable. The release workflow and promotion of its staged artifacts were not exercised.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history and prevent duplicate dispatch.
VERDICT: not verified
EVIDENCE: The compiled loopback server returned 401 to an unauthenticated private read and 403 to a foreign origin. The local journal test refused a snapshot behind the retained claim marker. The prescribed deployment rehearsal requires the exact staged OCI image, an independent tailnet client and Fedora console access. Those were unavailable, so stable-hostname sign-in, failed cutover and offline console restore were not observed.

FINDING: F-01
KIND: factual
SEVERITY: should-fix
WHERE: Open decisions and exact replies, `src/delivery.ts:48-53`, `src/private-api.ts:294-298`
EVIDENCE: In a loopback fixture, an adapter took the confirmed reply, the producer closed the question, and the adapter then acknowledged the attempt. The acknowledgement returned HTTP 200 with state `accepted`, but the owner view returned an empty `delivery.statuses` array. The owner loses visibility of the receipt as soon as the question leaves the current report.
PROPOSAL: Keep claimed attempts and their eventual receipts visible to authorized owners after the source closes the question. Add a check that closes a question between take and acknowledgement.

### R-8

FINDING: F-01
KIND: factual
SEVERITY: should-fix
WHERE: Open decisions and exact replies, Repository and Fedora deployment, AC-02, AC-06, Test Plan AC-06
EVIDENCE: `docs/specs/factory-workspace.md:74,149-151,174` requires current workstream membership and an offline authenticated read after restoring a backup. The restore procedure verifies dispatch claims but gives no rule for recovering current membership or credential revocations. A formerly authorized user who still has tailnet access could regain access when the backup predates their removal. The allowed-login, denied-ingress and wrong-origin checks would all pass.
PROPOSAL: Require independently current access and revocation state before serving restored private data, or restrict access to a newly authorized recovery identity until that state is verified. In the console rehearsal, restore a backup taken before an access revocation and verify that the revoked identity cannot read the restored work.

FINDING: F-02
KIND: factual
SEVERITY: should-fix
WHERE: Open decisions and exact replies, AC-03, Test Plan AC-03
EVIDENCE: `docs/specs/factory-workspace.md:74-80,157,171` invalidates unclaimed work on revocation and rechecks authorization at claim. The conditional provider operation checks whether the native question remains open. If a device is revoked or the confirmed reply changes after claim but before the adapter takes the reply, the question can still be open. The proof names revocation and replacement without specifying that timing or when delivery becomes irrevocable.
PROPOSAL: Define the last point at which a revocation or material change must stop delivery and require the current grant and confirmation to be checked at that point. Pause a claimed attempt before reply release, revoke the binding or change the confirmed reply, and verify that the adapter receives no reply and the journal retains the outcome.

FINDING: F-03
KIND: factual
SEVERITY: should-fix
WHERE: Open decisions and exact replies, Repository and Fedora deployment, AC-03, AC-06, Test Plan AC-03 and AC-06
EVIDENCE: `docs/specs/factory-workspace.md:82,151,171,174` puts the claim journal and high-water mark outside the report snapshot and lists a verified journal manifest among the offline recovery items. It does not say how recovery distinguishes the latest claim position from a matching journal and manifest restored together from an older backup. `src/dispatch.ts:54-67` checks journal and marker equality. The rehearsal can retain the live marker and pass while a full volume restore accepts an old matching pair.
PROPOSAL: Identify an authoritative claim position that survives replacement of the journal and its backup, and require native reconciliation when that position is unavailable. Rehearse restoring a matching old journal and marker together after later claims, then verify that resends remain disabled.

FINDING: F-04
KIND: factual
SEVERITY: should-fix
WHERE: Open decisions and exact replies, AC-03, Test Plan AC-03
EVIDENCE: `docs/specs/factory-workspace.md:80-84,171` requires proof of exact native acceptance, but the proof does not specify which observation establishes that acceptance or native closure. `scripts/rehearse-codex.ts:86-90,126-127,145-160` can report success from a tool result, an adapter acknowledgement and a generated marker. Its closure mode changes the Factory report while the native wait remains open. Those signals do not establish that the owning client accepted the exact pending request or that native closure prevented delivery.
PROPOSAL: For each provider subtype, name the native observation that proves the enrolled request consumed the exact reply. In the negative case, close or replace the request in the owning client after claim while leaving the Factory report unchanged, then verify that neither the closed request nor its replacement receives the reply.

FINDING: F-05
KIND: factual
SEVERITY: should-fix
WHERE: Scope, Open decisions and exact replies, AC-02, AC-03, Test Plan AC-02 and AC-03
EVIDENCE: `docs/specs/factory-workspace.md:52,74-76` promises owner-managed publication grants, enrollment, and challenge-based binding approval. The tests at lines 170-171 start from configured identities or bindings and exercise their use. They can pass with the current operator-provisioned setup in `README.md:28-37`, even if the owner cannot enroll a device or an unauthorized caller can create a binding through the management API.
PROPOSAL: Prove the grant lifecycle through its supported API, from challenge issuance to owner approval, replacement and revocation. Verify that a viewer, publisher, and owner of a sibling workstream cannot approve a binding, and that an expired or reused challenge cannot establish one.

FINDING: F-06
KIND: factual
SEVERITY: should-fix
WHERE: Owner summary, Repository and Fedora deployment, AC-06, Test Plan AC-06, Implementation Phases
EVIDENCE: `docs/specs/factory-workspace.md:149-151,174,181-182` requires a separate HTTPS ingress host to forward over Tailscale to Fedora. The checked-in staging unit publishes only on Fedora loopback in `deploy/factory-stage.container:6-9`. `deploy/README.md:3-9` offers a separate staging endpoint but does not define the Fedora-side path for the remote ingress host. A local staging pass leaves the intended cutover path unproved.
PROPOSAL: Specify how the separate ingress reaches the Fedora listener and which identities may reach that upstream. Rehearse the same forwarding path before cutover, including a direct upstream request from a tailnet client that lacks access.

FINDING: F-07
KIND: factual
SEVERITY: should-fix
WHERE: Scope, Open decisions and exact replies, History that can be read at a glance, Repository and Fedora deployment, AC-04, AC-05, Test Plan AC-04 and AC-05
EVIDENCE: `docs/specs/factory-workspace.md:52,78,139-145,172-173` promises retained history with original IDs and evidence and preserves previous epochs. It leaves undefined what a newer partial report may remove within the same epoch. In an in-memory run against the reviewed API, a partial report carrying delivery `old` returned HTTP 201. A second partial report in the same epoch omitted it and returned HTTP 201. `/history` then returned no deliveries. `src/store.ts:13-17,26-31` retains one report per epoch. A rebuild from the latest snapshot alone can agree with its input after that history has disappeared.
PROPOSAL: Specify how partial reports, authoritative removals and corrections affect retained history. Publish a same-epoch partial update that omits an earlier row and verify the resulting history and original evidence after restart.

FINDING: F-08
KIND: factual
SEVERITY: should-fix
WHERE: Owner summary, Repository and Fedora deployment, AC-05, AC-06, Test Plan AC-05 and AC-06
EVIDENCE: `docs/specs/factory-workspace.md:147,173-174` requires verification on staged artifacts before publication, but AC-06 calls for a released build at staging. AC-05 then names the checkout-based `bun run check` without a check of the published assets. `playwright.config.ts:12` builds and launches the checkout, and `scripts/promote-candidate.sh:22-49` checks the supplied archives against their accompanying checksums without comparing them with a digest recorded by the rehearsal. The proof can pass for one build and leave another build eligible for promotion.
PROPOSAL: Name the unpublished candidate as the rehearsal input and make promotion require its recorded image digest and adapter checksum. Exercise promotion and compare the resulting registry manifest and release asset with those independently verified values.

FINDING: F-09
KIND: factual
SEVERITY: should-fix
WHERE: Decisions proposal: prior rulings and evidence, AC-07, Test Plan AC-07
EVIDENCE: `docs/specs/factory-workspace.md:90-94,175` allows a validated direct reference as an alternative to matching the subject, decision key and scope. It allows publishers to attach references but leaves open what proves that a direct reference expresses the owner's intent for this decision. The proposed tests can pass when keyed matching rejects an unrelated ruling but a publisher-supplied direct reference to the same ruling causes it to appear as Current.
PROPOSAL: Require direct references to carry authorized evidence of applicability to the specific question or hold, including any revision constraint. Add a negative case with a genuine owner ruling attached by a publisher to a different decision, and verify that it cannot appear as Current.

FINDING: F-10
KIND: factual
SEVERITY: should-fix
WHERE: Canvas: follow a blocker to its source, Owner walkthrough using the #318 work item, AC-08, Test Plan AC-08
EVIDENCE: `docs/specs/factory-workspace.md:104,131-135,176` uses the PR #340 merge to show that the integration prerequisite for the #318 proposal at `90e3aa78` is satisfied. The owner comment instructs the author to use PR #340 as the integration base after it lands and discusses draft `b0e69713`. The merge establishes that the base is available. The cited ledger establishes the later acceptance hold but does not establish that the exact proposal was integrated on that base. [Owner comment](https://github.com/michielvha/vh-adlc/issues/318#issuecomment-7759203384) · [PR #340 merge](https://github.com/michielvha/vh-adlc/commit/bb2dae17) · [Workstream ledger](https://github.com/michielvha/vh-adlc/issues/179#open-decisions)
PROPOSAL: Test the merge as evidence that the base is available and use separate evidence before showing integration as satisfied for `90e3aa78`. If that evidence is unavailable, keep the integration state unverified in the walkthrough.

FINDING: F-11
KIND: factual
SEVERITY: should-fix
WHERE: Filters across views, Canvas: follow a blocker to its source, AC-08, AC-09, Test Plan AC-08 and AC-09
EVIDENCE: `docs/specs/factory-workspace.md:64,106-108,176-177` applies shared filters to Canvas, searches the entire authorized workstream and promises that selecting a result loads its neighborhood. It leaves the outcome undefined when a search result is hidden by the active filters. The large-graph proof also measures counts and readability without requiring the user to reach a dependency beyond the mounting cap. An implementation can pass by truncating the graph and leaving a real blocker unreachable.
PROPOSAL: Define how selecting an authorized search result interacts with an active filter. Put the required dependency beyond the initial page and mounting cap in the browser fixture, then prove a keyboard user can reach its evidence and return to the original selection within the budgets.

FINDING: F-12
KIND: factual
SEVERITY: should-fix
WHERE: Open decisions and exact replies, AC-05, Test Plan AC-05
EVIDENCE: `docs/specs/factory-workspace.md:76-78,173` promises the prior receipt for a byte-exact replay and refuses expired live observations, but the test only names a delayed earlier snapshot. In an in-memory run against the reviewed API, the original publication returned HTTP 201 and a byte-exact retry after expiry returned HTTP 422 for `observedAt`. `src/private-api.ts:316-324` checks freshness before the receipt lookup. The written proof can pass while a producer that lost the original response cannot recover its receipt.
PROPOSAL: Specify that an authenticated byte-exact replay in the current epoch returns its prior receipt without refreshing the snapshot, including after expiry. Test that case alongside a new expired report and a conflicting replay.

### R-9

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: `bun run check` passed 24 Bun tests and 20 Playwright journeys from a temporary copy of the target, with `MOZ_DISABLE_CONTENT_SANDBOX=1` for the local Firefox run. In a separate browser probe, searching for `#318` returned the linked open decision in Canvas but omitted it on Board in both browsers. `src/dashboard.ts:1404` omits the decision's issue reference from Board search.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: not verified
EVIDENCE: The target's browser and API checks showed authorized sibling decisions, choice-specific handoffs and an exact enrolled reply preview. A separate private API probe offered Send only for the fresh, enrolled choice. Stale, malformed, unverified and viewer cases had no offer. The prescribed conversation-switch check needs a verified disposable Claude Remote Control connection, which was unavailable in this review.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: untested
EVIDENCE: The target's dispatch and browser tests passed with synthetic adapters. They exercised exact waiting-tool delivery, duplicate rejection and a journal restored behind its retained marker. `scripts/rehearse-codex.ts` can close the question in Factory's report while the native wait remains open. That check would miss native closure between claim and acceptance. No adequate check for that race or equivalent real Claude delivery was present.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: met
EVIDENCE: The target's browser and store tests passed for separate rows and scoped history. A loopback publication corrected a shared note. Desktop Chromium and phone Firefox showed the correction once even when search matched only the older delivery. Selecting either workstream alone withheld the shared note and preserved that workstream's evidence link. The store tests also verified that withheld notes stayed out of the API response.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not verified
EVIDENCE: The target's API and store tests passed for successive publications, delayed replacement rejection, staleness and retained history across epochs. `scripts/build-adapter.sh` built the exact checkout's adapter archive. Its checksum and revision matched, and the extracted program printed the expected usage. `scripts/build-candidate.sh` stopped at `podman: command not found`. The OCI smoke check, release promotion and matched Mac store checks were not exercised.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history, enforce current access and prevent duplicate dispatch.
VERDICT: untested
EVIDENCE: The target's local tests verified membership-scoped reads and rejection of an old journal paired with the current marker. `deploy/README.md` describes staging and image rollback. I found no exercised restore check that would fail if an offline restore reopened private reads with access state from before a revocation. Stable-hostname login and failed cutover were also unobserved.

CRITERION: AC-07 Before choosing a reply, an owner can read a verified applicable prior decision and its exact evidence from a question or hold. Current, superseded, conflicting, unresolved and stale records are distinguishable. Workstream access protects records, excerpts, links, metadata and indirect discovery. Reading or changing evidence grants no reply authority.
VERDICT: not met
EVIDENCE: The target's binding-expiry test passed. In a separate browser probe, a verified prior decision showed its exact evidence link. When the following `/view` refresh returned 503, both browsers marked the report Stale while the prior ruling still read Current. The failure path at `src/dashboard.ts:1579` updates report status without refreshing the ruling badge.

CRITERION: AC-08 Desktop and narrow Canvas users can find a work item, identify its blockers, follow a labelled dependency and read its source with a synchronized selection in Graph, List and inspector. Keyboard-only operation reaches the same evidence and controls as pointer operation. Only authorized, evidenced nodes and relationships appear.
VERDICT: not met
EVIDENCE: The target's inspector and keyboard journeys passed. In a separate cycle fixture, clicking a visible dependency between two neighboring items highlighted the edge in desktop Chromium and phone Firefox, but the inspector showed no dependency source. `src/canvas.ts:100` looks for the selected edge only among relationships of the focused node.

CRITERION: AC-09 Initial Canvas neighborhoods and expansions stay within the mounting budgets. An unchanged node keeps its position across selection and ordinary refresh. Labels and direction remain readable for the representative path, high fan-out and cycle fixtures. In production builds at the stated budgets, selecting a shown node or toggling Graph/List updates the inspector within 100 ms p95 on the desktop reference and 200 ms p95 on the narrow reference. A same-origin expansion of data already received paints within 300 ms p95 on both.
VERDICT: not met
EVIDENCE: In the target bundle on both browsers, focusing prerequisite 92 moved the still-mounted #318 node from SVG position `(355, 58)` to `(705, 58)`. The cycle fixture also placed both dependency labels at identical coordinates and drew both arrows along the same line. The full production p95 checks were not run.

### R-10

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: On `bf5b5db3`, the checked-in filter and inbox journeys passed in desktop Chromium and phone Firefox. In a separate check against the built app, I selected Archive All, showed finished work and searched for `example/work#41`. Canvas found Archived worker. Board, List and Runs returned no matching row in either browser. Firefox required launch overrides for the local fixture after its process sandbox failed to initialize.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: untested
EVIDENCE: On `bf5b5db3`, the browser confirmation journey showed the exact fixture reply, device and Codex session before confirmation. The browser and store tests passed their viewer, stale report and sibling membership checks. The suite does not exercise a malformed legacy decision with an otherwise eligible send binding. The Claude connection check uses a fixture URL and does not exercise switching the active conversation.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: untested
EVIDENCE: On `bf5b5db3`, `bun test tests/dispatch.test.ts` passed the fixture gate, closed report question, replay and journal restart checks. The closure check removes a question from the Factory report. The Codex rehearsal also simulates closure through report publication, so it cannot establish refusal after a native question closes independently. I observed no staged native delivery for either provider and found no adequate check for that independent closure or for restoring a previously unconfirmed reply alongside its old report.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: met
EVIDENCE: On `bf5b5db3`, the history and store tests passed, including chronology, corrected notes and withheld excerpts in the API. Chromium and Firefox showed distinct run, delivery and archived session rows with source links. The browser suite showed one shared note with both workstreams selected and preserved the Mac source when Fedora was filtered out. A separate Chromium check selected Fedora alone and observed the Fedora source link with the shared note absent.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not verified
EVIDENCE: From a clean scratch checkout of `bf5b5db3`, `scripts/build-adapter.sh` produced an archive whose SHA-256 and embedded revision I verified. The store and browser checks exercised successive publications, rejection of older reports, staleness and retained history. `scripts/build-candidate.sh` stopped because Podman was unavailable. I did not observe the staged OCI smoke check, a comparison with the original retained dataset, or the incumbent workflow and matched Mac stores with Factory stopped.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history, enforce current access and prevent duplicate dispatch.
VERDICT: not verified
EVIDENCE: On `bf5b5db3`, the local membership and journal restart checks passed. The review had no staged Fedora image, independent tailnet client or offline recovery materials with which to execute the Test Plan's service restart, stable hostname, failed cutover and console restore checks.

CRITERION: AC-07 Before choosing a reply, an owner can read a verified applicable prior decision and its exact evidence from a question or hold. Current, superseded, conflicting, unresolved and stale records are distinguishable. Workstream access protects records, excerpts, links, metadata and indirect discovery. Reading or changing evidence grants no reply authority.
VERDICT: not met
EVIDENCE: On `bf5b5db3`, both browser projects passed the 503 test that injects a Current badge. I repeated the outage using the fixture's real related ruling, without replacing the API data. Both browsers retained the source and reported a stale snapshot, but the ruling still read `Related context · applicability unverified` with no last-checked marker. `src/dashboard.ts:1519` updates only badges marked `data-current-ruling`, leaving the retained related observation indistinguishable from its fresh state.

CRITERION: AC-08 Desktop and narrow Canvas users can find a work item, identify its blockers, follow a labelled dependency and read its source with a synchronized selection in Graph, List and inspector. Keyboard-only operation reaches the same evidence and controls as pointer operation. Only authorized, evidenced nodes and relationships appear.
VERDICT: not met
EVIDENCE: On `bf5b5db3`, the checked-in dependency and beyond-cap keyboard journeys passed. In both browsers, with Cycle partner selected, activating the neighboring Scratch placement membership edge displayed `Scratch placement · Belongs to Scratch placement` and linked to issue #319, the selected Cycle partner's source. The same edge had no action in List. On narrow Firefox, closing Details opened from a List row by keyboard returned focus to the separate Details button while the opener row remained present.

CRITERION: AC-09 Initial Canvas neighborhoods and expansions stay within the mounting budgets. An unchanged node keeps its position across selection and ordinary refresh. Labels and direction remain readable for the representative path, high fan-out and cycle fixtures. In production builds at the stated budgets, selecting a shown node or toggling Graph/List updates the inspector within 100 ms p95 on the desktop reference and 200 ms p95 on the narrow reference. A same-origin expansion of data already received paints within 300 ms p95 on both.
VERDICT: not met
EVIDENCE: On `bf5b5db3`, the built high fan-out fixture mounted 30 nodes and 30 edges initially and 80 nodes and 80 edges after expansion. At the initial cap, Fit made the relationship labels roughly 2.4 CSS pixels high in Chromium and 4.9 in Firefox. At 80 nodes, Chromium Fit reduced them to about 1.1 CSS pixels and the labels were unreadable. The checked-in selection coordinate checks passed. I did not measure the full 160-edge case or the required latency distributions.

### R-11

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: `bun run check` and an independent Playwright probe at the target commit. The archive, finished-work and Needs you tests passed. In both 1280-pixel Chromium and 390-pixel Firefox, a published run linked to issue 318 appeared in Canvas when searched by title. The query `example/work#318` found that run in Runs and omitted it from Canvas. Runs indexes `run.workItem` at `src/dashboard.ts:1280`. The Canvas run projection at `src/canvas-projection.ts:73` uses it for the relationship but leaves it out of the node's search fields.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: met
EVIDENCE: `bun run check` and an independent private API fixture at the target commit. The browser suite showed both choices and destinations, found authorized sibling decisions from an empty workstream, and opened confirmation with the exact reply and destination. The API probe observed no offer before device liveness, a 403 for viewer confirmation, a 422 for a missing binding, and 409 responses for an incomplete reply declaration and an expired confirmation. The scoped read tests withheld sibling records and links. These checks used synthetic accounts and a local recording adapter.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: untested
EVIDENCE: `bun run check` at the target commit passed the recording-adapter and journal checks. The provider-named cases in `tests/dispatch.test.ts` use a local transport that calls the API handler directly. `scripts/rehearse-codex.ts` provides a native Codex rehearsal, which was not run here. I found no adequate check for real Claude delivery or for restoring a stale backup and verifying that accepted and unconfirmed replies stay ineligible after reconnection.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: met
EVIDENCE: `bun run check` at the target commit. The Playwright Runs checks exercised a reported run, a separate delivery and an archived session with their original evidence links. The shared note appeared once with both workstreams selected and was withheld when one was excluded, while the remaining delivery link stayed visible. The store tests confirmed that a scoped API response preserves the permitted link and omits the mixed-scope note and sibling name. The history tests checked chronological ordering and note corrections.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not verified
EVIDENCE: `bun run check` passed against the built app at the target commit. `scripts/build-adapter.sh` produced the exact-revision archive in a clean scratch clone and its SHA-256 verified. `scripts/build-candidate.sh` stopped with `podman: command not found`. The release image smoke check and staged artifact comparison could not run here. The incumbent vh-adlc workflow and matched Mac stores were outside the supplied fixture.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history, enforce current access and prevent duplicate dispatch.
VERDICT: untested
EVIDENCE: `bun run check` at the target commit passed local access and journal checks. `deploy/README.md` describes staging restart and restoring the previous image selection. I found no executable rehearsal or complete procedure for restoring a pre-revocation backup, reopening private reads using current access state, and checking for duplicate dispatch. The Fedora service, independent tailnet client and offline recovery material were unavailable in this review.

CRITERION: AC-07 Before choosing a reply, an owner can read a verified applicable prior decision and its exact evidence from a question or hold. Current, superseded, conflicting, unresolved and stale records are distinguishable. Workstream access protects records, excerpts, links, metadata and indirect discovery. Reading or changing evidence grants no reply authority.
VERDICT: not met
EVIDENCE: `bun run check` and an independent private API probe at the target commit. The browser tests passed the stale badge transition on a simulated 503. In the API probe, an exact applicable ruling appeared as Current when its source was scoped to the opened workstream. When the operator approved that source for two workstreams, the owner with membership in both received an empty evidence list, just like the viewer with membership in only one. `src/context.ts:126` rejects every multiple-workstream source before it can account for the reader's memberships.

CRITERION: AC-08 Desktop and narrow Canvas users can find a work item, identify its blockers, follow a labelled dependency and read its source with a synchronized selection in Graph, List and inspector. Keyboard-only operation reaches the same evidence and controls as pointer operation. Only authorized, evidenced nodes and relationships appear.
VERDICT: not met
EVIDENCE: `bun run check` and an independent keyboard probe at the target commit. The shipped test restored focus after opening a narrow drawer from a List node. In 390-pixel Firefox and Chromium, opening the same drawer with Enter from a neighboring relationship row and then closing it moved focus to Details. `src/canvas.ts:319` passes the generic Details button as the opener for relationship rows. The qualified search probe also showed that Canvas omits a run linked to the queried issue even though it can find the run by title.

CRITERION: AC-09 Initial Canvas neighborhoods and expansions stay within the mounting budgets. An unchanged node keeps its position across selection and ordinary refresh. Labels and direction remain readable for the representative path, high fan-out and cycle fixtures. In production builds at the stated budgets, selecting a shown node or toggling Graph/List updates the inspector within 100 ms p95 on the desktop reference and 200 ms p95 on the narrow reference. A same-origin expansion of data already received paints within 300 ms p95 on both.
VERDICT: not met
EVIDENCE: Independent Playwright measurements and screenshot inspection of the production bundle at the target commit. The high fan-out fixture reached 80 nodes and 80 edges. Selection, Graph/List and expansion p95s were 32.5, 31.6 and 23.4 ms in desktop Chromium, 11, 13 and 14 ms in narrow Firefox, and 42.1, 27.1 and 33.5 ms in narrow Chromium at 4× CPU throttling. At 100% zoom, later-drawn dependency strokes crossed and obscured earlier labels. At Fit, the fixture rendered at 17% with labels hidden and the paths bunched into one band. The benchmark did not reach 160 mounted edges. Firefox ran with its browser subprocess sandboxes disabled for the isolated loopback fixture after the default launch failed.

### R-12

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: `bun run check` passed type checking, the production build and 29 Bun tests. The browser rerun passed 29 journeys with the desktop-only camera case skipped in Firefox. The default Firefox process crashed before reaching the app, so the isolated loopback rerun used disabled Firefox subprocess sandboxes. The finished-work, archive and Needs you journeys passed, and a linked run was searchable by qualified issue in both Runs and Canvas. An independent Playwright probe in desktop Chromium and narrow Firefox showed that a search excluded an ordinary queue item from Board while the same item remained visible under Overview's Next steps. `src/dashboard.ts:1234,1524` supplies the unfiltered queue to that section.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: met
EVIDENCE: The built-app journeys showed both choices, the recommendation, the exact reply and destination in confirmation, and authorized sibling decisions when the selected workstream had no report. An independent private API fixture observed no offer before adapter liveness, 403 for viewer confirmation, 422 for an unknown binding and 409 for stale confirmation and an incomplete reply declaration. Unauthorized and absent sibling reads returned identical 404 responses. The checks used synthetic accounts and a local recording adapter.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: untested
EVIDENCE: `bun test tests/dispatch.test.ts` and the built-app recording adapter journeys exercised exact gate matching, closure before take, single take, late acknowledgement and rejection of an older journal. The provider-named cases use synthetic conversations. I found a native Codex rehearsal but no equivalent real Claude check or adequate test that restores a report backup predating both an accepted and an unconfirmed reply and then reconnects the adapters.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: not met
EVIDENCE: The built-app journeys distinguished all three row kinds and showed a shared note once with both workstreams selected. In an independent Playwright probe, I revoked sibling membership while Runs was open. The next history request returned 404, but the sibling delivery and expanded shared note stayed visible. A fresh request for the remaining workstream returned its own evidence link and omitted the note. `src/dashboard.ts:1274` leaves the cached combined history in place when the refresh is denied.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not verified
EVIDENCE: The exact-commit build, ingestion, delayed-report refusal and retained-history checks ran locally. In a clean scratch checkout, `sh scripts/build-adapter.sh` produced the exact-revision archive and its SHA-256 verified. `sh scripts/build-candidate.sh` stopped with `podman: command not found`, leaving the OCI artifact and release smoke check unverified. With the Factory test server stopped, 66 incumbent CLI, preparation and store tests passed at export commit `662582e169af8626ac07803c72b9851fbccc48e5`. The matched candidate and predecessor Mac installations and their retained stores were unavailable.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history, enforce current access and prevent duplicate dispatch.
VERDICT: untested
EVIDENCE: The local private API and dispatch journal checks passed, including denial of a sibling read and rejection of an older journal. The Fedora staging guide describes restart and restoring the previous image selection. I found no adequate rehearsal for restoring a backup taken before an access revocation, reopening normal private reads under current membership and checking that no reply can replay. The stable hostname, independent tailnet client and offline console materials were unavailable.

CRITERION: AC-07 Before choosing a reply, an owner can read a verified applicable prior decision and its exact evidence from a question or hold. Current, superseded, conflicting, unresolved and stale records are distinguishable. Workstream access protects records, excerpts, links, metadata and indirect discovery. Reading or changing evidence grants no reply authority.
VERDICT: not met
EVIDENCE: The exact-revision, mixed-membership and stale-evidence checks passed. In an independent private API and browser probe, an owner with both memberships opened a hold's Current ruling in the Overview dialog. After sibling membership was revoked, the refreshed API returned zero evidence rows and the inbox showed no applicable decision. The open dialog still displayed the mixed-scope excerpt and source link. `src/dashboard.ts:1389-1394,1599-1609` renders the dialog from the opening snapshot and leaves it open when a successful refresh narrows access.

CRITERION: AC-08 Desktop and narrow Canvas users can find a work item, identify its blockers, follow a labelled dependency and read its source with a synchronized selection in Graph, List and inspector. Keyboard-only operation reaches the same evidence and controls as pointer operation. Only authorized, evidenced nodes and relationships appear.
VERDICT: not met
EVIDENCE: The built-app dependency and keyboard pagination journeys passed, including return to the narrow List relationship opener. An independent Playwright probe focused a Graph node and republished the same node ID with a changed title. The node kept its coordinates and lost keyboard focus in both browsers. On narrow Firefox, opening a search result from List selected the correct row, but closing the drawer sent focus to Details after the search opener disappeared. The selected List row was still available. No screen-reader run was performed.

CRITERION: AC-09 Initial Canvas neighborhoods and expansions stay within the mounting budgets. An unchanged node keeps its position across selection and ordinary refresh. Labels and direction remain readable for the representative path, high fan-out and cycle fixtures. In production builds at the stated budgets, selecting a shown node or toggling Graph/List updates the inspector within 100 ms p95 on the desktop reference and 200 ms p95 on the narrow reference. A same-origin expansion of data already received paints within 300 ms p95 on both.
VERDICT: not met
EVIDENCE: An independent Playwright benchmark on the production bundle reached 80 nodes and 160 edges from a 30-node neighborhood. Over 30 warmed keyboard inputs per interaction, selection, Graph/List and expansion p95s were 31.8, 29.7 and 30.5 ms in 1280-pixel Chromium, 38.0, 22.0 and 33.0 ms in 390-pixel Firefox, and 72.6, 57.9 and 40.8 ms in 390-pixel Chromium with fourfold CPU throttling. The tracked coordinates held across selection, expansion and a report refresh. At 100% on the dense fixture, several crossing paths were hard to associate with their labels. At Fit, both reference viewports hid every edge label and the paths converged around the hubs. List and inspector evidence remained available.

### R-13

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: The built-app Playwright cases passed the finished, archive and Needs you journeys in desktop Chromium and narrow Firefox. In a separate probe, I published an ordinary queue item assigned to an active session. Searching for the item's exact title found it in Canvas and returned no matching item on Board in both browsers. `src/dashboard.ts:1301` excludes assigned queue items from Board even when the shared filter matches them. The Firefox run used a disposable loopback fixture with subprocess sandboxes disabled after the default launch failed.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: met
EVIDENCE: The built-app Playwright cases showed both choices, the recommendation, each destination and the exact confirmation text. The inbox also showed authorized sibling decisions when the selected stream had no report. Private API checks returned 403 for viewer confirmation, 422 for a missing binding and 409 for stale confirmation. An incomplete reply produced no offers even with matching pairings. Unauthorized and absent sibling reads returned the same response, and scoped history and attention omitted sibling content. The checks used synthetic accounts, a local recording adapter and a fixture Claude handoff URL.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: untested
EVIDENCE: `bun test tests/dispatch.test.ts` passed the synthetic exact-gate, sibling isolation, closure-before-take and journal recovery checks. The browser receipt cases also used a recording adapter. The tree has a native Codex rehearsal. I found no equivalent native Claude rehearsal or end-to-end check that restores a backup predating both an accepted and an unconfirmed reply and then reconnects the adapters.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: not met
EVIDENCE: The built-app checks distinguished all three row kinds and showed the shared note once. Selecting either workstream alone retained its delivery source and withheld the note. In both browsers, a run with a valid `workItem` issue URL and no separate run URL was searchable in Runs, but its row showed no source link. `src/dashboard.ts:1426` uses the issue for search and omits it from the evidence rendered at `src/dashboard.ts:1460`.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not verified
EVIDENCE: The authorized ingestion, older replacement refusal, stale report and retained history checks passed locally. `sh scripts/build-adapter.sh` built the exact-commit archive in a clean scratch checkout, and its SHA-256 verified. `sh scripts/build-candidate.sh` stopped at `podman: command not found`, so the OCI archive and release smoke check could not run. With Factory stopped, 66 incumbent CLI, preparation and store tests passed at export commit `662582e169af8626ac07803c72b9851fbccc48e5`. The matched Mac installations and their retained stores were unavailable.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history, enforce current access and prevent duplicate dispatch.
VERDICT: untested
EVIDENCE: The local private API and journal checks passed, including denial of sibling reads and refusal of an older journal. `deploy/README.md` describes a staging restart and restoring the previous image selection. I found no adequate procedure that restores a backup taken before an access revocation, resumes private reads under current membership, and verifies that a reply cannot replay. The stable-hostname and offline Fedora paths were unexercised.

CRITERION: AC-07 Before choosing a reply, an owner can read a verified applicable prior decision and its exact evidence from a question or hold. Current, superseded, conflicting, unresolved and stale records are distinguishable. Workstream access protects records, excerpts, links, metadata and indirect discovery. Reading or changing evidence grants no reply authority.
VERDICT: not met
EVIDENCE: The exact-revision, scoped evidence, stale source and open hold refresh checks passed. In a separate private API probe, one checked issue comment produced `current` for both the question and hold. Loading the same ruling and observation again under a second inventory ID, with identical subject, decision key, revision, URL, digest, scope and excerpt, produced two `conflict` rows in both views. `src/context.ts:140` through `src/context.ts:178` treats the duplicate observation as a competing ruling.

CRITERION: AC-08 Desktop and narrow Canvas users can find a work item, identify its blockers, follow a labelled dependency and read its source with a synchronized selection in Graph, List and inspector. Keyboard-only operation reaches the same evidence and controls as pointer operation. Only authorized, evidenced nodes and relationships appear.
VERDICT: not met
EVIDENCE: The built-app dependency and keyboard pagination cases passed, as did the Graph refresh and narrow drawer focus fixes. In a separate probe, I focused a Canvas List row and republished the same selected work item with a changed title. Both Chromium and Firefox moved focus to the Canvas navigation link even though the same row remained selected and visible. `src/canvas.ts:371` rebuilds the list before capturing focus. The probe used keyboard interaction and did not include a screen reader.

CRITERION: AC-09 Initial Canvas neighborhoods and expansions stay within the mounting budgets. An unchanged node keeps its position across selection and ordinary refresh. Labels and direction remain readable for the representative path, high fan-out and cycle fixtures. In production builds at the stated budgets, selecting a shown node or toggling Graph/List updates the inspector within 100 ms p95 on the desktop reference and 200 ms p95 on the narrow reference. A same-origin expansion of data already received paints within 300 ms p95 on both.
VERDICT: not met
EVIDENCE: A synthetic high fan-out fixture with a reciprocal cycle grew from 30 nodes and 57 edges to 80 nodes and 157 edges. The tracked node kept its coordinates across expansion and refresh. Over 30 warmed keyboard inputs per interaction, p95 selection, Graph/List and expansion times were 27.0, 29.6 and 32.2 ms in 1280-pixel Chromium, 21.0, 10.0 and 14.0 ms in 390-pixel Firefox, and 59.2, 38.5 and 29.2 ms in 390-pixel Chromium at 4× CPU throttling. At 100% in both reference viewports, repeated labels and crossing paths made it hard to tell which arrow a label described near the cycle. Fit hid all dependency labels. The isolated path and List still exposed the evidence.

### R-14

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: The finished-work, archive, assigned-issue and Needs you browser checks passed at the target commit. An independent probe in desktop Chromium and narrow Firefox focused an assigned Board item and published an updated report through the private API. The item remained visible, but keyboard focus moved to the Board navigation link in both browsers. `src/dashboard.ts:1363` rebuilds the Board without preserving the focused item, contrary to the refresh requirement.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: met
EVIDENCE: The built-app journeys passed in both browsers. An independent private API probe observed zero offers before adapter liveness, HTTP 403 for viewer confirmation, 422 for an unknown binding, and 409 for stale and incomplete reply declarations. Unauthorized and absent sibling reads returned identical 404 responses. The checks used synthetic accounts and a recording adapter.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: untested
EVIDENCE: `bun test tests/dispatch.test.ts` passed the synthetic exact-gate, sibling isolation, closure-before-take and journal recovery checks. The browser receipt journeys passed using a recording adapter. The tree contains a Codex rehearsal but lacks an adequate native Claude delivery check and an end-to-end backup restoration check covering both accepted and unconfirmed replies.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: not met
EVIDENCE: Both browser projects passed the Runs checks, including the new work-item-only link case. Independent probes verified that selecting either workstream alone retained its delivery link and withheld the shared note. Publishing a run with both a valid work-item URL and an independent CI evidence URL produced a row containing only the CI link in both browsers. `src/dashboard.ts:1427` chooses one URL, leaving the known work item inaccessible from the row.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not met
EVIDENCE: An independent private API probe published a complete report containing a delivery and verified its ID and source through History. A subsequent authorized partial report omitted the delivery. Publication returned 201, and History returned an empty delivery collection. `src/store.ts:30` overwrites the retained report within the publication epoch. The exact-commit adapter archive built and its checksum verified. The OCI build stopped because Podman was unavailable. With the Factory test server stopped, 66 incumbent CLI, preparation and store tests passed at export commit `662582e169af8626ac07803c72b9851fbccc48e5`. The matched Mac installations and their retained stores were unavailable.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history, enforce current access and prevent duplicate dispatch.
VERDICT: untested
EVIDENCE: The local access and dispatch journal checks passed, including denial of unauthorized reads and refusal of an older journal. `deploy/README.md` describes staging and image rollback. I found no adequate recovery procedure that restores a pre-revocation backup, verifies current membership before reopening private reads and checks reply replay after adapter reconnection. The independent Fedora and tailnet paths were unexercised.

CRITERION: AC-07 Before choosing a reply, an owner can read a verified applicable prior decision and its exact evidence from a question or hold. Current, superseded, conflicting, unresolved and stale records are distinguishable. Workstream access protects records, excerpts, links, metadata and indirect discovery. Reading or changing evidence grants no reply authority.
VERDICT: not met
EVIDENCE: The new duplicate-observation and replacement-alias tests passed. An independent private API probe replayed the same ruling with an identical workstream, source URL, digest, decision key and revision, using a longer excerpt from the same source. Both the question and hold returned two conflicting records. `src/context.ts:145` includes excerpt text in the observation identity, contrary to the specified deduplication by workstream, source identity and digest.

CRITERION: AC-08 Desktop and narrow Canvas users can find a work item, identify its blockers, follow a labelled dependency and read its source with a synchronized selection in Graph, List and inspector. Keyboard-only operation reaches the same evidence and controls as pointer operation. Only authorized, evidenced nodes and relationships appear.
VERDICT: not met
EVIDENCE: The dependency, keyboard pagination, Graph and List refresh, and drawer focus regression checks passed. In narrow Firefox, an independent keyboard probe activated the new relationship caption, opened its evidence and closed the inspector. Focus returned to Details instead of the still-visible caption that opened it. `src/canvas.ts:567` only looks for a relationship opener inside List.

CRITERION: AC-09 Initial Canvas neighborhoods and expansions stay within the mounting budgets. An unchanged node keeps its position across selection and ordinary refresh. Labels and direction remain readable for the representative path, high fan-out and cycle fixtures. In production builds at the stated budgets, selecting a shown node or toggling Graph/List updates the inspector within 100 ms p95 on the desktop reference and 200 ms p95 on the narrow reference. A same-origin expansion of data already received paints within 300 ms p95 on both.
VERDICT: met
EVIDENCE: Independent Playwright probes of the production bundle mounted 30 nodes and 60 edges initially and 80 nodes and 160 edges after expansion. Over 30 measurements per interaction, selection, Graph/List and expansion p95s were respectively 39.9, 32.2 and 31.7 ms in desktop Chromium, 47, 27 and 45 ms in narrow Firefox, and 74.6, 58.9 and 60.1 ms in narrow Chromium with fourfold CPU throttling. Tracked coordinates remained stable across selection, expansion and refresh. Screenshots at 100% and Fit showed a readable relationship caption and highlighted directed path. Disconnected-item navigation, automatic retry and removal of denied graph records also passed. The dense graph was synthetic. Firefox required disabled subprocess sandboxes for the isolated loopback fixture.

FINDING: F-01
KIND: factual
SEVERITY: should-fix
WHERE: Design, Canvas: follow a blocker to its source
EVIDENCE: Independent 503 refresh probes in both browsers retained the authorized graph and displayed its stale status. Neither exposed the specified Retry action. The automatic refresh recovered after 15 seconds.
PROPOSAL: Provide the specified Retry action when Canvas refresh fails.

### R-15

CRITERION: AC-01 Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
VERDICT: not met
EVIDENCE: The filter, archive, attention count and assigned Board focus tests passed in both browsers. An independent List probe focused a session and published a new report changing its name while retaining its ID. Both browsers displayed the updated row but moved focus to the Workstream queue heading. `src/dashboard.ts:1244,1269` requires an unchanged name to preserve focus, contrary to the refresh requirement.

CRITERION: AC-02 An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
VERDICT: met
EVIDENCE: Both browser projects passed the decision and confirmation journeys. An independent private API probe observed zero offers before adapter liveness, HTTP 403 for viewer confirmation, 422 for an unknown binding, 409 for a replaced question and zero offers for incomplete or expired declarations. Hidden and absent workstreams returned identical 404 responses. The rendered Claude handoff included the active-conversation instruction. The checks used disposable accounts and a recording adapter.

CRITERION: AC-03 A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
VERDICT: untested
EVIDENCE: `bun test tests/dispatch.test.ts` passed all three tests, including the new file-backed restore of a report predating accepted and unconfirmed attempts. Both attempts remained unavailable after reconnecting, and the older journal was refused. The browser receipt tests passed with a recording adapter. The repository contains a native Codex rehearsal but lacks an adequate equivalent native Claude delivery check. Neither native provider was exercised in this review.

CRITERION: AC-04 Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
VERDICT: met
EVIDENCE: Both browser projects passed the history journeys, including distinct row kinds, separate CI and work-item links, a work-item-only run, and the scoped Mac source. Independent browser probes selected Fedora alone and verified that its source remained available while the shared note was absent. All four history unit tests passed, including date ordering and observation correction.

CRITERION: AC-05 The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
VERDICT: not verified
EVIDENCE: All eight store tests passed, including the existing-store migration. An independent publication and reopen probe retained the original archived session, delivery and run IDs and evidence after a partial report. Older replacement and unknown schema requests returned 409 and 422. The exact-commit adapter archive built, its checksum verified and its extracted entry point executed. The candidate image builder stopped because Podman was unavailable. With Factory stopped, 66 incumbent CLI, preparation and store tests passed at export commit `662582e169af8626ac07803c72b9851fbccc48e5`. The OCI smoke check and matched Mac installation recovery checks remain unverified.

CRITERION: AC-06 Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history, enforce current access and prevent duplicate dispatch.
VERDICT: untested
EVIDENCE: Local API access and dispatch recovery tests passed. The new restore test establishes refusal of an older journal and prevention of reply replay. `deploy/README.md` still lacks an adequate offline recovery procedure that restores a pre-revocation backup, verifies current membership and reopens private reads. The independent Fedora hostname, ingress and failed-cutover journeys were not exercised.

CRITERION: AC-07 Before choosing a reply, an owner can read a verified applicable prior decision and its exact evidence from a question or hold. Current, superseded, conflicting, unresolved and stale records are distinguishable. Workstream access protects records, excerpts, links, metadata and indirect discovery. Reading or changing evidence grants no reply authority.
VERDICT: not met
EVIDENCE: The expanded-excerpt replay fix passed. An independent private API probe then replayed the same source URL, digest, scope, decision key and revision with a corrected display title, changing "Accept exact proposal" to "Accept the exact proposal". Both the question and hold returned two conflicting records. `src/context.ts:145` includes the display title in observation identity, so an unchanged authoritative source can still become a spurious conflict.

CRITERION: AC-08 Desktop and narrow Canvas users can find a work item, identify its blockers, follow a labelled dependency and read its source with a synchronized selection in Graph, List and inspector. Keyboard-only operation reaches the same evidence and controls as pointer operation. Only authorized, evidenced nodes and relationships appear.
VERDICT: not met
EVIDENCE: The dependency, pagination, Graph and List selection, narrow caption focus and manual retry tests passed. An independent browser probe focused the inspector's Dependency source link and published an updated title for the selected work item. The same evidence link remained visible, but Chromium moved focus to the Canvas navigation link and Firefox lost focus to the document body. `src/canvas.ts:409-422` only restores controls carrying a Canvas action and ID. Evidence links are excluded. No screen-reader check was performed.

CRITERION: AC-09 Initial Canvas neighborhoods and expansions stay within the mounting budgets. An unchanged node keeps its position across selection and ordinary refresh. Labels and direction remain readable for the representative path, high fan-out and cycle fixtures. In production builds at the stated budgets, selecting a shown node or toggling Graph/List updates the inspector within 100 ms p95 on the desktop reference and 200 ms p95 on the narrow reference. A same-origin expansion of data already received paints within 300 ms p95 on both.
VERDICT: met
EVIDENCE: Independent Playwright probes of the production bundle mounted 30 nodes and 60 edges initially and 80 nodes and 160 edges after expansion. Over 30 warmed keyboard inputs per interaction, selection, Graph/List and expansion p95s were respectively 29.2, 31.1 and 31.7 ms in desktop Chromium, 39, 26 and 34 ms in narrow Firefox, and 48.3, 26.9 and 36.9 ms in narrow Chromium with fourfold CPU throttling. Tracked coordinates survived selection, expansion and real report refresh. Screenshots at 100% and Fit retained a readable relationship caption and highlighted directed path. Keyboard pagination and manual retry also passed. The dense graph was synthetic. Firefox required disabled subprocess sandboxes for the isolated loopback fixture.

## Sources

- [Uzi run activity](https://github.com/vtmocanu/uzi/blob/main/docs/run-activity.md) documents the shared open question across web, Slack and CLI, the same-session revision flow and its version-bound plan gate.
- [Uzi board](https://github.com/vtmocanu/uzi/blob/main/docs/board.md) documents owner-attention cues and repo-scoped issue filters.
- [Claude Code cloud sessions](https://code.claude.com/docs/en/claude-code-on-the-web#send-follow-ups-from-the-cli) documents CLI follow-ups to an existing cloud session.
- [Claude Remote Control](https://code.claude.com/docs/en/remote-control) documents the connected native session surface.
- [Codex App Server](https://learn.chatgpt.com/docs/app-server) documents thread and turn operations. Compatibility with the installed client and exact thread must be proved on the device.
- [Workstream Mac milestone](https://github.com/michielvha/vh-adlc/issues/259) and [workstation enrollment](https://github.com/michielvha/vh-adlc/issues/260) identify the preceding delivery scopes.
- [Live workstream ledger](https://github.com/michielvha/vh-adlc/issues/179) supplied the observed distinction between current Queue holds and structured Open decisions.
- [VHCO private names and HTTPS](https://github.com/vhco-pro/docs/blob/main/knowledge/hosting-and-domains.md#private-names-and-https) describes private Tailscale ingress and DNS-01 certificate validation.
- [Podman Quadlet](https://docs.podman.io/en/latest/markdown/podman-systemd.unit.5.html) documents generated systemd units for rootless containers.
