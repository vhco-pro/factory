# Factory

Factory is an open-source dashboard for tracking work and answering decisions from existing agent tools. It is designed to be self-hosted.

Licensed under Apache 2.0.

## Run a public ledger preview

Use the Bun version in `package.json`. Run `bun run check` to test and build, then `FACTORY_LEDGER=https://github.com/OWNER/REPO/issues/123 bun start`. Open `http://127.0.0.1:4329`. The preview accepts the vh-adlc Markdown workstream format and verifies the digest of any linked history archive. An outage leaves the last successful report readable with a stale label. The preview route supports reads only.

Factory imports the original dashboard assets and GitHub report adapter from the exact [`prototype/workstream-page` snapshot](https://github.com/vhco-pro/factory/tree/662582e169af8626ac07803c72b9851fbccc48e5). The original branch and Git history are preserved under their original names. See [the provenance manifest](docs/provenance.md) for the file mapping.
