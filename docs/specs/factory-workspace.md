---
status: draft
status_description: "The Decisions evidence and Canvas amendments are under review."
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

Factory has its own public Apache-2.0 repository and release lifecycle. The first deployment moves the dashboard service from the Mac preview to an always-on Fedora host, behind the existing tailnet-only HTTPS ingress. Sign-in, retained work and workstream-scoped access stay available when the Mac is off. Stale reports remain readable and stop offering Send. Existing workstream tools keep running independently of Factory and can opt into a versioned report and decision interface.

The public-ledger preview is running. Independent review R-1 returned twelve findings, and the draft incorporates all twelve. The tests below cover the proposed standalone implementation and move. Acceptance authorizes implementation and disposable rehearsals. The production cutover and first code release use their own verified candidates and delivery gates.

### Background

The current History panel repeats the same source paragraph for several delivered PRs. The screenshot in the owner feedback shows three deliveries repeating one batch note. The prototype's `dashboard.ts:1006–1012` renders the whole delivery collection through a history helper. Its buttons at `dashboard.ts:55` select one filter token. The live preview's `tools/workstream-preview.ts:142–167` allows reads and returns an empty pairing list. On 16 December, the report returned zero questions. The source issue's Open decisions section directed readers to its Queue for publication and acceptance holds. An owner who needs to decide still has to locate the source or native chat, and the preview depends on the Mac. The shared filter, attention list and revision-bound reply address those extra steps.

The dashboard repository was created as `vhco-pro/factory`. The Fedora target has Podman and lingering user services (`command -v podman`, `loginctl show-user "$USER" -p Linger` on 16 December 2026). Its user service manager reported `degraded`. The deployment rehearsal must verify the Factory unit itself before switching the route. `workstream-gui.md` in the incumbent source defines credential-free opt-in preparation, owner-controlled publication and exact native navigation. Those contracts inform the extraction.

## Scope

The first Factory release includes Overview, Board, List, Canvas, Decisions, Runs and Devices, along with a settings page for source and access details. It includes a versioned integration boundary for vh-adlc and other report producers, and a narrow reply capability on owner-enrolled Claude and Codex hosts. Preserve the existing workstream history and theme through the extraction. The existing Mac installation and its stores keep their original deployment and version selection.

The product delegates planning, agent execution, permissions, session ownership and tool approval to native clients. Transcript hosting, remote shells, arbitrary prompts, GitHub mutations, worker provisioning, automated work admission, general task dispatch and paid features are outside this release.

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

### History that can be read at a glance

In Runs, show **Runs**, **Deliveries** and **Archived sessions** as kinds in the same history collection. A compact row shows the observed outcome, exact GitHub work item when known, time or reported day, source, and device or harness when reported. A typed producer can report a run with a stable run ID, workstream, state, known times, optional work item and device, and a validated evidence reference. A run and a delivery about the same work item keep separate rows. Newest supported date or timestamp sorts first, with stable ties. Unknown date or status remains explicit.

Group entries sharing a validated source observation ID. Keep each delivery's row, evidence, qualifiers and corrections. Show the shared note once, when its declared disclosure scope lies entirely within both the user's memberships and the selected workstreams. For mixed or unknown scopes, omit the shared note from the API and show the selected entries' separately scoped evidence, where available. Withheld shared text never enters the browser as a hidden element. Free prose of unknown scope also stays withheld for older reports. Older records with verifiable single-workstream provenance may expand their exact source text on their own row. Preserve known complete, partial and unknown history coverage. A historical delivery never creates a run, and a shared date or GitHub URL never establishes common provenance.

### Repository and Fedora deployment

Keep the current TypeScript and Bun foundation. Export only the allow-listed browser views, report schema and synthetic fixtures from vh-adlc commit `662582e169af8626ac07803c72b9851fbccc48e5`, recording source provenance and licence notices. Keep private refs, real reports, tokens, reply content, deployment settings, attachments and uncommitted work outside the public tree. Publish the versioned schema and capability contract independently of a running dashboard. Keep vh-adlc's execution and CLI lifecycle intact. Older supported reports still render authorized facts and can never acquire send authority from text. Compare original retained counts, IDs, times and link evidence with the independently rebuilt dataset.

