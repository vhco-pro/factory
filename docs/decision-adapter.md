# Factory decision adapter v2

The adapter needs the Bun version in `BUN_VERSION` on macOS or Linux. Compare `REVISION` with the Factory candidate and verify the archive's published SHA-256 before extracting it. A Factory operator must first enroll the specific provider account, device, conversation and question. Run the adapter from the enrolled chat's tool for that question.

Use a private JSON file with `origin` (trusted HTTPS), `workspace`, `workstream`, `bindingId`, `provider` (`claude` or `codex`), `session`, `nativeQuestion` and `credential`. Restrict access to the operating account. The separate device credential only serves the enrolled binding.

```sh
bun factory-decision.mjs wait --config "$configuration"
bun factory-decision.mjs ack --config "$configuration" --attempt "$attempt_id" --nonce "$nonce"
```

The wait polls `POST /api/v1/{workspace}/{workstream}/adapter` using adapter protocol 2. A claim returns only an attempt ID. The wait then takes the reply using the same gate, which Factory checks again against the current question and report. It returns one JSON object with `attemptId`, `reply` and `nonce` only after that step succeeds. Call `ack` after the current chat has received that exact result. Factory records the enrolled adapter's acknowledgement. A refused, expired or unconfirmed attempt requires checking the original conversation before any manual reply. Use distinct published question IDs for distinct native questions.

Use the adapter and journal with their matching Factory release. An older dispatch journal keeps a newer server in read mode until the operator has reconciled held attempts using their original application and native conversations.

The private owner and publication API uses the same workspace and workstream path prefix. `POST /reports` accepts protocol 1, an approved epoch, an increasing sequence and a typed report. `GET /view` exposes the current scoped report and permitted actions. `POST /confirm` accepts a workstream owner's same-origin confirmation with the current proof, binding, revision, question and choice. An adapter cannot publish or confirm a reply.

From the exact source checkout and an already authenticated Codex CLI, run `bun scripts/rehearse-codex.ts /path/to/factory-decision.mjs` with the extracted, checksum-verified adapter. It creates two disposable native conversations and a loopback HTTPS fixture. One conversation acknowledges the exact sample reply and the other reports refusal. It leaves existing chats and deployments alone.
Run `bun run build` first and append `--canvas` to confirm the synthetic reply in the built Canvas interface. The browser checks the exact reply, destination and cancellation behavior before confirming. Append `--close-before-take` to close the published sample after claim. Both native waits must report refusal and their tool output must contain no released reply. The journal retains the claim so that a later retry cannot dispatch it again.

## Live workstream coordinator

An opted-in ledger can use the coordinator inbox with an existing Codex chat. The Factory operator configures `FACTORY_COORDINATOR_CONFIG` with a private JSON file containing `ledger`, `ownerLogin`, `thread`, `label`, `device` and a randomly generated 64-character hexadecimal `credential`. Use trusted Tailscale Serve with the backend exposed only on loopback. `ownerLogin` must match the identity injected by Serve. Configure `FACTORY_COORDINATOR_JOURNAL` and `FACTORY_COORDINATOR_MARKER` as separate private persistent files. Initialize them once using `factory init-dispatch-journal JOURNAL MARKER`. Use matching journal and independently retained marker files during recovery.

On the enrolled chat's host, run `bun scripts/coordinator-bridge.ts PRIVATE_CONFIG`. Its JSON configuration contains `origin`, `thread`, `cwd`, `profile` (the Codex home), `codex` (the absolute CLI path), `state` (a private absolute directory) and the separate bridge `credential`. Use the same enrolled thread and credential. The bridge verifies its exact native transcript identity before polling. It uses `codex queue --thread UUID --resume` after claiming a confirmed reply. Keep the bridge running as a user service. If it is offline, Factory retains the answer until the exact ledger request changes or the reply expires. A native queue acknowledgement is shown in Factory; the enrolled coordinator records execution in the workstream ledger. An uncertain native send remains held for reconciliation using its receipt marker.

Run `bun run build` and `bun scripts/rehearse-coordinator.ts` on an authenticated Codex host to exercise the Canvas confirmation and exact native user-message observation with a disposable conversation.
## Decision evidence and Canvas observations

An operator-controlled `context` object can supply `rulings`, `bindings`, `holdBindings` and `dependencies`. In a public-ledger preview the file specified by `FACTORY_PUBLIC_CONTEXT_FILE` contains that object directly. Mount the file read-only, with sources and subject links in the configured public repository. In private mode put the object in the protected access file on its owning workstream. Change the inventory as one verified copy and restart the service to load it.

Each observation's `source` contains `kind` (`issue`, `spec` or `ledger`), a credential-free HTTPS `url`, the workstream `scope` array, the SHA-256 `digest` of the checked source bytes, `checkedAt`, `expiresAt`, and an approved plain-text `excerpt`. Use an immutable source reference when available. For issue comments and ledgers, check the exact response body and keep the digest and observation time as evidence of what was read. The operator verifies the source and owner attribution before including it. Factory serves only evidence scoped to the currently opened authorized workstream.

- A ruling has `id`, `subject`, `key`, `revision`, `title` and `source`. Set `revision` to the exact supported revision, or `standing` for a ruling whose recorded scope applies across revisions. Use `replaces` only when the source explicitly replaces the named ruling in that scope. `relatedTo` may name a separate `subject`, `key`, and `revision` to show checked context without asserting applicability.
- A typed question can use a `binding` with `questionId`, `questionDigest`, `subject`, `key`, `revision`, and the authorizing `source`. Compute the digest from the exact normalized question in the authorized view. The trusted binding must explicitly tie those facts to the question. Same-repository recorded acceptance holds recognize `revision-acceptance` at their named revision.
- A queue hold can use a `holdBindings` entry with `issueNumber`, `holdDigest`, `subject`, `key`, `revision`, and the authorizing `source`. Compute `holdDigest` on the UTF-8 bytes of `JSON.stringify([title, next])` from the exact retained queue entry. A changed proposal requires a checked binding for its current text.
- A dependency has fully qualified GitHub `from` and `to` work item URLs, `title`, `state` and `source`. Use `blocked`, `base-available`, `satisfied`, or `unverified` as supported by the evidence. A merged base alone supports `base-available`. A typed `recordedRuns` entry can add a same-repository `workItem` URL to identify its work item.
