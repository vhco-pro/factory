---
status: draft
status_description: "The first Factory workspace draft is ready for independent spec review."
issue: null
goal: "An owner follows a live workstream and answers its open decisions through a private, independently hosted dashboard."
covers:
  - AGENTS.md
  - README.md
  - src/
  - tests/
  - deploy/
---

# Plan: Factory workspace

Factory brings the active queue, open decisions and delivery history together. Owners can send an explicitly confirmed decision to an existing, verified conversation from the same screen.

## Context

### Owner summary

Use the same status, kind, workstream and device filters wherever Factory shows work. Keep finished items out of the active views by default and bring them back with one control. The Runs view opens on recent work and deliveries. A row shows what happened, when and where to verify it. Expand a row for the full source note or follow its evidence link.

Open decisions appear on Overview, on the relevant item on Board, List or Canvas, and in a Decisions inbox. Read all choices, see the recommendation when one was recorded and choose any valid answer. Before sending, see the exact reply and destination. Factory offers Open chat when the provider can open a verified conversation but cannot safely deliver to it. An explicit provider acknowledgement confirms receipt of the reply. The harness keeps control of what it does with that reply and of its own approvals.

Factory has its own public Apache-2.0 repository and release lifecycle. The first deployment moves the dashboard service from the Mac preview to an always-on Fedora host, behind the existing tailnet-only HTTPS ingress. Browser roles scope access to workstreams. The Mac can still host Claude or Codex conversations, and Factory still displays work when it is off. Existing workstream tools keep running independently of Factory and can opt into a versioned report and decision interface.

The public-ledger preview is already running. The tests below cover the proposed standalone implementation and move. Acceptance authorizes implementation and disposable rehearsals. The production cutover and first code release use their own verified candidates and delivery gates.

### Background

The current History panel repeats the same source paragraph for several delivered PRs. The screenshot in the owner feedback shows three deliveries repeating one batch note. The prototype's `dashboard.ts:1006–1012` renders the whole delivery collection through a history helper. Its buttons at `dashboard.ts:55` select one filter token. The live preview's `tools/workstream-preview.ts:142–167` allows reads and returns an empty pairing list. An owner who needs to decide still has to locate the source or native chat, and the dashboard itself needs the Mac preview process. Opening separate issue pages or copying a reply into a native chat remains useful for exceptional cases. A shared filtered view and a revision-bound reply remove those extra steps from ordinary decisions.

The dashboard repository was created as `vhco-pro/factory`. The Fedora target has Podman and lingering user services (`command -v podman`, `loginctl show-user "$USER" -p Linger` on 16 December 2026). Its user service manager reported `degraded`. The deployment rehearsal must verify the Factory unit itself before switching the route. `workstream-gui.md` in the incumbent source defines credential-free opt-in preparation, owner-controlled publication and exact native navigation. Those contracts inform the extraction.

## Scope

The first Factory release includes Overview, Board, List, Canvas, Decisions, Runs and Devices, along with a settings page for source and access details. It includes a versioned integration boundary for vh-adlc and other report producers, and a narrow reply capability on owner-enrolled Claude and Codex hosts. Preserve the existing workstream history and theme through the extraction. The existing Mac installation and its stores keep their original deployment and version selection.

The product delegates planning, agent execution, permissions, session ownership and tool approval to native clients. Transcript hosting, remote shells, arbitrary prompts, GitHub mutations, worker provisioning, automated work admission, general task dispatch and paid features are outside this release.

## Design

### Filters across views

Put a common filter bar on every view with a work collection. Offer a **Hide finished** toggle, Archived scope, and multi-select for status, work kind, workstream and device. Work kinds include queued issues, sessions, decisions and deliveries where the view displays them. Offer **All** and **Clear** within each facet, show active filters as removable chips and show **Reset filters** on an empty result. An untouched facet includes every value. An explicit zero selection produces an empty result until changed. Match any selection within a facet and all active facets across facets. A **No device** value keeps unassigned work findable. Search matches at least an authorized item title or its exact linked issue or PR key.