Use the locked package inputs, `Containerfile` and release scripts to produce the Linux OCI server image and versioned adapter packages for supported operating systems. `.github/workflows/check.yml` runs `bun run check`, including type checks, contract and store tests, and Playwright journeys against an actual built app and deterministic fixtures. `.github/workflows/release.yml` uses the same scripts to build from the exact selected commit and stages the image digest, adapter archives and checksums for pre-release verification. The final publication promotes those exact artifacts to the public GHCR package and the matching GitHub Release assets without rebuilding. Exercise the Fedora deployment and provider tests with those staged artifacts and record the digest on each proof. The public scripts and fixtures use synthetic data.

Run the pinned build on Fedora under a dedicated service identity with a rootless Podman Quadlet, a private state volume, automatic restart and startup without a desktop login. Verify that identity's startup independently of the current desktop user. The existing DNS-only record and home resolver point to the separate tailnet ingress host, which terminates HTTPS with the current DNS-01 certificate process and forwards over Tailscale to Fedora. The Factory sign-in handler and retained data run on Fedora. The Mac remains optional as a producer or session host. Use a staged private endpoint before switching the stable name. Keep the listener off public interfaces, and keep deployment inventory and credentials out of the public tree. For the preview source, use allow-listed public inputs. For private data, use an explicit versioned export or report publication from an authorized producer. Leave the existing Mac state directories and credentials in their matched installation.

Initial setup needs the current artifact digest, the approved package and a local administrator on Fedora or an independently reachable console. Maintain a digest-verified local image export, encrypted backup, verified journal manifest and printed or offline copy of the recovery steps. Keep the decryption material in separate owner-controlled offline custody, accessible at the console without the registry, secret service, browser service or the Mac. Start the staged candidate from a new volume. Before cutover, rehearse a console restore to a fresh volume using only those items. Compare the staged read paths against the current preview. At cutover, prove normal DNS, TLS, a fresh sign-in and retained data through the stable name from another tailnet client with the Mac excluded from every part of that request path. A failure returns the route to the previous read-only preview if available, or to a maintenance response. Only one instance may grant send leases. Stop dispatch, settle or hold in-flight claims, and verify the journal high-water mark before switching. Preserve the pre-cutover store throughout rehearsal and rollback.

## Acceptance Criteria

- [ ] AC-01: Shared filters hide finished work in active collections, can restore it independently of archive visibility, and agree across desktop and phone work views including Runs. Pending decisions and source-recorded holds remain discoverable when their parents are hidden.
- [ ] AC-02: An owner can find every current decision in an authorized workstream and see all valid choices, the recommendation, and the exact destination and reply before confirming. Viewers and stale, malformed or unverified records gain no send authority. A user without membership cannot discover another workstream's records, links, metadata or counts.
- [ ] AC-03: A confirmed reply reaches only its exact enrolled conversation and still-open native question. Claude and Codex each have real proof for their supported subtype. Publisher credentials, revoked devices, replaced decisions, races, retries and recovery from stale backups cannot cause an unauthorized, duplicate or wrong-target send.
- [ ] AC-04: Runs distinguishes reported runs, deliveries and archived sessions with concise status, time and evidence rows. Shared, proven observations show their note once for eligible workstreams and retain separately scoped evidence when the note is withheld.
- [ ] AC-05: The public build and release paths produce the exact server image and adapter assets used in verification. Factory consumes successive authorized reports, rejects older replacements, shows stale observations and rebuilds retained history with original IDs and evidence. The existing vh-adlc workflow and matched Mac stores work with Factory stopped.
- [ ] AC-06: Independently allowed clients reach the stable trusted hostname, start a fresh session and read their authorized retained work on Fedora with the Mac absent from the request path. Denied clients get no private data. A failed cutover and an offline console restore preserve report history and prevent duplicate dispatch.

