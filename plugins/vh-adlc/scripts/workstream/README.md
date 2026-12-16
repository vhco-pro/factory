# Mac Workstreams dashboard

## Private Mac dashboard

The private hub shows the orchestrator's most recently approved report. It lists
the available choices and flags any recorded recommendation. Use **Open Claude
connection** for the verified Remote Control link. Check the active conversation
in the Claude terminal before replying. Use **Open chat** for the exact paired
Codex chat. The ordinary ledger still holds coordination and dated owner answers.

Choose **Queued** to see tickets without a worker, in the order reported by the coordinator.
A pickup note can name a prerequisite. When a current worker is assigned, its session row
represents the ticket. [Copy the GitHub workstream template](../../references/workstream-ledger.md).

Choose **Archived** to see archived sessions. **All** and **Finished** show
sessions that are still in the queue, including finished sessions awaiting
close-out. A report can set `archived: true` on a session. The Markdown adapter
also recognizes archived states recorded in the Mac ledger.

When the report names the same repository as the configured store,
work-item numbers and commit hashes can link to GitHub. Status icons show
the open, closed, draft or merged state recorded in that bound report.
An older report without a repository binding can still link full URLs
in the configured repository with neutral state. A typed report can carry repository-wide reference facts in
`references` and a session's primary work item in `reference`. Unverified
states are labelled as unrecorded.

### Rebuild from a retained ledger

Keep the current workstream Markdown alongside the exact retained source in storage that
survives a dashboard reset. A verified file or retained copy can supply that source. Record
its location and SHA-256 in the current wrapper's **History** section. Keep the original with
its reports, owner decisions and archived rows.

For `hub prepare --markdown-observations`, include the retained file's exact text in the
optional JSON string `historyMarkdown`, alongside `markdown`, `repository` and
`references`. Use the live wrapper issue for `--ledger-url`. The preparer verifies the
digest before reading the dated records and archived workers. A missing snapshot leaves
the report's history coverage incomplete. A supplied snapshot with a different digest
fails preparation.

Prepare a new report into the configured exchange and use the standard copy and
owner-confirmed publication procedure with a fresh named store. Each publication
replaces the preceding view, so include the retained source in subsequent preparations.
Compare recorded decisions, delivery evidence and archived rows against the original
projection before trimming an existing wrapper.

An API or other producer can send the same typed `hub prepare` report directly. The
optional `queue` contains ordered objects with `number`, `title`, `sessionId` and optional
`next`. Supply `sessionId: null` for unassigned issues. Bind the report to the same GitHub
repository as the store. Supply the verified `deliveries` and `decisions` with their
stable IDs and evidence links from the work-item sources. The hub and browser use this
report shape for either input route.

### Install from a selected marketplace commit

For ordinary use, run the installed hub, publisher and browser in your
trusted Mac account. The verification procedure below uses a separate
disposable account and synthetic reports. Run checkout
processes in a different, non-admin account while the trusted installation,
state, keys, or sockets exist. The launcher checks its input paths and the
owner-only dashboard settings. Make a standalone clone of the upstream
marketplace under the trusted account's real home. Use a physical mode-`0700`
directory outside the dashboard settings and the orchestrator's checkout.
Use the clone's own `.git` directory and objects. Linked worktrees, Git
alternates and a clone in a temporary directory are refused.
Both catalogs are delivered on `refs/heads/main` of `michielvha/vh-adlc`.
Verify the upstream and select an approved exact commit before installation.
Use the absolute physical path of a verified Bun executable. The launcher
checks the file and each ancestor directory. A Homebrew Cellar path works
only when its owner matches the launcher's checks. For a disposable owner
account, copy the approved Bun artifact into a new mode-`0700` directory in
that account's physical home and set the executable to mode `0700`. Compare
`shasum -a 256 "$runtime"` against the independently verified artifact digest.
The launcher refuses symlinks, extra hard links and paths owned by unrelated
accounts.

Set `marketplace` to the protected clone, `revision` to its approved full
40-character commit, and `runtime` to that physical Bun executable. Inspect the
launcher at the selected commit before running it. Define `dashboard_git`
in each shell used for installation or verification.

```sh
dashboard_git() {
  /usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin LC_ALL=C \
    GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
    /usr/bin/git --no-replace-objects -c core.hooksPath=/dev/null "$@"
}
```

```sh
dashboard="$HOME/.vh-adlc-dashboard/launch.sh"
(
  set -eu
  umask 077
  entry=plugins/vh-adlc/scripts/workstream/launch.sh
  bootstrap_dir=$(mktemp -d "$HOME/.vh-workstream-bootstrap.XXXXXX")
  bootstrap="$bootstrap_dir/launch.sh"
  trap '/bin/rm -f -- "$bootstrap"; /bin/rmdir -- "$bootstrap_dir"' EXIT
  dashboard_git -C "$marketplace" cat-file blob "$revision:$entry" > "$bootstrap"
  expected=$(dashboard_git -C "$marketplace" rev-parse "$revision:$entry")
  actual=$(dashboard_git -C "$marketplace" hash-object --no-filters "$bootstrap")
  if [ "$actual" != "$expected" ]; then exit 2; fi
  /bin/bash -p "$bootstrap" install codex "$marketplace" "$revision" "$runtime"
  "$dashboard" exec --help
)
```

Use `claude` to select the Claude marketplace catalog. Installation reads the
catalog and exact Git blobs from the protected clone, verifies the full payload,
and atomically selects one sealed version under
`~/.vh-adlc-dashboard/versions`. Each running hub serves its original assets.
A launched payload uses the current macOS account's resolved home for its
settings and reply reservations. The launcher clears caller settings and uses
the sealed Bun configuration with environment files and auto-install disabled.
A new owner CLI checks the running hub's API before it writes. Keep old
directories while any process could use them.
The installer removes its bootstrap copy from the disposable directory
without writing it into the marketplace clone. For an upgrade that adds
protected legacy reads and sends, run the inspected installer
from the new exact commit in the protected clone, as shown above. That
installer updates the persistent launcher before selecting the new payload.
Rerun the same verified installer after an interruption. If selection still
names the preceding version, the hub uses its original store and the
protected legacy route stays unavailable. The preceding hub can continue
serving during an upgrade with its previous payload and store. Stop any
protected legacy readers before changing the selection. The launcher
refuses a selection change if one is still starting or running.

A hub refuses an incompatible disk schema before altering the store. Before
rollback, stop the hub and all protected readers. Let in-flight
launches and sends finish. If a reader exits before acknowledgement, keep
the attempt's reservation and reconcile it in the native chat before
repeating the reply. Run `"$dashboard" select "$previous_revision"` with a
previously installed commit. The compatible launcher stays in place. Start
the selected version with its own store. Keep the existing
version 1 store with its installed revision. For this version, choose a fresh
store name and use a newly prepared report from the ledger to populate it.

If an installer is interrupted, `"$dashboard" exec --help` checks the current
selection. After confirming no installer is running, remove an abandoned
`.update-lock` and its incomplete `.install.*` directory if necessary. A
directory under `versions` without a sealed mode is ineligible for selection.
Check that it is inactive and finish a fresh install from the same verified
revision.

### Configure trusted HTTPS and start the hub

Keep the dedicated issuer key and certificate in the owner-only store
directory as `issuer-key.pem` and `issuer.pem`, both mode `0600`. Use a
dedicated CA with server TLS trust and a DNS constraint for
`.workstream.localhost`. The hub creates a new, short-lived leaf with one
exact hostname per launch. Use the printed hostname with its port.

Choose a name unused even when compared without letter case. Use the
protected issuer command in an installed version that supports these setup
helpers. The command checks the physical store path, ownership and effective
access before creating the issuer. It refuses an existing name, including a
case alias on a case-insensitive volume. If initial setup was interrupted,
leave the incomplete directory and choose a different unused name.

```sh
store_name=mac-dashboard
settings="$HOME/.vh-adlc-dashboard/stores-v2/$store_name"
"$dashboard" exec hub issuer --store "$store_name" --init
```

