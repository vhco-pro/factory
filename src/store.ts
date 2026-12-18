import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import type { FactoryReport } from "./view";

type Publication = { workspace: string; workstream: string; epoch: string; sequence: number; report: FactoryReport; wire: Uint8Array; receivedAt: number };
type Stored = { sequence: number; digest: string; revision: number; body: string; received_at: number };

export function reportStore(path: string) {
  const db = new Database(path, { create: true, strict: true });
  db.exec(`PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS reports (
      workspace TEXT NOT NULL, workstream TEXT NOT NULL, epoch TEXT NOT NULL,
      sequence INTEGER NOT NULL, digest TEXT NOT NULL, revision INTEGER NOT NULL,
      body TEXT NOT NULL, received_at INTEGER NOT NULL,
      PRIMARY KEY (workspace, workstream, epoch)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS publication_receipts (
      workspace TEXT NOT NULL, workstream TEXT NOT NULL, epoch TEXT NOT NULL, sequence INTEGER NOT NULL,
      digest TEXT NOT NULL, revision INTEGER NOT NULL,
      PRIMARY KEY (workspace, workstream, epoch, sequence)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS report_history (
      workspace TEXT NOT NULL, workstream TEXT NOT NULL, epoch TEXT NOT NULL,
      revision INTEGER NOT NULL, body TEXT NOT NULL, received_at INTEGER NOT NULL,
      PRIMARY KEY (workspace, workstream, epoch, revision)
    ) STRICT;
    INSERT OR IGNORE INTO report_history
      SELECT workspace, workstream, epoch, revision, body, received_at FROM reports;`);
  const get = db.query<Stored, [string, string, string]>(`SELECT sequence, digest, revision, body, received_at FROM reports
    WHERE workspace = ? AND workstream = ? AND epoch = ?`);
  const history = db.query<Pick<Stored, "body" | "received_at">, [string, string, string]>(`SELECT body, received_at FROM report_history
    WHERE workspace = ? AND workstream = ? ORDER BY epoch = ? DESC, received_at DESC, revision DESC, epoch`);
  const receipt = db.query<Pick<Stored, "digest" | "revision">, [string, string, string, number]>(`SELECT digest, revision FROM publication_receipts
    WHERE workspace = ? AND workstream = ? AND epoch = ? AND sequence = ?`);
  const put = db.query(`INSERT INTO reports VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (workspace, workstream, epoch) DO UPDATE SET sequence=excluded.sequence, digest=excluded.digest,
    revision=excluded.revision, body=excluded.body, received_at=excluded.received_at`);
  const save = db.query("INSERT INTO publication_receipts VALUES (?, ?, ?, ?, ?, ?)");
  const retain = db.query("INSERT INTO report_history VALUES (?, ?, ?, ?, ?, ?)");
  const publish = db.transaction((publication: Publication) => {
    const { workspace, workstream, epoch, sequence, report, receivedAt } = publication;
    const scope = [workspace, workstream, epoch] as const;
    const body = JSON.stringify(report);
    const digest = createHash("sha256").update(publication.wire).digest("hex");
    const priorReceipt = receipt.get(...scope, sequence);
    if (priorReceipt) return priorReceipt.digest === digest ? { status: "replay", ...priorReceipt } as const : { status: "conflict" } as const;
    const prior = get.get(...scope);
    if (prior && prior.sequence > sequence) return { status: "conflict" } as const;
    if (prior && Date.parse((JSON.parse(prior.body) as FactoryReport).observedAt) > Date.parse(report.observedAt)) {
      return { status: "conflict", field: "observedAt" } as const;
    }
    const revision = (prior?.revision ?? 0) + 1;
    put.run(...scope, sequence, digest, revision, body, receivedAt);
    retain.run(...scope, revision, body, receivedAt);
    save.run(...scope, sequence, digest, revision);
    return { status: "accepted", digest, revision } as const;
  });
  return {
    publish: (publication: Publication) => publish.immediate(publication),
    read(workspace: string, workstream: string, epoch: string) {
      const current = get.get(workspace, workstream, epoch);
      return current ? { report: JSON.parse(current.body) as FactoryReport, revision: current.revision,
        receivedAt: current.received_at } : undefined;
    },
    history(workspace: string, workstream: string, epoch: string) {
      return history.all(workspace, workstream, epoch).map(({ body, received_at }) =>
        ({ report: JSON.parse(body) as FactoryReport, receivedAt: received_at }));
    },
    close: () => db.close(),
  };
}