## Test Plan

| Criterion | Proof |
| --- | --- |
| AC-01 | With Playwright and owned synthetic fixtures against the built app, seed two workstreams, two devices, unassigned work, mixed kinds and states, a queue hold, and a finished parent with an open decision. In desktop Chromium and phone Firefox, toggle finished and archive, combine facets, select all, clear values, reset and reload. Compare counts across Overview, Board, List, Canvas, Runs and Devices. Verify keyboard focus and both Needs you counts after a report refresh. Verify an intentionally empty result and an empty collection. |
| AC-02 | In Playwright, test owner and viewer journeys with two valid choices and different exact destinations, missing bindings and malformed legacy replies. In the UI and normal API, make an owner of one workstream try a sibling workstream in the same workspace through direct IDs, links, notes, counts, filters, device lists and sends. Check stale and blocked Send states. Open a verified disposable Claude Remote Control connection, switch its terminal conversation while retaining the URL and confirm the on-screen instruction asks the owner to check the active conversation. |
| AC-03 | Use the staged adapter packages and two disposable conversations per real provider. Deliver a controlled answer to one still-open native question and correlate its receipt, with zero messages in the sibling. Replace the question in the same conversation before another claim, then close one between claim and provider acceptance, and require zero messages. With a recording adapter, exercise publish-only authority, revoked or replaced binding, simultaneous confirmations, mismatched text or device, replay after refresh, pre-send rejection, disconnect after claim, late acknowledgement, restart, closure and expiry. Restore a backup predating both an accepted and an unconfirmed reply. Verify neither can replay or become eligible on re-enable or adapter reconnection. Repeat outside the journal's known coverage and require read-only recovery. |
| AC-04 | Rebuild a synthetic report with one explicit run and an independent delivery for the same work item, shared and distinct source observations, a date correction, source links, unknown time and an archive row. In Playwright assert distinct kinds, original link targets, coverage, order and expanded notes. Use a mixed-workstream observation and filter each side independently. Assert the scoped evidence remains, the shared note is withheld in both directions, and the hidden workstream's content is absent from the API and browser. |
| AC-05 | Build and stage the server and adapter artifacts from a clean clone using the release workflow, verify the source export manifest and artifact digests, then run `bun run check` against the built app and API. In a separate checkout run the normal vh-adlc status workflow with Factory stopped. Publish a sequence through the real ingestion route, close a decision, replay a delayed earlier snapshot and simulate producer outage. Verify inbox membership, freshness, refusals and Send availability. Compare rebuilt history with the authorized snapshot, exercise an older report and unknown schema, and reopen candidate and predecessor Mac stores with their matched versions. |
| AC-06 | Stage the released digest-pinned build under the Fedora service identity and restart without desktop login. Rehearse console restore to a fresh volume with the registry, management plane, secret service and Mac unavailable to the candidate. Verify an authenticated read using the offline recovery material. At cutover use an independent allowed tailnet client for fresh login, DNS, TLS and retained data through the stable name with the Mac out of DNS, TLS, proxy, sign-in and data paths. Probe a denied ingress and wrong browser origin. Simulate failed cutover, inspect the fallback and verify the original receipts and claims survive. |

## Implementation Phases

1. Extract and load reports in the standalone repo. Ship the shared filters, pending inbox in read mode and readable Runs history to a private staging endpoint.
2. Verify the Fedora service, history rebuild, auth, startup and ingress handoff. Cut over the read-only preview once the staging evidence is accepted.
3. Add enrolled-device decision sends and show confirmed delivery state. Enable sends only after independent exact-target proofs for each supported provider, with the read-only mode available for rollback.

## Tasks

- [x] T1 `src/`, `tests/report.test.ts`, `package.json` - Import the exact allow-listed browser and report files, prove their provenance, and serve a rebuilt public ledger plus deterministic local reports from a clean Factory checkout. (AC-05)
      Evidence: `bun run check` passed. A standalone report and the live preview matched the retained IDs, evidence links, dates and coverage byte for byte. The standalone reader has no authenticated live GitHub observations and used recorded states for 25 session references that differed from the current preview.