The launcher prints the public certificate path and fingerprint. Inspect
the installed CA with `/usr/bin/openssl x509 -in "$issuer_certificate" -noout -text`
using that public path. It must show certificate-signing usage, a critical
CA constraint with path length zero and a critical permitted DNS subtree
restricted to `.workstream.localhost` and excluded IPv4 and IPv6 address
identities. Keep the
key in the protected store.

Compare that SHA-256 fingerprint with the certificate you select in your
browser's trust settings. On macOS, the trusted owner can import the certificate
in Keychain Access and configure SSL trust. Firefox can use approved macOS
roots or import the same certificate in its own certificate settings. Keep the
key out of the browser and account trust store. For an existing store,
[renew the issuer while stopped](#renew-the-issuer-for-an-existing-store).
On the exact printed HTTPS origin, open the normally trusted
site's certificate details in your browser and read the site certificate's
expiry. Use `/usr/bin/openssl x509 -in "$settings/issuer.pem" -noout -enddate`
to compare the issuer's expiry. Restart before the earlier date. If the
issuer expires first, renew and verify it before restarting. After the
leaf cutoff, an existing or resumed browser session also loses access to
reports, chat links and sends. The owner socket remains independent of
HTTPS certificate expiry.
[Chromium local trust](https://chromium.googlesource.com/chromium/src/+/main/net/data/ssl/chrome_root_store/faq.md)
[Firefox certificate authority setup](https://support.mozilla.org/en-US/kb/setting-certificate-authorities-firefox)

```sh
repository="https://github.com/OWNER/REPOSITORY"
"$dashboard" exec hub serve --workspace local --workstream mac --source 'Mac workstream' --store "$store_name" --repository "$repository"
```

Use the repository URL prefix from the Mac ledger at first launch and on
restart. Keep the GitHub owner and repository spelling exactly as it appears
in that URL, including letter case.
A store started without a repository needs a new store name for Markdown publication. Open the
printed HTTPS URL and sign in as `owner` with that
run's browser password. Keep the administrator secret for the owner terminal.
It goes into the hidden prompt for each owner command. Stop the hub with
Ctrl-C. The prior report and receipts survive restart. Activate a new grant
with the current CLI and current hub, publish a report and
[pair each current question again](#pair-a-question) to enable its link.
After ordinary Mac sleep, the same running hub restores eligible
links on the next successful refresh. If a report expires before wake, the
dashboard keeps its questions and answer channels visible. Continue the chat
in its native app.

### Prepare and publish a report

Give the orchestrator the path to its owner-managed preparation record.
For a new exchange, use a protected `.yaml` file with one field per line, the
two accounts' actual numeric UIDs and a physical exchange directory. An
existing exchange can keep its explicit protected JSON path.

```yaml
enabled: true
ownerUid: 501
harnessUid: 502
workspaceId: local
workstreamId: mac
source: Mac workstream
exchangeRoot: /absolute/protected/exchange
```

Keep the record mode `0600`, owned by the trusted owner. Give the harness a
named file ACL for `read,readattr,readsecurity` and a named directory ACL for
`search,readattr,readsecurity` where needed. Place it in a separate
owner-controlled directory. The exchange root is mode `0700` and belongs to
the harness. Give the owner a named ACL for
`list,search,readattr,readsecurity`. For example, with the corresponding
short account name in `owner_account`, the harness can use
`chmod +a "user:$owner_account allow list,search,readattr,readsecurity" "$exchange"`.
The two paths need physical, non-replaceable ancestors. Use a protected shared
location or an account tree with the required traversal already in place.
Enable only this workstream's binding. Before using it with live data,
check that a third, unrelated non-admin UID cannot traverse the exchange
or read its bundles.

After its normal status pass, the orchestrator runs `hub prepare --config
FILE --bundle` from its installed plugin with observed report data on stdin.
To carry verified GitHub states with a Markdown ledger, send one JSON object with
`repository`, `markdown` and `references` instead of a typed report. The repository
must match the ledger URL. Each reference has a positive `number`, a `kind`
of `issue` or `pull-request`, and the observed `state`. Use `unknown` when a
known item's check failed and an empty array when no items were checked. The
command uses the supplied observations without contacting GitHub. Start the hub
with `--repository` set to the same canonical repository URL for either Markdown mode.
Plain Markdown takes the repository spelling from the ledger URL.
For checked observations, use that same spelling in the `repository` field.
The publisher refuses a newly prepared Markdown report if the store's
repository differs, including by letter case, or is unset.
Earlier reports with no recorded repository can still link full matching GitHub URLs.
If exact choice replies in the ledger name different channels, the dashboard
shows each channel beside its reply. On its own indented line before the
optional reply, put `Authorization: <what this allows>` with the relevant choice.

```markdown
A: Update the guide.
   Authorization: Change README and the workflow guide.
   Reply in "Worker": "update the guide"
```

```sh
bun "$workstream_cli" hub prepare --config "$prepare_record" --bundle \
  --markdown-observations --workspace local --workstream mac --source 'Mac workstream' \
  --ledger-url "$ledger_url" --observed-at "$observed_at" < "$observed_markdown_json"
```

An explicit dashboard request adds `--requested` and returns the completed
path and SHA-256. A routine pass is quiet. Look under the exchange root for
`report-*` directories containing `report.jsonl` and `report.sha256`. The
Mac Markdown adapter also accepts `--markdown --workspace ID --workstream ID
--source LABEL --ledger-url URL --observed-at TIME` with the observed ledger
text on stdin. The adapter does not fetch the ledger.

Use a mode-`0700` input directory in private owner storage. Select one completed
bundle and confirm its path and checksum. Keep that digest in `bundle_sha256`.
Give `--to` a new private file path and pass the retained digest to `--sha256`.
An interruption before the final path appears leaves it available for retry.
If it already exists after an interruption, compare its checksum with the
selected bundle before publishing. The copy command never replaces it.

Use the active grant for routine publication. Check it with
`hub status --workspace local --workstream mac`. If status shows
`grantId: null`, run `hub activate --workspace local --workstream mac`
and confirm the grant. Activate again only to deliberately replace it.
A confirmed replacement retires existing chat links and outstanding
publication attempts immediately. Keep publication on the current grant
to retain those links if you cancel at preview.

```sh
"$dashboard" exec hub copy --config "$prepare_record" --bundle "$bundle" --to "$private_report" --sha256 "$bundle_sha256"
"$dashboard" exec hub publish --workspace local --workstream mac < "$private_report"
```

The default grant accepts observations up to two hours old. Review the
binding and full report in the terminal, then enter `yes` to publish those
bytes. The [publication contract](../../../../docs/specs/workstream-gui.md#preparation-and-publishing)
defines four plain terminal outcomes. The labels below use ASCII by default.
On a Unicode-capable controlling terminal, add `--unicode` to `hub publish`
for `∅`, `✓`, `✗` and `›` respectively. Both modes keep the words and JSON
records identical.

- `SKIP Publish cancelled` means confirmation ended before submission.
- `OK Publish committed` prints the committed revision.
- `FAIL Publish refused` gives a safe reason to correct before another attempt.
- `> Publish uncertain` means the request may have committed. Look up the
  receipt using the original store, grant and event IDs from the `attempt`
  record before deciding whether to retry.

```sh
"$dashboard" exec hub receipt --workspace local --workstream mac \
  --store "$store_id" --grant "$grant_id" --event "$event_id"
```

A `not_found` receipt is an observation at lookup time. A pending attempt
can still commit. Leave completed bundles and staging from other invocations
in the protected exchange.

### Renew the issuer for an existing store

Stop the hub and any protected reader using this issuer, then let any
in-flight start finish. Keep the existing store
name and repository. Use the protected issuer command while stopped.

```sh
"$dashboard" exec hub issuer --store "$store_name" --renew
```

The launcher verifies the replacement pair in protected staging, keeps the
previous pair, and reports only the new public certificate path and
fingerprint. If the operation is interrupted, keep the hub stopped and run
the same command to resume the validated staged pair. If it reports that
the replacement cannot be resumed, keep the hub stopped and restore the
retained previous pair in this same store.

```sh
"$dashboard" exec hub issuer --store "$store_name" --restore-previous
```

The launcher checks the interrupted operation record and retained pair before
restoring it. If restoration is interrupted, rerun `--restore-previous` for
that same store. If its retained pair or operation record cannot be verified,
leave the store stopped. Startup refuses an incomplete operation or mismatched
pair. Check the restored public certificate's expiry using
`/usr/bin/openssl x509 -in "$issuer_certificate" -noout -enddate`, with
`issuer_certificate` set to the path the launcher printed. If the restored
issuer has expired, keep both services stopped and run `--renew` again on
the same store. After either successful path with a currently valid issuer,
verify the printed fingerprint and establish
browser trust before restarting the same store. Check a renewed CA for the
same constraints as a newly installed CA. Verify its retained report
and original receipt. After a successful renewal, remove the retired trust entry. A new grant,
publication and pairing restore live links.

### Pair a question

Run the current CLI with the current hub to pair or unpair either provider.
The preceding CLI and hub can still work together on their original store.

Copy the verified connection URL from the Claude terminal's Remote Control
status panel. Use its clean `https://claude.ai/code/...` address. Review the exact
question, its current publication, and the canonical destination in the
terminal before answering `yes`. **Open Claude connection** opens that
verified connection. Check the conversation currently active in its Claude
terminal before replying. The browser can retain earlier displayed history
when the terminal switches conversations.
[Claude Remote Control](https://code.claude.com/docs/en/remote-control#what-connected-devices-see)

```sh
"$dashboard" exec hub pair --workspace local --workstream mac --question "$question_id" --url "$claude_url"
```

For a Codex desktop chat on this Mac, open the intended chat and use
**Copy chat deep link** (Command-Option-L). Check that the copied link opens
that same chat. Use the resulting `codex://threads/<uuid>` link:

```sh
"$dashboard" exec hub pair --workspace local --workstream mac --question "$question_id" --provider codex --url "$codex_url"
```

The browser may ask you to open the ChatGPT desktop app. The question and
its recorded answer channel remain available if you decline or the app is
unavailable. [Codex desktop commands](https://learn.chatgpt.com/docs/reference/commands)

Use `hub unpair --workspace local --workstream mac --question "$question_id"`
to disable that link or `hub withdraw --workspace local --workstream mac` to
end the grant. After a new publication, confirm each destination again. A
stale question remains readable with the recorded answer channel and its
choices. [Claude Remote Control](https://code.claude.com/docs/en/remote-control)

Transfer and administration records are JSON lines with schema version 1.
`copy` reports `copied` with its SHA-256 or `refused` with `invalid_bundle` and exit 2. The owner commands
report `activated`, `withdrawn`, `paired`, `unpaired` or `current` on success
and `refused` with a reason when the operation is denied.

If an administration command reports `unconfirmed`, run `hub status` with the
same workspace and workstream before confirming another change. Add
`--question "$question_id"` to check the pairing and destination for an
eligible current question. Compare the returned store, grant, revision and
question IDs with the uncertain request. An expired report refuses with
`expired_report`. A replacement can give a newer status for a reused
question ID, or a conflict if it arrives during lookup. Return to the
current dashboard after either case and confirm a pairing only for an
eligible current question. Status shows the presently effective pairing.
A `null` destination means the question currently has no enabled link, even
when the record includes a pairing ID from a removal.
Even with matching IDs and destination, another operation may have created
the current pairing. Status carries no receipt for the earlier request.

### Verify the installed private dashboard

Run the verifier and both catalog rehearsals in a disposable non-admin
macOS account with no access to the production owner's credentials, trust
settings, dashboard state, keys or socket. Use a standalone protected clone
inside the verification account's real home. Bring in the independently
verified candidate and comparison base from a protected source. The source
owner records the two full SHAs before transfer. Derive the base there
with `dashboard_git merge-base "$candidate" origin/main`.
Import both commit objects in the approved clone or bundle. A full-history
candidate bundle can already contain the base as an ancestor. Check it
explicitly. Set `candidate` and `base` to the recorded full SHAs. Use
replacement-disabled Git reads. The aggregate runs from a new verified
detached checkout of the exact candidate. Keep the clone and dependencies under this account's
control and inaccessible to the workstream harness.

The fixture seeds synthetic sessions, a delivery, choices and disposable
pairings. A trusted HTTPS read of the Fresh report and populated queue
verifies readiness. Set `runtime` to the verified physical Bun executable
and `node_runtime` to the absolute physical Node executable from the
approved installation in this account. Set `node_sha256` to the verified
artifact digest and `npm_cli` to the absolute npm CLI path from that
installation. Verify Node before browser setup and carry its exact path
into the aggregate. Set `candidate` to the selected full SHA, confirm
`dashboard_git rev-parse --verify HEAD` prints it.
Confirm `dashboard_git cat-file -t "$base"` prints
`commit` and `dashboard_git merge-base --is-ancestor "$base" "$candidate"`
succeeds. The disposable checkout does not need an `origin/main` ref.
Create the temporary dependencies and captures outside that checkout.

```sh
qa=$(mktemp -d "$HOME/.vh-workstream-qa.XXXXXX") || exit 2
printf '%s\n' "Disposable dependency root: $qa"
/usr/bin/stat -f '%u:%d:%i' "$qa"
case "$node_runtime" in /*) ;; *) exit 2 ;; esac
test -f "$node_runtime" && test -x "$node_runtime" && test ! -L "$node_runtime" || exit 2
node_dir=${node_runtime%/*}
test "$(cd -P -- "$node_dir" && pwd -P)" = "$node_dir" || exit 2
actual_node_sha=$(/usr/bin/shasum -a 256 "$node_runtime") || exit 2
test "${actual_node_sha%% *}" = "$node_sha256" || exit 2
/usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin LC_ALL=C "$node_runtime" --version || exit 2
export WORKSTREAM_VERIFY_NODE="$node_runtime"
npm_userconfig=$(mktemp "$qa/npm-user.XXXXXX") || exit 2
npm_globalconfig=$(mktemp "$qa/npm-global.XXXXXX") || exit 2
chmod 400 "$npm_userconfig" "$npm_globalconfig" || exit 2
fixture_npm() (
  cd "$qa" || exit 2
  /usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin LC_ALL=C \
    "$node_runtime" "$npm_cli" --userconfig "$npm_userconfig" --globalconfig "$npm_globalconfig" --prefix "$qa" "$@"
)
fixture_npm install --save-exact typescript@7.0.2 @types/node@26.6.11 bun-types@1.4.5 playwright-core@1.65.1
unset WORKSTREAM_CHROMIUM WORKSTREAM_FIREFOX WORKSTREAM_SKIP_FIREFOX WORKSTREAM_FIXTURE_CA_DIR
export WORKSTREAM_VERIFY_TSC="$qa/node_modules/typescript/bin/tsc"
export WORKSTREAM_VERIFY_TYPES="$qa/node_modules/@types"
export WORKSTREAM_VERIFY_BUN_DECLARATION="$qa/node_modules/bun-types/index.d.ts"
export PLAYWRIGHT_BROWSERS_PATH="$qa/browsers"
/usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin LC_ALL=C \
  PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_BROWSERS_PATH" \
  "$node_runtime" "$qa/node_modules/playwright-core/cli.js" install --no-shell chromium firefox
fixture_config=$(mktemp "$qa/verification-bunfig.XXXXXX")
printf '[install]\nauto = "disable"\n' > "$fixture_config"
chmod 400 "$fixture_config"
fixture_bun() (
  cd "$qa" || exit 2
  /usr/bin/env -i HOME="$HOME" PATH=/opt/homebrew/bin:/usr/bin:/bin LC_ALL=C \
    GIT_NO_REPLACE_OBJECTS=1 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
    PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_BROWSERS_PATH" \
    WORKSTREAM_VERIFY_TSC="$WORKSTREAM_VERIFY_TSC" WORKSTREAM_VERIFY_TYPES="$WORKSTREAM_VERIFY_TYPES" \
    WORKSTREAM_VERIFY_BUN_DECLARATION="$WORKSTREAM_VERIFY_BUN_DECLARATION" \
    WORKSTREAM_VERIFY_BUN_CONFIG="$fixture_config" WORKSTREAM_VERIFY_NODE="$node_runtime" \
    WORKSTREAM_INSTALLED_SCRIPTS="${WORKSTREAM_INSTALLED_SCRIPTS:-}" \
    "$runtime" --config="$fixture_config" --no-env-file --no-install "$@"
)
(
  set -eu
  source="$PWD"
  snapshot="$qa/aggregate-source"
  dashboard_git clone --no-local --no-checkout "$source" "$snapshot"
  snapshot_git() { dashboard_git -C "$snapshot" "$@"; }
  check_snapshot_clean() {
    snapshot_status=$(snapshot_git status --porcelain) || return 2
    snapshot_untracked=$(snapshot_git ls-files --others) || return 2
    test -z "$snapshot_status" && test -z "$snapshot_untracked"
  }
  snapshot_git checkout --detach "$candidate"
  test "$(snapshot_git rev-parse --verify HEAD)" = "$candidate"
  check_snapshot_clean
  snapshot_git -c core.quotePath=false ls-tree -r --full-tree "$candidate" > "$qa/aggregate-inputs.txt"
  test -s "$qa/aggregate-inputs.txt"
  while IFS=$'\t' read -r entry driver_path; do
    IFS=' ' read -r mode type expected <<< "$entry"
    case "$mode:$type" in 100644:blob|100755:blob) ;; *) exit 2 ;; esac
    test -f "$snapshot/$driver_path"
    test ! -L "$snapshot/$driver_path"
    if [ "$mode" = 100755 ]; then
      test -x "$snapshot/$driver_path"
    else
      test ! -x "$snapshot/$driver_path"
    fi
    test "$(snapshot_git hash-object --no-filters "$snapshot/$driver_path")" = "$expected"
  done < "$qa/aggregate-inputs.txt"
  fixture_bun "$snapshot/tests/vh-adlc/workstream/verify.ts" "$qa/node_modules/playwright-core/index.mjs" "$qa/captures/$candidate"
  check_snapshot_clean
  fixture_bun "$snapshot/tests/vh-adlc/workstream/verify.ts" "$qa/node_modules/playwright-core/index.mjs" "$qa/captures/$candidate/aggregate-repeat"
  check_snapshot_clean
)
```

The aggregate runs from the verified disposable checkout. Its tracked files
match the original blobs and its inventory excludes all untracked files,
including ignored Bun and TypeScript configuration in the source checkout.
The aggregate verifier snapshots the checked-in candidate through both
marketplace catalogs. It checks the complete extracted package and marketplace
inventory, Git executable bits and original blob IDs before creating its
synthetic commit or running the archived launcher. This also catches archive
attributes that change extracted files despite a clean checkout. It checks
TypeScript and the launcher, builds the browser
and CLI bundles, and runs local tests and browser journeys. The aggregate
uses the workstream TypeScript solution's build-mode `--noEmit` check and
keeps each project's incremental metadata in the disposable verification
directory. The repeat run checks that the original checkout stays clean.
The verifier also checks launcher and JavaScript syntax. The pinned
physical Node executable runs the TypeScript compiler and browser driver
syntax checks. Save both
generated files, `package.json` and `package-lock.json`, with the verification
record. To repeat in a fresh dependency directory, copy both files there and
run `fixture_npm ci` before installing the pinned browser builds. Record the Bun
and TypeScript versions, candidate source commit and synthetic marketplace
commit separately.
The harness stops its hubs and browsers, removes their disposable roots
and keeps the captures in `$qa`. Keep `$qa` through the aggregate, both
exact catalog runs, any visual captures and evidence export. Each browser
run cleans its own hub and profile separately. The fixture uses disposable
browser profiles and explicit fixture-only certificate trust. Chromium runs the
full Playwright build so the fixture can load its profile trust store. The verifier checks
that no fixture connects to a real Claude session. Review the populated,
empty, stale, recovered, and restarted captures in both browser sizes.
Use 320 × 568 and 844 × 390 to check long choices, reply text and available
actions in both engines. Review the rendered desktop and phone states using
the [pinned review procedure](https://github.com/vercel-labs/agent-skills/blob/1a2c79d4e6c4a2283dc2c614b6538cbe1ed5ca62/skills/web-design-guidelines/SKILL.md)
and [selected interface rules](https://github.com/vercel-labs/web-interface-guidelines/blob/434b7f91364665f2f733b310ec54809bf8f37937/command.md).
Record the candidate, browser, viewport and findings. Verify keyboard and
touch access, visible focus, semantic controls and accessible names,
contrast, overflow, empty states and reduced motion where applicable.

Use the disposable issuer produced by the installed command to verify both
browser trust setups. Check the installed CA's constraints and show that a
valid leaf inside `workstream.localhost` succeeds. Matching leaves outside
that DNS namespace and for IPv4 and IPv6 loopback identities must fail
before HTTP.

Run the browser driver's `--hub-tls-cutoff` mode with the same pinned
browsers and an empty capture directory. It creates a short-lived issuer
and uses disposable trust in each engine. Compare each browser's served
leaf expiry with the issuer, then check that a new browser process refuses
the same origin after expiry without receiving an HTTP response. An
already-open page in each engine reconnects after cutoff. It must keep the
last report and read time, show Stale and disable native chat links. If TLS
resumes, the expired origin returns a certificate-expired response without
a report or redirect. The owner socket checks the current report and pairing
independently of TLS. Keep
`tls-cutoff.json` and the stale page captures with the exact source SHA.

In both protected legacy modes,
verify that the replacement server on a retired port responds at its own
trusted identity without receiving the reader's authorization. Then visit
the retired hostname and require certificate refusal before HTTP.

#### Verify matched-version store recovery

Use the protected exact-candidate checkout and the verified Bun runtime and
configuration from the preceding setup. Import the full commit object for the
preceding compatible payload alongside the candidate. At the Mac milestone,
use `a6886b6f538ca377956f51431f9a48ac3bf754d3` as the preceding payload.

```sh
preceding=a6886b6f538ca377956f51431f9a48ac3bf754d3
dashboard_git cat-file -e "$preceding^{commit}"
/usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin LC_ALL=C \
  WORKSTREAM_MATCHED_PREDECESSOR="$preceding" \
  WORKSTREAM_VERIFY_BUN_CONFIG="$fixture_config" \
  "$runtime" --config="$fixture_config" --no-env-file --no-install \
  test "$PWD/tests/vh-adlc/workstream/hub-install.test.ts" \
  --test-name-pattern 'exact installed versions reopen'
```

The test selects both sealed payloads, publishes a distinct fixture report to
each store and then reselects each payload. Require a stale view with the exact
original report over trusted loopback HTTPS and the same receipt bytes over
the authenticated owner socket. The test prints both revisions and the report
and receipt SHA-256 digests.

#### Verify both exact catalog installs

Stay in the same disposable verification account and protected exact-candidate
checkout. Keep the `fixture_bun` function, its trusted configuration and the
same verified runtime and dependencies. Use it for every acceptance driver
and build so local Bun settings cannot add preloads. Keep the synthetic
aggregate result separate. This rehearsal extracts its browser driver from
the genuine Git commit and records each catalog separately. Use both pinned
Playwright browser builds with no executable overrides and no skipped
engine. Record each engine's executable and captures under its catalog.
Keep any overridden run separate from the installed proof. For each browser,
record the fixture issuer's public SHA-256 fingerprint, the profile trust
method and the observed TLS issuer. The planned acceptance driver writes
these to `tls-trust.json` for both engines. In the first visit a fresh profile
without the issuer must reject the serving origin before HTTP. In the second,
a distinct profile with only that fixture issuer added must reach the same
origin with normal certificate validation. Keep the account trust store
outside this rehearsal.

```sh
(
  set -eu
  umask 077
  unset WORKSTREAM_CHROMIUM WORKSTREAM_FIREFOX WORKSTREAM_SKIP_FIREFOX WORKSTREAM_FIXTURE_CA_DIR
  run=$(mktemp -d "$HOME/.vh-workstream-catalog.XXXXXX")
  printf '%s\n' "Disposable installation root: $run"
  /usr/bin/stat -f '%u:%d:%i' "$run"
  dashboard_git clone --no-local --no-checkout "$PWD" "$run/marketplace"
  chmod 700 "$run/marketplace"
  source_git() { dashboard_git -C "$run/marketplace" "$@"; }
  source_git cat-file -e "$candidate^{commit}"
  source_git cat-file -e "$base^{commit}"
  mkdir -m 700 "$run/driver"
  source_git archive "$candidate" tests/vh-adlc/workstream > "$run/driver.tar"
  /usr/bin/tar -xf "$run/driver.tar" -C "$run/driver"
  source_git ls-tree -r --full-tree "$candidate" -- tests/vh-adlc/workstream > "$run/driver-files.txt"
  test -s "$run/driver-files.txt"
  while read -r mode type expected driver_path; do
    case "$mode:$type" in 100644:blob|100755:blob) ;; *) exit 2 ;; esac
    test -f "$run/driver/$driver_path"
    test ! -L "$run/driver/$driver_path"
    test "$(source_git hash-object --no-filters "$run/driver/$driver_path")" = "$expected"
  done < "$run/driver-files.txt"
  package=plugins/vh-adlc/scripts/workstream
  source_git cat-file blob "$candidate:$package/launch.sh" > "$run/launcher.sh"
  test "$(source_git hash-object --no-filters "$run/launcher.sh")" = "$(source_git rev-parse "$candidate:$package/launch.sh")"
  fixture_bun -e '
    console.log(JSON.stringify({
      schemaVersion: 1, workspaceId: "local", workstreamId: "mac",
      source: "Mac workstream", observedAt: new Date().toISOString(),
      historyCoverage: "unknown", sessions: [], deliveries: [], decisions: [],
      questions: [{
        id: "fixture-question", sessionId: null, title: "Ship the fixture?",
        reason: "Confirm the local dashboard can display a new report.",
        target: null, channel: null,
        options: [{ id: "wait", label: "Wait", detail: "Read the report first." }],
      }],
    }));
  ' > "$qa/seed.json"
  for catalog in claude codex; do
    root="$run/$catalog"
    mkdir -p "$qa/captures/$candidate"
    captures=$(mktemp -d "$qa/captures/$candidate/$catalog.XXXXXX")
    printf '%s\n' "Candidate $candidate, $catalog captures: $captures"
    /bin/bash -p "$run/launcher.sh" --fixture "$root" install "$catalog" "$run/marketplace" "$candidate" "$runtime"
    test "$(cat "$root/current")" = "$candidate"
    /bin/bash -p "$root/launch.sh" --fixture "$root" exec --help
    /bin/bash -p "$root/launch.sh" --fixture "$root" exec hub prepare < "$qa/seed.json" > "$captures/prepared.jsonl"
    fixture_bun -e '
      const { isDeepStrictEqual } = await import("node:util");
      const expected = await Bun.file(process.argv[1]).json();
      const raw = await Bun.file(process.argv[2]).text();
      const lines = raw.split("\n");
      if (lines.length !== 2 || lines[1] !== "") process.exit(1);
      const record = JSON.parse(lines[0]);
      if (!isDeepStrictEqual(record, { schemaVersion: 1, command: "prepare", status: "prepared", report: expected })) {
        process.exit(1);
      }
    ' "$qa/seed.json" "$captures/prepared.jsonl"
    /usr/bin/shasum -a 256 "$captures/prepared.jsonl" > "$captures/prepared.sha256"
    selected="$root/versions/$candidate/scripts/workstream"
    fixture_bun build "$selected/cli.ts" --target=bun --outfile "$captures/cli-bundle.js"
    fixture_bun build "$selected/dashboard.ts" --target=browser --outfile "$captures/dashboard-bundle.js"
    WORKSTREAM_INSTALLED_SCRIPTS="$selected" fixture_bun "$run/driver/tests/vh-adlc/workstream/browser-smoke.mjs" \
      "$qa/node_modules/playwright-core/index.mjs" "$captures" --hub
    test -s "$captures/tls-trust.json"
    fixture_bun -e '
      const results = await Bun.file(process.argv[1]).json();
      for (const engine of ["chromium", "firefox"]) {
        const record = results[engine];
        if (!record?.rejectedBeforeTrust || !record?.authenticatedAfterTrust ||
            !record?.issuerSha256 || !record?.tlsIssuer || !record?.trustMethod) process.exit(1);
      }
    ' "$captures/tls-trust.json"
    for engine in chromium firefox; do
      test -s "$captures/$engine-populated.png"
      executable=$(fixture_bun -e '
        const { pathToFileURL } = await import("node:url");
        const playwright = await import(pathToFileURL(process.argv[1]).href);
        process.stdout.write(playwright[process.argv[2]].executablePath());
      ' "$qa/node_modules/playwright-core/index.mjs" "$engine")
      test -x "$executable"
      printf '%s\t%s\t%s\n' "$engine" "$executable" "$captures/$engine-populated.png"
    done > "$captures/browsers.tsv"
  done
)
```

Keep the output digest, genuine source SHA and capture paths for each catalog.
The browser fixture signs in over trusted HTTPS using a disposable profile.
The candidate code is loaded from the sealed install. The browser driver
comes from the protected archive of the same commit.

After the last use of a disposable root and evidence export, stop its
processes. Set `cleanup_root` to the exact printed catalog or dependency
root and `creation_identity` to its recorded UID, device and inode. Use
the recorded value from creation, even when resuming in a fresh terminal.

```sh
(
  set -eu
  case "$cleanup_root" in
    "$HOME"/.vh-workstream-catalog.*|"$HOME"/.vh-workstream-qa.*) ;;
    *) exit 2 ;;
  esac
  if [ "$(/usr/bin/dirname "$cleanup_root")" != "$HOME" ]; then exit 2; fi
  if [ ! -d "$cleanup_root" ] || [ -L "$cleanup_root" ] || [ ! -O "$cleanup_root" ]; then exit 2; fi
  current_identity=$(/usr/bin/stat -f '%u:%d:%i' "$cleanup_root")
  if [ "$current_identity" != "$creation_identity" ]; then exit 2; fi
  /usr/bin/find -P "$cleanup_root" -type d -exec /bin/chmod u+wx {} +
  /bin/rm -r -- "$cleanup_root"
)
```

The browser driver normally stops its hub and removes its owned profile when
it exits. If force-termination leaves a browser fixture behind, discard the
disposable verification environment after retaining captures.

#### Capture the candidate and a compatible base

Keep the recorded catalog installation root and `$qa` from the preceding
section. Set `run` to the verified catalog root printed during that run.
Verify it is still the protected root with the recorded owner, device and
inode. The protected candidate driver is the shared test harness for this
comparison. It loads the separately sealed candidate or base app assets.
Use the already verified `base` SHA from the protected source.
Record the candidate driver SHA, its archive digest, both app SHAs, the
catalog, browser build, viewport, theme and the input digests.

This comparison uses `--hub-visual` and `--legacy-visual` from the verification
tasks in the spec. The synthetic legacy fixture uses a recording sender.
It captures the open send confirmation, affected Copy and Send controls,
and the explanation for a blocked reply. The catalog exercise already generated `$qa/seed.json`. Build
one prepared visual fixture with the candidate's launcher and reuse its
bytes. The example uses the Codex catalog. Repeat for Claude where an
additional catalog comparison is required.

```sh
(
  set -eu
  umask 077
  unset WORKSTREAM_CHROMIUM WORKSTREAM_FIREFOX WORKSTREAM_SKIP_FIREFOX WORKSTREAM_FIXTURE_CA_DIR
  catalog=codex
  marketplace="$run/marketplace"
  source_git() { dashboard_git -C "$marketplace" "$@"; }
  source_git cat-file -e "$base^{commit}"
  source_git merge-base --is-ancestor "$base" "$candidate"
  package=plugins/vh-adlc/scripts/workstream
  playwright="$qa/node_modules/playwright-core/index.mjs"
  head_root="$run/$catalog"
  test "$(cat "$head_root/current")" = "$candidate"
  /bin/bash -p "$head_root/launch.sh" --fixture "$head_root" exec --help >/dev/null
  head_scripts="$head_root/versions/$candidate/scripts/workstream"

  mkdir -p "$qa/captures/$candidate"
  visual_run=$(mktemp -d "$qa/captures/$candidate/$catalog-visual.XXXXXX")
  printf '%s\n' "Visual proof: $visual_run"
  driver_root="$visual_run/driver"
  mkdir -m 700 "$driver_root"
  source_git archive "$candidate" tests/vh-adlc/workstream > "$visual_run/driver.tar"
  /usr/bin/tar -xf "$visual_run/driver.tar" -C "$driver_root"
  source_git ls-tree -r --full-tree "$candidate" -- tests/vh-adlc/workstream > "$visual_run/driver-files.txt"
  test -s "$visual_run/driver-files.txt"
  while IFS=$'\t' read -r entry driver_path; do
    IFS=' ' read -r mode type expected <<< "$entry"
    case "$mode:$type" in 100644:blob|100755:blob) ;; *) exit 2 ;; esac
    test -f "$driver_root/$driver_path"
    test ! -L "$driver_root/$driver_path"
    test "$(source_git hash-object --no-filters "$driver_root/$driver_path")" = "$expected"
  done < "$visual_run/driver-files.txt"
  driver="$driver_root/tests/vh-adlc/workstream/browser-smoke.mjs"
  make_visual_seed() {
    fixture_bun -e '
      const seed = await Bun.file(process.argv[1]).json();
      const current = process.argv[2] === "current";
      seed.observedAt = "2026-11-30T12:00:00.000Z";
      seed.sessions = [{ id: "worker", name: "Mac fixture worker", state: "active",
        checkedAt: seed.observedAt, activity: "Reviewing the fixture", blockers: [],
        next: "Verify the report", owner: "Fixture", host: "Mac", harness: "Codex" }];
      seed.sessions.push({ ...seed.sessions[0], id: "archive", name: "Archived worker", state: "done", activity: "Archived" });
      const question = seed.questions[0];
      question.sessionId = "worker";
      question.channel = "Worker";
      question.options = [
        { id: "wait", label: "Wait", detail: "Read the report first.", reply: "wait  for checks",
          authorization: "Read only", recommended: true },
        { id: "park", label: "Park", detail: "Leave the work open.", reply: "park" },
      ];
      seed.deliveries = [{ id: "change", title: "PR #42", recordedAt: "2026-11-29T00:00:00.000Z",
        detail: "Recorded delivery", source: "https://github.com/example/dashboard-fixture/pull/42" }];
      seed.decisions = [{ id: "schedule", title: "Review scheduled", detail: "Check at the next pass",
        recordedAt: "2026-11-29T12:00:00.000Z" }];
      if (current) {
        seed.sessions[1].archived = true;
        question.options[0].replyChannel = "Worker";
        question.options[1].replyChannel = "Coordinator";
        seed.deliveries[0].recordedPrecision = "day";
        seed.referenceRepository = "https://github.com/example/dashboard-fixture";
        seed.references = [{ kind: "pull-request", number: 42, state: "merged" }];
      }
      console.log(JSON.stringify(seed));
    ' "$qa/seed.json" "$1"
  }
  cat > "$visual_run/legacy.md" <<'LEDGER'
## Sub-sessions

| Feature | State | Next step |
| --- | --- | --- |
| Fixture | active | Read the report |

## Open decisions

- **Choose a valid reply.**
  A: Review first. Reply in "Worker": "wait  for checks".
  B: Park the change. Reply in "Worker": "park".

- **Read the blocked reply.**
  A: Review first. Reply in "Worker": "wait".
  B: Park the change. Reply in "": "park".
LEDGER
  printf '\n- **Read the reply with a hidden character.**\n  A: Review first. Reply in "Worker": "wait\342\200\213now".\n' >> "$visual_run/legacy.md"
  for format in shared current; do
    make_visual_seed "$format" > "$visual_run/$format.seed.json"
    /bin/bash -p "$head_root/launch.sh" --fixture "$head_root" exec hub prepare \
      < "$visual_run/$format.seed.json" > "$visual_run/$format.prepared.jsonl"
    fixture_bun -e '
      const reportPath = process.argv[1];
      const legacyLedgerPath = process.argv[2];
      const prepared = await Bun.file(reportPath).json();
      if (prepared.schemaVersion !== 1 || prepared.status !== "prepared") process.exit(1);
      const wallAt = new Date(Date.parse(prepared.report.observedAt) + 1000).toISOString();
      console.log(JSON.stringify({ reportPath, legacyLedgerPath, wallAt, elapsedMs: 0 }));
    ' "$visual_run/$format.prepared.jsonl" "$visual_run/legacy.md" > "$visual_run/$format.input.json"
  done
  chmod 400 "$visual_run/"{shared,current}.{prepared.jsonl,input.json} "$visual_run/legacy.md"
  /usr/bin/shasum -a 256 "$visual_run/driver.tar" "$visual_run/driver-files.txt" "$visual_run/"{shared,current}.{prepared.jsonl,input.json} \
    "$visual_run/legacy.md" > "$visual_run/digests.txt"
  printf '%s\n' "Driver and head: $candidate" "Base: $base" "Catalog: $catalog" > "$visual_run/revisions.txt"

  capture_failed=0
  capture_screen() {
    local side="$1" surface="$2" scripts="$3" mode="$4" input="$5" capture_status
    if WORKSTREAM_INSTALLED_SCRIPTS="$scripts" fixture_bun "$driver" "$playwright" \
        "$visual_run/$side-$surface" "$mode" "$input"; then
      printf '%s\n' "$surface captured" >> "$visual_run/$side-results.txt"
    else
      capture_status=$?
      if [ "$side" = base ] && [ "$capture_status" = 4 ]; then
        printf '%s\n' "$surface incompatible at $base. See its captured driver finding." >> "$visual_run/base-results.txt"
      else
        printf '%s\n' "$surface failed with exit $capture_status" >> "$visual_run/$side-results.txt"
        capture_failed=1
      fi
    fi
  }
  base_available() {
    if source_git cat-file -e "$base:$package/$2" 2>/dev/null; then
      printf '%s\n' "$1 present at $base" >> "$visual_run/base-results.txt"
      return 0
    fi
    printf '%s\n' "$1 absent at $base" >> "$visual_run/base-results.txt"
    return 1
  }
  base_hub=no
  base_legacy=no
  if base_available hub hub-server.ts; then base_hub=yes; fi
  if base_available legacy reader.ts; then base_legacy=yes; fi

  capture_screen head hub "$head_scripts" --hub-visual "$visual_run/shared.input.json"
  capture_screen head hub-current "$head_scripts" --hub-visual "$visual_run/current.input.json"
  capture_screen head legacy "$head_scripts" --legacy-visual "$visual_run/shared.input.json"

  if [ "$base_hub" = yes ] || [ "$base_legacy" = yes ]; then
    if ! source_git cat-file -e "$base:$package/launch.sh" 2>/dev/null; then
      if [ "$base_hub" = yes ]; then printf '%s\n' "hub incompatible at $base. No sealed launcher." >> "$visual_run/base-results.txt"; fi
      if [ "$base_legacy" = yes ]; then printf '%s\n' "legacy incompatible at $base. No sealed launcher." >> "$visual_run/base-results.txt"; fi
    elif base_launcher=$(mktemp "$visual_run/base-launch.XXXXXX") &&
        source_git cat-file blob "$base:$package/launch.sh" > "$base_launcher" &&
        test "$(source_git hash-object --no-filters "$base_launcher")" = "$(source_git rev-parse "$base:$package/launch.sh")" &&
        base_root=$(mktemp -d "$run/visual-base-$catalog.XXXXXX") &&
        /bin/bash -p "$base_launcher" --fixture "$base_root" install "$catalog" "$marketplace" "$base" "$runtime" &&
        test "$(cat "$base_root/current")" = "$base" &&
        /bin/bash -p "$base_root/launch.sh" --fixture "$base_root" exec --help >/dev/null; then
      base_scripts="$base_root/versions/$base/scripts/workstream"
      if [ "$base_hub" = yes ]; then capture_screen base hub "$base_scripts" --hub-visual "$visual_run/shared.input.json"; fi
      if [ "$base_legacy" = yes ]; then capture_screen base legacy "$base_scripts" --legacy-visual "$visual_run/shared.input.json"; fi
    else
      capture_status=$?
      printf '%s\n' "Sealed base setup failed with exit $capture_status" >> "$visual_run/base-results.txt"
      capture_failed=1
    fi
  fi
  test "$capture_failed" = 0
)
```

The visual driver applies the same test wall and elapsed time to both apps
and browsers while TLS validation uses real time. The shared earlier-format
report compares common states. The current-format head capture covers
repository binding, observed GitHub state and choice-level channels. Record
which of these states the base cannot represent. If a base has a private
screen but cannot use the shared fixture contract, the driver returns 4
and records the exact reason in its output directory. `base-results.txt`
records each base surface's availability before the browser runs. The head
and base result files record the outcome of each attempted capture. An
unexpected failure leaves the other captures running and makes the block
exit nonzero. Capture all changed states at head and explain any state left
uncaptured. Include a head capture where the question
with the hidden character stays readable, the reply shows `U+200B`, and the
affected actions are disabled. In the legacy verification, submit a
reply from the valid question to the recording sender while the other
question still has a malformed choice. Compare the HTTP 202 and exact reply
bytes with the malformed question's HTTP 409 and no delivery.
Use a well-formed token saved from that question before a choice became
malformed for the 409 check. A separate submission without a token returns
422.

After both catalogs and all visual captures finish, export the evidence,
`package.json` and `package-lock.json`. Only then remove the recorded
protected installation root using the per-run cleanup above and the
disposable `$qa` dependency directory. Ordinary first start below creates
its own report directory and does not use these dependencies.

#### Open a seeded private dashboard

Use a disposable Mac owner account. Start with
[ordinary installation from the exact selected commit](#install-from-a-selected-marketplace-commit).
Use the independently verified pre-merge candidate imported into the
disposable owner's protected clone. Set `revision="$candidate"` and follow
that ordinary launch procedure with the verified runtime. The production
installation still uses an approved upstream revision. Set `dashboard="$HOME/.vh-adlc-dashboard/launch.sh"`.
Require `cat "$HOME/.vh-adlc-dashboard/current"` to match that exact commit
and `"$dashboard" exec --help` to pass before starting the hub. An installation
under a catalog fixture root does not set up this ordinary launcher.

Follow [the store and issuer setup](#configure-trusted-https-and-start-the-hub)
for a new store with workspace `local`, workstream `mac` and source
`Mac workstream`. Start the hub in one terminal and open its printed HTTPS
URL. In the second terminal, paste the block below. Enter the full candidate
commit you installed when prompted. The block checks that commit against the
current selection and verifies the launcher. The installed preparer creates
a fresh built-in fixture under its checked runtime, from its protected
installation.

```sh
(
  set -eu
  umask 077
  dashboard="$HOME/.vh-adlc-dashboard/launch.sh"
  printf '%s' 'Expected full candidate commit: '
  IFS= read -r candidate
  test "$(cat "$HOME/.vh-adlc-dashboard/current")" = "$candidate"
  "$dashboard" exec --help >/dev/null
  first_start_run=$(mktemp -d "$HOME/.vh-workstream-first-start.XXXXXX")
  printf '%s\n' "Disposable report directory: $first_start_run"
  "$dashboard" exec hub activate --workspace local --workstream mac
  "$dashboard" exec hub prepare --fixture-seed > "$first_start_run/prepared.jsonl"
  "$dashboard" exec hub publish --workspace local --workstream mac < "$first_start_run/prepared.jsonl"
)
```

The dashboard is ready when it shows Fresh and the question “Ship the fixture?”.
Use [the aggregate checks](#verify-the-installed-private-dashboard) for the
browser assertions. Stop the hub with Ctrl-C, close its browser, then remove
the disposable profile's issuer trust and discard the owned disposable
environment when finished.

Record the separate Mac rehearsals after obtaining the required access.

- With a distinct non-admin harness account, verify that it cannot traverse or
  change owner settings, installed code, runtime or socket, while the hub runs
  and after it stops. Exercise routine and requested bundles from that account.
  Verify the owner can copy each selected report and an unrelated account can
  neither traverse the exchange nor read a completed bundle.
- From a disposable owner account, follow the installation and first-start
  steps above. Open the printed HTTPS URL in a normally configured browser.
  Confirm an exact report at the terminal and check that the open dashboard
  shows it.
- Open a verified disposable Claude connection from a signed-in browser and
  check the provider-specific action and its conversation instruction. In the
  disposable terminal, switch to another existing conversation with `/resume`.
  Follow the same paired URL and record whether Claude stays connected.
  Do not infer the active conversation from browser history. Send no reply.
- Follow a disposable Codex link through the Mac app prompt. In each of Chrome and
  Firefox, select a different disposable Codex chat before clicking. Accept
  the app prompt and copy the newly selected chat's link without changing
  selection manually. Match the exact paired chat and verify neither chat
  received a new reply. Unpair and confirm the old link fails. Inspect
  keyboard focus and readability at 200 percent browser zoom.

The automated checks simulate wake with a report that stays eligible and with a
report that expires. While eligible, the next successful refresh restores the
same two destinations. After expiry, the question stays readable and the old
routes refuse. Both checks on physically sleeping hardware remain open as
[follow-up D-08](../../../../docs/specs/workstream-gui.md#deferred).

## Prototype reader

Run this from the vh-adlc checkout in a terminal on the Mac.

```sh
bun plugins/vh-adlc/scripts/workstream/cli.ts serve --demo
```

Open the loopback address printed by the command. Enter the printed username and
password in the browser prompt. The demo includes an active session, a blocker,
a question with copyable replies, and decisions attached to their sessions.
Stop the reader with Ctrl-C. Starting it again creates a new address and password.

## Read a local ledger

Create a rehearsal ledger from the repository fixtures and point the dashboard at it.

```sh
workstream_dir=$(mktemp -d)
workstream_cli=plugins/vh-adlc/scripts/workstream/cli.ts
workstream_fixtures=docs/internal/prototypes/workstream-page/fixtures
bun "$workstream_cli" init "$workstream_fixtures/ledger.md" \
  < "$workstream_fixtures/initial.json" > "$workstream_dir/ledger.md"
bun "$workstream_cli" serve --workstream queue-rehearsal --file "$workstream_dir/ledger.md"
```

From another terminal, use that same temporary directory to prepare the next ledger
revision. Install the prepared file only if publication succeeds. The open page picks
up the new revision at its next refresh.

```sh
bun "$workstream_cli" publish "$workstream_dir/ledger.md" \
  < "$workstream_fixtures/clear-startup-probe.json" > "$workstream_dir/next.md" &&
  mv "$workstream_dir/next.md" "$workstream_dir/ledger.md"
```

The publisher checks the expected revision and keeps the existing ledger text and
outcomes. Replaying the same batch returns identical Markdown. Use
`bun "$workstream_cli" read "$workstream_dir/ledger.md"` to see the typed snapshot.

## Read the live Mac workstream

```sh
unset VH_ADLC_WORKSTREAM_TOKEN
bun plugins/vh-adlc/scripts/workstream/cli.ts serve \
  --workstream mac-workstream --github 'michielvha/vh-adlc#179' --markdown-ledger
```

Open the printed address and sign in with the per-run password. The dashboard reads
the issue's sub-sessions, open decisions and dated history. A question appears
inside a session when its issue number identifies one session. Other questions
appear in the workstream section. A copy button appears when the ledger gives
exact reply text. The page shows the issue's update time and the last GitHub check
separately. While the page is open, the reader checks GitHub at most once every
90 seconds. A failed check keeps the last valid data and marks it stale.

The public Mac ledger works without a GitHub token. Private reads require an
installed version with protected HTTPS `exec serve` support. Check that the
selected payload offers this command before supplying the token-file path.
For earlier versions, open the authorized GitHub issue or native chat
directly. Clear any previously exported `VH_ADLC_WORKSTREAM_TOKEN` before
running the checkout reader.

With the supported installation, keep the fine-grained **Issues: read**
token for that repository in an owner-only file outside the checkout.
Use the named store with the issuer configured under
[trusted HTTPS](#configure-trusted-https-and-start-the-hub). The installed
reader prints its own trusted loopback HTTPS URL and sign-in for each run.
Use that URL with normal certificate validation. With no Claude send options,
the reader has no send endpoint and requires no Claude profile.

```sh
"$dashboard" exec serve \
  --workstream mac-workstream --github "$private_ledger" --markdown-ledger \
  --tls-store "$store_name" \
  --github-token-file "$github_token_file"
```

Set `private_ledger` to the authorized `OWNER/REPO#ISSUE` and
`github_token_file` to the protected absolute path. Use the same installed
token-file route when sending is enabled. A checkout from the supported
version refuses inherited tokens and token-file arguments. When switching to
an earlier payload, use the public reader without credentials or follow the
issue and native chat directly.

For a ledger that already contains a structured snapshot, pass its configured ID
with `--workstream`. The reader gives a structured snapshot precedence over the
Markdown adapter. A ledger without a snapshot or the enabled Markdown format
shows the ledger link and its unavailable state.

The GitHub reader uses GET requests. The local publisher prepares Markdown for
the operator. Automatic GitHub publication from the status pass and CI/CD are
deferred.

## Open a chat or send a reply

Sending requires the same installed HTTPS reader and trusted issuer as
private reads, including for a public ledger. Use the
verified physical Claude executable and selected protected profile directory.
Set `--claude-chat` to the exact cloud session URL you verified in that
profile. Set `--chat-label` to the exact destination recorded in the ledger.
For a private ledger, add `--github-token-file "$github_token_file"` using
the protected read-token file.
For a local Claude Remote Control session, configure its URL with
`--chat-link NAME=URL` and use **Open chat**. The Claude CLI documents
`--cloud` follow-ups for cloud sessions.
[Claude cloud-session follow-ups](https://code.claude.com/docs/en/claude-code-on-the-web#send-follow-ups-from-the-cli)

Stop any preceding reader first. For an existing workstream, add
`--prior-ledger-locator` once for every exact previous locator spelling.
For a workstream with no prior sends, supply `--no-prior-legacy-sends`
instead. Use native navigation if you cannot establish the previous setup.
This example sets one preceding spelling.

```sh
"$dashboard" exec serve \
  --workstream mac-workstream --github 'michielvha/vh-adlc#179' --markdown-ledger \
  --tls-store "$store_name" \
  --prior-ledger-locator 'michielvha/vh-adlc#179' \
  --claude-executable "$claude_executable" --claude-profile "$claude_profile" \
  --claude-chat 'https://claude.ai/code/SESSION_ID' --chat-label 'macbook-vh-adlc' \
  --chat-link 'feature worker=https://claude.ai/code/WORKER_SESSION_ID'
```

The dashboard lists the choices in each owner question and marks the recorded
recommendation. **Open chat** opens the Claude destination for the recorded
channel. Check the active conversation in Claude before replying. If you
cannot confirm it, use the answer channel shown on the
question. Repeat `--chat-link NAME=URL` for each additional session, using
the exact chat name from the ledger.

The private dashboard's reviewed behavior is described in the
[workstream spec](../../../../docs/specs/workstream-gui.md). For the older
ledger reader, **Send reply** requires exact, distinct reply text and the
same recorded destination for every reply in the question. A valid managed
structured snapshot takes precedence over Markdown prose. If a reader has
already used that snapshot and it disappears, the retained view becomes
stale and sending is disabled. Start a fresh reader with Markdown fallback
enabled only after the managed section is absent. A present invalid managed
snapshot prevents fallback. For a structured
question using the generic `Orchestrator chat` label, explicitly supply
`--chat-label 'Orchestrator chat'` and the verified cloud URL with
`--claude-chat`. The question-wide Markdown check blocks sending when any
declared reply is malformed or a choice has multiple distinct replies. When the
question cannot send, use **Open chat** or its recorded answer channel.
If **Send reply** is available, review the question, choice, exact text,
destination label and displayed Claude URL before choosing **Send now**.
The dashboard checks that
confirmation against a revalidated GitHub response at submission. An ordinary
poll or cached view cannot authorize sending. Failed revalidation leaves
the reply unsent. If another confirmation already holds the same ledger and
destination, the competing request refuses before revalidation. Wait for the
first result and review the current ledger and chat before confirming again.
If the format, choice or destination has changed, refresh and confirm
the current reply. If two versions of the Markdown issue have the same
displayed timestamp and the reader stays stale, check the ledger and
restart the reader before confirming. Hidden or direction-changing
characters in a confirmation appear as code-point labels and disable the
send. Use **Open chat** to read the original and respond there. A reader configured only with `--chat-link` opens chats
and has no send endpoint. A queue receipt means Claude accepted the message.
Subsequent approvals and work happen in that chat. [Claude Code CLI follow-ups](https://code.claude.com/docs/en/claude-code-on-the-web#send-follow-ups-from-the-cli)

If the ledger changed, refresh the dashboard and review the current choice. If
delivery is uncertain, check the chat before replying again. The reader keeps
local reservations for attempted sends across restarts, ledger formats and
the move to the protected launcher. The launcher keeps the owner's existing
`Library/Application Support/vh-adlc/workstream-replies` directory under the
resolved macOS account home. An older opaque receipt does not establish which
question an updated ledger now represents or whether Claude received the reply.
Keep the affected destination on native navigation if continuity is unknown. Before moving a
workstream to the protected launcher, stop its older readers. Supply
every exact previous GitHub locator spelling for that issue using
`--prior-ledger-locator OWNER/REPO#ISSUE` for each spelling. For a workstream
with no earlier sends, confirm that with `--no-prior-legacy-sends`. For a
previously used destination, check the exact conversation and your prior
decision records. An earlier sender could remove its marker after a failure.
An empty reservation directory alone cannot establish continuity. The protected
reader keeps the binding so a later casing change still checks the earlier
reservations. When the prior receipt history or effective home is uncertain,
use **Open chat**. A reservation can also hold a newer question that reuses the same ID and
destination. Formatting changes and a switch to structured data do not
clear an earlier attempted send. If delivery is uncertain, inspect the native
chat and reconcile the earlier attempt before repeating that reply. Answer an
independently verified new decision in the native chat. A generic Claude failure
leaves delivery uncertain. The reader releases the hold for a definite
local refusal before starting Claude. Successful queue acknowledgement
preserves a durable reservation for the decision.
Receipts contain no message text.

## Local verification

```sh
bun test tests/vh-adlc/workstream
```

Run the private dashboard smoke check with a local Playwright installation.
Pass the absolute path to its `playwright-core/index.mjs` and a capture directory.

```sh
browser_qa=$(mktemp -d)
(cd "$browser_qa" && bun add playwright-core@1.65.1)
mkdir "$browser_qa/captures"
export PLAYWRIGHT_BROWSERS_PATH="$browser_qa/browsers"
bun "$browser_qa/node_modules/playwright-core/cli.js" install chromium firefox
bun tests/vh-adlc/workstream/browser-smoke.mjs \
  "$browser_qa/node_modules/playwright-core/index.mjs" "$browser_qa/captures" --hub
```

This journey exercises the authenticated private hub, its seeded report and
native links at desktop and phone widths. For the rendered legacy ledger and
Copy controls, use the same command without `--hub` and a separate capture
directory. The covered `reader.test.ts` and `replies.test.ts` suites check
legacy routing and delivery. The fixed `--legacy-visual` fixture above
checks the rendered Send states with a recording sender.
