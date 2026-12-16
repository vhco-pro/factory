# GitHub workstream ledger

The workstream issue groups multiple work items. Use GitHub sub-issues or links to the tickets.
Add a short order or dependency note when it affects pickup. Read the work-item issue and its
linked feature spec before admitting the work. The issue carries the request and its evidence.
The feature spec carries the durable product behavior and verification criteria.

The wrapper records what the coordinator needs to route work. Keep the current worker link,
dispatch state, and the next step or condition that will let the item move. A work item that
waits on another issue, approval, capacity or a handoff stays visible with that reason.
Update the current row in place. Keep the brief, scope, verification receipts, full handoff and
delivery record on the work-item issue, its linked spec, PR or authorized evidence location.
Link the record from the row when needed.

Use **Open decisions** for decisions the owner needs to act on now. Link the exact target and
state what the reply authorizes. Leave the dated answer on the work-item issue as the orchestration
reference directs. Keep **Open decisions** and **Sub-sessions** so the dashboard Markdown reader
can find them. On an existing ledger, preserve linked work and any history the current reader still
depends on until its new evidence source has been verified. A status pass with no change writes no
new entry.

## Copyable body

Use one **Queue** bullet per linked issue in pickup order. Start each bullet with its full
GitHub issue link. Add the wait condition after the link when it affects pickup. GitHub
sub-issues can record membership. List them in Markdown when preparing the dashboard from
the issue body, or include them in the coordinator's typed dashboard report. Keep one
**Sub-sessions** row per assigned worker. Before assignment, the **Queue** entry is enough.
The dashboard shows that ticket under **Queued** with its pickup note.

```markdown
Pilot follow-ups.

## Queue

- [#17 Queue fixture](https://github.com/example/project/issues/17)
- [#18 Setup checks](https://github.com/example/project/issues/18) after #17 is verified

## Open decisions

Nothing waits on you.

## Sub-sessions

| Work item | Local session | State | Next step |
| --- | --- | --- | --- |
| [#17 Queue fixture](https://github.com/example/project/issues/17) | Codex exec queue worker | Running | [Current checkpoint](https://github.com/example/project/issues/17#issuecomment-1) |
```

## Slim an existing workstream

Preserve the exact original ledger body in a retained file outside the dashboard store.
Link to the retained copy from the wrapper where the intended readers can access it. Put
its SHA-256 on its own line under **History** using `SHA-256: <64 lowercase hex digits>`.
Supply the retained file as `historyMarkdown` when preparing the current Markdown report.
Keep dated decisions and deliveries on their work-item issues or verified delivery records,
and include them in each new typed report. See the [rebuild procedure](../scripts/workstream/README.md#rebuild-from-a-retained-ledger).