- [x] T2 `src/dashboard.ts`, `src/filters.ts`, `tests/filters.test.ts` - Verify filter combinations, empty selections, restored preferences and archive handling, then apply the shared controls to each work view. (AC-01)
      Evidence: `bun run check` passed. The focused tests exercised finished defaults, global overrides, archive scope, independent facets, exact issue search and saved preferences, including explicit empty selections. Cross-browser verification remains in T5.
- [x] T3 `src/dashboard.ts`, `src/history.ts`, `tests/history.test.ts` - Verify distinct run rows, grouped evidence and scoped notes, then render the compact history and the decision and hold inbox. (AC-02, AC-04)
      Evidence: `bun run check` passed. Tests showed that trusted shared observation notes render once, that partial scope withholds the note, and that reported acceptance holds stay distinct from open questions.
- [ ] T4 `src/server.ts`, `src/store.ts`, `tests/store.test.ts` - Use the built API to verify authorized membership, ordered reports, freshness, scoped links and refusal of stale confirmations. (AC-02, AC-05, AC-06)
      Evidence: `bun run check` passed against the report API and the Factory publisher. Scoped credentials, version conflicts, expiry and publication through the vh-adlc preparation envelope worked.
      Evidence: The original vh-adlc `hub prepare` command produced a disposable report accepted by the standalone publisher and API with HTTP 201 and revision 1. Focused API checks opened the exact approved Claude and Codex URLs and refused a cross-choice pairing, a viewer, and a replaced question.
      Evidence: After R-4, `1715fbeeea757ca041bdf452a38cecb4dc90a0dd` added owner confirmation, adapter claim and correlated acknowledgement endpoints. The API tests rejected a publisher confirmation, a missing confirmation proof, a caller-supplied reply and a sibling adapter acknowledgement. Reports stored before scoping omit unscoped legacy notes on read and keep their evidence links.
      Evidence: The follow-up fixtures compare hidden and nonexistent workstream responses on both view and adapter routes. The two browsers find an archived sibling issue by its exact number, open its recorded repository link and retain focus after refresh.
      Evidence: The R-6 follow-up shows authorized sibling decisions and the combined Needs you count. Viewer fixtures with membership in only one workstream see only that workstream. Runs finds a delivery by the bare reference of its source PR.
      Evidence: The R-7 follow-up preserves Hide finished when opening archived sessions and shows authorized sibling decisions even before the selected workstream has received its first report. The shared note selection uses all selected workstreams' observations before filtering individual rows, so a search retains the corrected text.
