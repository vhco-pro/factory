import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";

export const digestValue = (value: string) => createHash("sha256").update(value).digest("hex");
export type DispatchProvider = "claude" | "codex";
export type DispatchState = "queued" | "claimed" | "accepted" | "unconfirmed" | "expired";

type Attempt = {
  id: string;
  scope: string;
  question: string;
  gate: string;
  choice: string;
  provider: DispatchProvider;
  confirmation: string;
  expires: number;
  claimed: number | null;
  taken: number | null;
  accepted: number | null;
};

// The marker is retained independently of the journal and the report backups.
export function dispatchJournal(path: string, provision = false, markerPath = ":memory:") {
  if (path !== ":memory:" && markerPath === ":memory:") throw new Error("A file journal requires an independent marker");
  const db = new Database(path, { create: provision, strict: true });
  let marker: Database | undefined;
  const settings = "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON; PRAGMA busy_timeout=5000;";
  try {
    marker = new Database(markerPath, { create: provision, strict: true });
    db.exec(settings);
    marker.exec(settings);
    const stateTable = "CREATE TABLE checkpoint (id TEXT PRIMARY KEY, position INTEGER NOT NULL) STRICT;";
    if (provision) db.exec(`CREATE TABLE attempts (
      id TEXT NOT NULL UNIQUE,
      scope TEXT NOT NULL,
      question TEXT NOT NULL,
      gate TEXT NOT NULL,
      choice TEXT NOT NULL,
      provider TEXT NOT NULL CHECK (provider IN ('claude', 'codex')),
      confirmation TEXT NOT NULL,
      expires INTEGER NOT NULL,
      claimed INTEGER,
      taken INTEGER,
      accepted INTEGER,
      PRIMARY KEY (scope, question)
    ) STRICT;` + stateTable);
    if (provision) {
      db.exec("PRAGMA user_version=2;");
      const id = randomUUID();
      db.run("INSERT INTO checkpoint VALUES (?, 0)", [id]);
      marker.exec(stateTable);
      marker.run("INSERT INTO checkpoint VALUES (?, 0)", [id]);
    }
    if (db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version !== 2) {
      throw new Error("The dispatch journal requires its matching Factory version");
    }
    const saved = marker.query<{ id: string; position: number }, []>("SELECT id, position FROM checkpoint");
    const checkpoint = db.query<{ id: string; position: number }, []>("SELECT id, position FROM checkpoint");
    function verifyMarker() {
      const current = checkpoint.get();
      const retained = saved.get();
      if (!current || !retained || current.id !== retained.id || current.position !== retained.position) {
        throw new Error("The dispatch journal does not cover the retained claim marker");
      }
      return current;
    }
    db.transaction(verifyMarker).immediate();

    const advance = marker.query("UPDATE checkpoint SET position = ? WHERE id = ?");
    const advanceJournal = db.query("UPDATE checkpoint SET position = ? WHERE id = ?");
    const get = db.query<Attempt, [string, string]>("SELECT * FROM attempts WHERE scope = ? AND question = ?");
    const receipts = db.query<Attempt, [string]>(`SELECT * FROM attempts WHERE scope = ? AND claimed IS NOT NULL
      ORDER BY COALESCE(accepted, taken, claimed) DESC, id LIMIT 200`);
    const insert = db.query("INSERT INTO attempts VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)");
    const markClaim = db.query("UPDATE attempts SET claimed = ? WHERE id = ? AND claimed IS NULL");
    const markTaken = db.query("UPDATE attempts SET taken = ? WHERE id = ? AND taken IS NULL");
    const markAccepted = db.query("UPDATE attempts SET accepted = ? WHERE id = ? AND accepted IS NULL");
    const readState = (attempt: Attempt, now: number): DispatchState => attempt.accepted !== null ? "accepted" :
      attempt.expires <= now ? (attempt.claimed !== null ? "unconfirmed" : "expired") :
        attempt.claimed !== null ? "claimed" : "queued";
    const status = (row: Attempt, now: number) => ({ id: row.id, state: readState(row, now), choiceId: row.choice, provider: row.provider });

    const reserve = db.transaction((data: {
      scope: string; question: string; gate: string; choice: string; provider: DispatchProvider; confirmation: string; now: number; expires: number;
    }) => {
      verifyMarker();
      const prior = get.get(data.scope, data.question);
      if (prior) return prior.confirmation === data.confirmation ? status(prior, data.now) : null;
      if (data.expires <= data.now) return null;
      const id = randomUUID();
      insert.run(id, data.scope, data.question, data.gate, data.choice, data.provider, data.confirmation, data.expires);
      return { id, choiceId: data.choice, provider: data.provider, state: "queued" as const };
    });
    function advancePosition(current: { position: number; id: string }) {
      // A crash between these two commits leaves the marker ahead and fails closed.
      advanceJournal.run(current.position + 1, current.id);
      advance.run(current.position + 1, current.id);
    }
    const claim = db.transaction((scope: string, question: string, gate: string, now: number,
      eligible: (choice: string, confirmation: string) => boolean) => {
      const current = verifyMarker();
      const row = get.get(scope, question);
      if (!row || row.gate !== gate || readState(row, now) !== "queued" || !eligible(row.choice, row.confirmation)) return null;
      markClaim.run(now, row.id);
      advancePosition(current);
      return { id: row.id, choiceId: row.choice };
    });
    const take = db.transaction((scope: string, question: string, gate: string, id: string, now: number,
      replyFor: (choice: string, confirmation: string) => string | undefined) => {
      const current = verifyMarker();
      const row = get.get(scope, question);
      if (!row || row.id !== id || row.gate !== gate || row.taken !== null || readState(row, now) !== "claimed") return null;
      const reply = replyFor(row.choice, row.confirmation);
      if (reply === undefined) return null;
      markTaken.run(now, row.id);
      advancePosition(current);
      return { id: row.id, choiceId: row.choice, reply };
    });
    const acknowledge = db.transaction((scope: string, question: string, gate: string, id: string, now: number) => {
      const row = get.get(scope, question);
      if (!row || row.id !== id || row.gate !== gate || row.taken === null) return null;
      markAccepted.run(now, id);
      return { id, choiceId: row.choice, provider: row.provider, state: "accepted" as const };
    });
    return {
      reserve: (data: Parameters<typeof reserve>[0]) => reserve.immediate(data),
      claim: (...args: Parameters<typeof claim>) => claim.immediate(...args),
      take: (...args: Parameters<typeof take>) => take.immediate(...args),
      acknowledge: (...args: Parameters<typeof acknowledge>) => acknowledge.immediate(...args),
      status(scope: string, question: string, now: number) {
        const row = get.get(scope, question);
        return row && status(row, now);
      },
      receipts(scope: string, now: number) {
        return receipts.all(scope).map((row) => ({ questionId: row.question, ...status(row, now) }));
      },
      close() {
        db.close();
        marker?.close();
      },
    };
  } catch (error) {
    db.close();
    marker?.close();
    throw error;
  }
}