The shared query controls rows, cards, Canvas items and corresponding aggregate counts. Overview summaries and Devices counts derive from the same filtered set. Devices keeps its enrollment and connection state independently of work filters. Settings has no work collection. Filters persist between views and reloads in the same browser, scoped to the signed-in identity and selected workspace. Signing out clears that session's preference access. Live refresh reapplies filters and preserves the current focus when its row remains. If the row falls out, focus returns to the view heading or list heading and the item no longer appears selected.

**Finished** includes completed, delivered and cancelled work from its source lifecycle. A closed or merged forge reference alone does not finish a session or decision. Archived is its own scope, hidden in routine collections. Overview, Board, List and Canvas initially hide finished items. Runs initially includes finished items so history is immediately useful, and its filter bar reports the current state. An explicitly chosen Hide finished setting applies across all work views, including Runs, until reset. The Decisions inbox opens on outstanding questions only. An unresolved decision remains independently visible and contributes to an always-available workspace inbox count, even if its parent is finished, archived or filtered out. Filters can still hide decision rows. A count click opens the pending inbox with restrictive view filters cleared, so no outstanding action is hidden behind a state you cannot see.

### Open decisions and exact replies

Show each open decision with its prompt, scope, source, age, status and any reported recommendation. Place compact choice rows and exact reply previews in the decision detail. A recorded recommendation is a label, with no preselected Send action. The owner selects a choice, then confirms exact text and the verified provider, device and chat label. Free text is available only if a typed question declares it as an allowed answer. Legacy decisions with any malformed reply declaration remain navigation only. An unverified or offline destination also exposes the reason and the safe native way to continue when available. A locally scoped app link on another device shows which device it belongs to. A chat label or an issue link alone supplies no send authority.

Use a workspace-scoped browser session with server-side viewer or owner role, exact-origin checks and CSRF protection for writes. The API accepts only the confirmed decision version, destination and allowed answer. Before reservation, the server verifies the latest open decision, action schema, expected revision, exact answer, owner binding and adapter freshness. Within a workspace, an authoritative current producer and a compare-and-commit check prevent overlapping authority on refresh. Each live binding identifies a provider, verified workstation/account, opaque native session and question identity. A factory identity for a question remains stable across routine report refresh. A material change to options, destination or choice permissions invalidates an old confirmation, and a new question receives its own identity.

Reserve the attempt durably by stable decision identity before an enrolled adapter polls for it through an outbound, authenticated connection. Store the exact pending reply in the private store only until verified receipt or expiry, then retain the minimum correlation metadata and receipt. Preserve negative knowledge of completed and uncertain attempts across restart and upgrade. Parallel submits and browser retries return the original attempt or a version conflict. An adapter checks the exact target and current lease by the normal API before calling its provider. After a successful claim, a crash or missing acknowledgement leaves the outcome **Delivery unconfirmed** and blocks repeat sends until an owner reconciles in the native client. A failure proven to occur before dispatch permits another explicit attempt. Expiry before claim closes an undelivered attempt. An independently recorded external answer closes a decision and cancels any unclaimed reply. A claimed reply may be in flight, so the UI shows that uncertainty and never reports the external answer as a Factory receipt.

Display **Pending delivery**, **Accepted by Claude/Codex**, **Delivery unconfirmed**, or the actual refusal. An acknowledgement must identify the exact target and attempt. It says the provider accepted the answer, not that the work succeeded. Store the durable journal before enabling a sender. Reconcile from its durable receipts before restarting a stopped receiver or rolling back. A rollback build that cannot read the current journal starts read-only.

Use the existing provider interface only when the device can prove it addresses the already enrolled conversation and returns a usable receipt. The Claude Cloud follow-up command is a candidate for cloud chats with an exact session ID. A Claude Remote Control URL alone supports navigation because the terminal can switch conversations. For Codex, prove attachment to the exact existing thread through its documented interface on the owning client. Only expose send for installed, versioned adapters that pass this real-provider proof. No fallback starts a new session, drives a keyboard through the remote browser or guesses an active chat. Both harnesses retain native navigation when an installation offers links only. The first send-enabled release needs real positive and negative delivery proofs for both Claude and Codex on a supported subtype, or a separately accepted limit for the missing provider.

### History that can be read at a glance

