# Dashboard extraction

The upstream commit is `662582e169af8626ac07803c72b9851fbccc48e5` in `michielvha/vh-adlc`. Factory preserved the branch as `prototype/workstream-page` with its original commit and tree IDs. The standalone feature branch exports the following files from that commit under Apache 2.0.

| Source under `plugins/vh-adlc/scripts/workstream/` | Factory path |
| --- | --- |
| `dashboard.ts` | `src/dashboard.ts` |
| `dashboard.css` | `src/public/dashboard.css` |
| `index.html` | `src/public/index.html` |
| `ledger.ts` | `src/ledger.ts` |
| `forge.ts` | `src/forge.ts` |
| `decision-choices.ts` | `src/decision-choices.ts` |
| `markdown-ledger.ts` | `src/markdown-ledger.ts` |
| `github.ts` | `src/github.ts` |

`tools/workstream-preview-history.ts` became `src/public-history.ts`. The standalone entry point supplies its own browser view types and configuration, and it calls the same Markdown report preparation and archive verification logic. The public ledger base URL is supplied at runtime.
