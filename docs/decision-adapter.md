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
Pass `--close-before-take` as the last argument to close the published sample after claim. Both native waits must then report refusal, and the fixture checks their tool output for any reply.