In Runs, show **Runs**, **Deliveries** and **Archived sessions** as kinds in the same history collection. A compact row shows the observed outcome, exact GitHub work item when known, time or reported day, source, and device or harness when reported. Give recorded runs their own rows. A delivered PR is a delivery entry and is never invented as a native run. Newest supported date or timestamp sorts first, with stable ties. Unknown date or status remains explicit. Group visible entries with an identical validated source observation, even when the observation describes several PRs. Show each delivery's distinct row and evidence inside the group, with one expandable shared note. Preserve exact links, qualifiers, corrections and per-delivery facts. Do not group unrelated observations merely because they share a date or issue URL. Older reports without a verifiable grouping key keep separate compact rows and the exact source text on demand. Retain the existing report's distinctions between complete, partial and unknown history. Counts and expandable notes respect the current filter and never expose an unselected workstream.

### Repository and Fedora deployment

Keep the current TypeScript and Bun foundation. Extract the browser views, report schema and useful synthetic fixtures from the existing commit with source provenance and licence notices. Use a clean, allow-listed export. No private Git refs, real reports, reply content, tokens, host configuration, local attachments or uncommitted prototype edits enter the public repo. Publish a stable versioned schema and capability contract so report producers can work without a running dashboard. Keep vh-adlc's execution and CLI lifecycle intact. Older supported reports still render their known facts and can never acquire send authority from text alone. The migration smoke check compares the exact original retained history counts, IDs, timestamps and link evidence with the independently rebuilt dataset.

Run the pinned build on Fedora under a dedicated service identity with a private state volume, an automatic restart policy and startup without a desktop login. Use a staged private endpoint before the existing trusted hostname switches. Keep TLS termination and restricted routing under the existing ingress, with a private tailnet connection to Fedora and no public app listener. Keep deployment inventory and credentials out of the public tree. Identity and role validation apply even inside the tailnet. Store data on Fedora so the service and report cache operate while the Mac is disconnected. For the preview source, use allow-listed public inputs. For private data, use an explicit versioned export or report publication from an authorized producer, without copying its credentials or an existing Mac hub state directory.

Initial setup needs the current artifact digest, the approved package and a local administrator on Fedora or an independently reachable host management path. The stable ingress keeps its own TLS material and health endpoint. Start with a new volume and preserve an encrypted backup and recovery instructions outside the service. An authorized operator can recover from a local console using the pinned artifact and a protected backup when the browser service or registry is unavailable. Rehearse restoring a backup at the previous version before cutover. Compare the candidate with the current preview on read paths and confirm the candidate can start and serve an authenticated cached view with the Mac unreachable. A failed cutover returns the route to the known read-only preview or presents a maintenance response if it is unavailable. Only one instance may grant send leases. Stop and settle or hold in-flight attempts before switching, verify the journal and require explicit owner action before enabling sending after recovery. Keep the pre-cutover store intact.

## Acceptance Criteria

- [ ] AC-01: The same multi-filter controls keep finished work out of active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs, while pending decisions remain discoverable.
- [ ] AC-02: An owner can find every current decision on the dashboard and see all valid choices, the recorded recommendation, and the exact destination and reply before confirming. Viewer, stale, malformed and unverified cases remain readable without acquiring send authority.
- [ ] AC-03: Every confirmed reply uses only its exact enrolled conversation and decision version. Concurrent attempts, mismatches, replay and uncertain provider outcomes never cause a duplicate or wrong-target send. Both Claude and Codex have real evidence for their supported send subtype.
- [ ] AC-04: Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once while preserving original records and history coverage.
- [ ] AC-05: Factory runs from its public source tree and consumes the versioned report contract. The existing vh-adlc workflow and matched Mac stores work with Factory stopped. The new instance rebuilds retained history with original IDs and evidence and can render older supported reports.
- [ ] AC-06: The stable trusted hostname serves the authenticated Fedora deployment while the Mac is unreachable. Unauthenticated roles and paths outside the allowed ingress cannot obtain private workstream data. A staged failure, restart and rollback preserve report history and prevent duplicate dispatch.

## Test Plan