- [ ] T5 `Containerfile`, `deploy/`, `.github/workflows/`, `tests/browser.spec.ts` - Build through the release candidate path, run deterministic Playwright journeys and verify a separately staged Fedora deployment and rollback. (AC-01, AC-02, AC-04, AC-05, AC-06)
      Evidence: Factory source `ae975773` built the Fedora distroless image `bdb5e78d81b778db4501447dc11fe37beff77d3bb3fda9a01c51e6ebef4ea3ef`. Its separate Tailscale HTTPS endpoint returned the fresh public ledger with 29 sessions, five unassigned issues, nine deliveries and 29 decisions. A foreign Origin received 403. The original preview still returned HTTP 200. This staging check does not exercise production cutover or provider sends.
      Evidence: After R-2, the aggregate check passed TypeScript, eleven Bun tests and four Playwright journeys across desktop Chromium and phone Firefox. The new browser assertions cover archived counts, CI evidence links, and separate owner-only choice targets. The shipping assets now live under the covered `src/` path. Provider send, cutover and offline restore are still open.
      Evidence: After R-3, fourteen Bun tests and four browser tests passed. The focused checks cover the inbox count and filter reset, preserving focus on a retained session during publication, equal responses for unknown and unauthorized workstreams, fractional timestamp order and withheld unscoped notes. A disposable Fedora restore returned the same report bytes and original receipt on replay. The review records remain pinned to their own commits. The public stage remains read-only and the production route remains on the Mac.
      Evidence: Fedora built `1715fbeeea757ca041bdf452a38cecb4dc90a0dd` as image `3331de67e09341890fb51673531aa983e5715e32eb530a6a789f477d1820fd72` and verified its OCI archive checksum. The staging endpoint served the fresh public ledger over trusted HTTPS. The stable preview returned HTTP 200 on its existing route.
      Evidence: The desktop and phone browser journeys open Next steps from Overview, preserve the linked issue and display explicit holds. The sample receiver acknowledges the exact selected test reply and keeps the live report revision and questions unchanged. The portable adapter archive adds a pinned revision, Bun version and checksum alongside the OCI build path.
      Evidence: Fedora loaded the OCI archive from `2e9c574f376488765f7af2ff7429856145a4eaa0` and ran the included application. Its health and controlled receipt checks passed. The bundled adapter ran with the pinned Bun version, and an attempt to build from a different named revision was refused. The stable private hostname reached the Fedora preview with a fresh public ledger and a browser-confirmed rehearsal receipt. The protected production sign-in and release promotion are separate checks.
      Evidence: The epoch rotation fixture shows the earlier delivery and original PR link in Runs while the open questions come from the current epoch. The shared history correction fixture displays the newer observed text once. The stage loaded and ran the exact `77e27ee6aab3925f3987ec4f47fbbd862817c51d` archives. The checked-in promotion path requires an exact version tag on main and preserves the verified image digest.
- [ ] T6 `src/dispatch.ts`, `src/decision-wait.ts`, `tests/dispatch.test.ts` - Verify the durable claim journal and each provider with real exact-question receipts, refusal and no replay after recovery. (AC-03, AC-06)
      Evidence: At `1715fbeeea757ca041bdf452a38cecb4dc90a0dd`, a disposable authenticated Codex CLI received the exact browser-confirmed synthetic reply and acknowledged it. The standalone CLI adapter rehearsals also acknowledged both provider configurations. Claude Code reached its usage limit before it could start the native wait. The journal test refused a snapshot older than the retained claim marker and refused replay after restart. Native Claude verification, provider-authenticated enrollment and the offline console restore remain open.
      Evidence: `bun scripts/rehearse-codex.ts` at `88edc5c7986b22de0887ed125827d137422344f0` used the checksum-verified adapter and two authenticated disposable Codex threads. The selected thread acknowledged the exact reply and the sibling thread reported refusal. Separately, a `--network=none` Fedora container at `2e9c574f376488765f7af2ff7429856145a4eaa0` reproduced the authorized report in a fresh volume, disabled delivery with an older journal and preserved the accepted receipt with the correct journal. Duplicate claim and unauthorized read attempts were refused. The test used disposable state. The offline console procedure and native Claude proof remain open.
      Evidence: The protocol 2 regression closes a published question after the adapter claims its attempt but before it takes the reply. The earlier claim carries no reply, taking it returns HTTP 409, and an acknowledgement without a successful take is refused. The same matched protocol was exercised through the sample receiver and browser journey.
      Evidence: Two native Codex rehearsals used the `77e27ee6aab3925f3987ec4f47fbbd862817c51d` protocol 2 package. The selected disposable chat acknowledged the approved reply and its sibling refused it. When the fixture closed the published question between claim and take, both native waits refused and printed no reply. An offline Fedora restore of a journal snapshot taken after claim disabled delivery. Restoring the current journal retained the accepted receipt and blocked replay.
      Evidence: The archived `843e1a601f63bf3d9e9290473395ae00716e7e91` adapter passed the checked-in Codex closure rehearsal. An offline archive restore kept the authorized delivery across an epoch rotation. The R-7 browser follow-up closes the published question between take and acknowledgement, then verifies that its receipt remains visible to the owner.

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
