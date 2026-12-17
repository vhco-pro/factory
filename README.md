# Factory

Factory is an open-source dashboard for tracking work and answering decisions from existing agent tools. It is designed to be self-hosted.

Licensed under Apache 2.0.

## Run a public ledger preview

Use the Bun version in `package.json`. Run `bun run check` to test and build, then `FACTORY_LEDGER=https://github.com/OWNER/REPO/issues/123 bun start`. Open `http://127.0.0.1:4329`. The preview accepts the vh-adlc Markdown workstream format and verifies the digest of any linked history archive. An outage leaves the last successful report readable with a stale label. The preview route supports reads only.

Overview lists the reported **Next steps** and identifies owner holds. Open a row to see its evidence and any structured decision. To offer **Try a reply**, set `FACTORY_REHEARSAL_ORIGIN` to the exact HTTPS browser origin. The sample receiver uses an isolated dispatch journal. It acknowledges the selected sample reply and leaves live reports, GitHub and native conversations untouched.

On **Decisions**, a same-repository acceptance hold with an explicit revision offers **Accept this revision**, **Request changes**, and **Defer** as browser-local drafts. The draft belongs to that issue, revision and proposal text. The linked issue supplies its evidence. Live delivery uses the producer's recorded reply choices and an enrolled waiting chat.

**Prior decision** shows checked rulings and evidence above the choices. **Canvas** opens a focused dependency neighborhood with Graph and List views and the same inspector in both. Search for a work item, or open **Filters** to narrow the view. The inspector groups blockers, dependencies, decisions, and runs. Select a relationship to read its evidence or focus the other item, and expand **Reported update** for the source note. [Canvas interface design](docs/canvas-interface.md)

Drag the Canvas background to pan, then scroll or pinch to zoom. **Fit** brings the displayed neighborhood into view and **Center** returns to the selected item. On desktop, click the overview map to move the camera. **Expand neighbors** opens another group around the current item. At low zoom, use **List** or **Details** to read relationship labels and evidence.

For a public-ledger preview, a trusted operator may set `FACTORY_PUBLIC_CONTEXT_FILE` to a read-only JSON file containing observations from the configured public repository. In a private deployment, set `context` on the corresponding workstream in `FACTORY_ACCESS_FILE`. These observations use the read projection only. Report publishers cannot submit one by adding a context field to a report. See the [context and reply adapter contract](docs/decision-adapter.md#decision-evidence-and-canvas-observations).

Run `bun install --frozen-lockfile` and `bunx playwright install --only-shell chromium firefox` for a new development checkout. The browser check uses the pinned Playwright version and starts its own disposable local Factory server. Existing installations of the matching browser versions can run `bun run check` directly.

Factory imports the original dashboard assets and GitHub report adapter from the exact [`prototype/workstream-page` snapshot](https://github.com/vhco-pro/factory/tree/662582e169af8626ac07803c72b9851fbccc48e5). The original branch and Git history are preserved under their original names. See [the provenance manifest](docs/provenance.md) for the file mapping.

## Connect a vh-adlc report producer

The opted-in `hub prepare` command in vh-adlc still produces the report without Factory running. Factory accepts a typed version-1 JSON report or the resulting `report.jsonl` preparation record. Review the report before passing it to the publisher. Keep publication credentials in a mode-`0600` file and use an increasing sequence allocated by the producer within its configured epoch. Retry the same sequence with the same report. The API returns a receipt and refuses an older sequence or a different body under the same sequence.

```sh
bun run publish:report --origin "$factory_https_origin" --epoch "$publication_epoch" \
  --sequence "$publication_sequence" --report "$prepared_report" --credential "$publisher_token_file"
```

Run the receiving service with `FACTORY_ACCESS_FILE` and `FACTORY_STORE` set to protected local paths. The access file is a JSON array with one record per workstream. Each record contains `workspace`, `workstream`, `epoch`, `owner`, `publisher` and optionally `viewer` and `maxAgeMs`. Use distinct random credentials of at least 24 characters for the enabled roles. Only the publisher can publish. Owners and viewers can read their authorized workstreams. The dashboard opens the first stream available to the signed-in user and shows a picker when there are several. HTTPS must be supplied by the private ingress. For a report carrying forge references, set `FACTORY_REPOSITORY` to its canonical GitHub repository URL. This mode exposes no provider send route.

A trusted operator can add a `pairings` list to a workstream's access entry after verifying a conversation with its owner. Each pairing has `id`, `questionId`, `provider`, `url` and `digest`. Use a `choiceId` when choices go to different conversations and a `label` to show the verified chat or device name beside the choice. The digest is the SHA-256 of the UTF-8 `JSON.stringify` output for the exact question returned by the authenticated view API. `provider` accepts `claude` for a clean Claude Code URL or `codex` for a `codex://threads/` deep link. Only the owner can open the approved handoff. A changed question, retired binding or stale report cannot redirect.

## Rehearse replies in an enrolled CLI session

The private adapter is available for disposable Claude Code and Codex CLI rehearsals. Have the current chat start the one-shot wait for its approved question. The owner selects a choice in Factory and confirms the displayed text and destination. The waiting tool returns the exact reply to that chat. The chat then acknowledges the attempt it received. Other chat types continue to use their existing handoff links.

1. On a fresh private installation, run `bun src/server.ts init-dispatch-journal "$journal" "$marker"`. Set `FACTORY_DISPATCH_JOURNAL` and `FACTORY_DISPATCH_MARKER` to those files. Keep the marker and its SQLite sidecars in storage retained independently of report and journal restores. If a journal or marker is missing or they disagree, the server starts with replies disabled. Preserve the active files and reconcile any uncertain attempts in the native client before recovering. Public ledger mode always uses read access.
2. In the approved workstream's access record, add a `delivery` entry for the waiting tool. Set `id`, `device`, `account`, `session`, `nativeQuestion` and `pairing` to the verified binding IDs. Set `credential` to a new random token reserved for this grant. Use a distinct grant per verified destination. During this rehearsal a trusted operator verifies the account and session when creating the entry.
3. Give the CLI host a mode-`0600` JSON configuration containing `origin` (the trusted HTTPS origin), `workspace`, `workstream`, `bindingId` (the delivery entry ID), `credential`, `provider`, `session` and `nativeQuestion`. The current chat invokes `bun run decision wait --config "$configuration"` when it is ready for that exact answer. Allow the tool to wait up to two minutes.
4. Once the chat has received the returned `reply`, have it run `bun run decision ack --config "$configuration" --attempt "$attempt_id" --nonce "$nonce"` using the two values from that result. Check the acknowledged provider in Factory. If delivery stays unconfirmed, check the original chat before acting on the decision again.

See the [adapter contract](docs/decision-adapter.md) for the standalone package. Build candidate artifacts from the same commit with `sh scripts/build-candidate.sh "$revision" "$artifact_dir"` and `sh scripts/build-adapter.sh "$revision" "$artifact_dir"`. The manually dispatched candidate workflow runs the checks and retains both archives and their SHA-256 files for verification.