| Criterion | Proof |
| --- | --- |
| AC-01 | Seed two workstreams, two devices, unassigned work, mixed kinds and states, and a finished parent with an open decision. In desktop Chromium and phone Firefox, toggle finished and archive, combine facets, select all, clear every value, reset and reload. Compare counts across Overview, Board, List, Canvas, Runs and Devices. Verify keyboard focus and the pending inbox count after a report refresh reshapes the results. |
| AC-02 | Exercise two valid choices with different exact replies and destinations, a bindingless question, all legacy-send-disabled cases and a same-title decision from another scope. Confirm the recommendation is visible and the alternate choice can be selected. Confirm a stale revision, read-only viewer or unauthorized account cannot submit. Verify a native handoff still opens the exact verified URL when supported. |
| AC-03 | Use two disposable conversations per provider and choose the question in only one. Show the real intended conversation received one controlled answer and its sibling received zero. Exercise both supported reply entry points when offered. With a recording adapter, test simultaneous confirms, changed text or binding, cross-device attempt, replay after refresh, pre-send rejection, disconnect after claim, late acknowledgement, restart, backup rollback, out-of-band closure and expired unclaimed reply. Verify exact journal transitions and zero repeat provider calls. |
| AC-04 | Rebuild a representative retained report containing three PRs in one observation, another observation on the same day, a date correction, distinct proof links, unknown timing and an archived session. Check group and row counts, order, original link targets, history coverage and expanded source text in both themes supported by the build. Confirm a filtered-out workstream cannot leak through the expanded note. |
| AC-05 | Build from a clean clone with synthetic fixtures and verify its export manifest. In a separate checkout run the normal vh-adlc status workflow with Factory stopped. Publish a versioned test report to the standalone instance and compare the rebuilt history against the authorized snapshot. Exercise an older report and an unknown schema. Reopen candidate and predecessor Mac stores using their original matched versions. |
| AC-06 | Stage the digest-pinned build under the Fedora service identity, restore a protected backup and restart without an interactive login. From an allowed independent tailnet device, verify normal DNS, TLS and owner/viewer boundary. Try from a denied ingress and a wrong browser origin. Make only the staging runtime unable to reach the Mac and restart, then demonstrate the public-ledger route and authenticated retained report still load. Simulate failed cutover, inspect the restored route and check stored receipts against the pre-cutover snapshot. |

## Implementation Phases

1. Extract and load reports in the standalone repo. Ship the shared filters, pending inbox in read mode and readable Runs history to a private staging endpoint.
2. Verify the Fedora service, history rebuild, auth, startup and ingress handoff. Cut over the read-only preview once the staging evidence is accepted.
3. Add enrolled-device decision sends and show confirmed delivery state. Enable sends only after independent exact-target proofs for each supported provider, with the read-only mode available for rollback.

## Tasks

None yet. Write the task list when the draft is planned.

## Open Questions

None. The Fedora target, public source repository and private deployment are the owner's stated choices. If a provider cannot demonstrate exact existing-thread delivery, the milestone's proposed limit requires an owner decision before release.

## Review Log

| Date | Review | Kind | Commit | Model | Isolation | Outcome |
| --- | --- | --- | --- | --- | --- | --- |

## Sources

- [Uzi run activity](https://github.com/vtmocanu/uzi/blob/main/docs/run-activity.md) documents the shared open question across web, Slack and CLI, the same-session revision flow and its version-bound plan gate.
- [Uzi board](https://github.com/vtmocanu/uzi/blob/main/docs/board.md) documents owner-attention cues and repo-scoped issue filters.
- [Claude Code cloud sessions](https://code.claude.com/docs/en/claude-code-on-the-web#send-follow-ups-from-the-cli) documents CLI follow-ups to an existing cloud session.
- [Claude Remote Control](https://code.claude.com/docs/en/remote-control) documents the connected native session surface.
- [Codex App Server](https://learn.chatgpt.com/docs/app-server) documents thread and turn operations. Compatibility with the installed client and exact thread must be proved on the device.
- [Workstream Mac milestone](https://github.com/michielvha/vh-adlc/issues/259) and [workstation enrollment](https://github.com/michielvha/vh-adlc/issues/260) identify the preceding delivery scopes.
- [VHCO private names and HTTPS](https://github.com/vhco-pro/docs/blob/main/knowledge/hosting-and-domains.md#private-names-and-https) describes private Tailscale ingress and DNS-01 certificate validation.
