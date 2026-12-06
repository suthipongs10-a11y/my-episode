// ON-07c: the market's access to the database. The market moves coins and
// goods between runs, escrow and mailboxes, so every change is several rows
// that must land together or not at all: one D1 batch (a transaction). The
// batch opens with guards: each inserts NULL into market_guard when a row it
// read has moved on (a run's rev, a listing's or a lot's ver), which fails the
// NOT NULL and rolls the whole batch back. The writes after the guards are
// then plain, and a guard that does not hold costs no row.
//
// Only D1 implements it (d1Store's market()); tests run it on a real SQLite
// behind the same shape. The memory store has none, and the market routes
// answer 503 there.
import type { D1Database, D1PreparedStatement } from "./store";

export interface Sql {
  sql: string;
  args: unknown[];
}

export const sql = (text: string, ...args: unknown[]): Sql => ({ sql: text, args });

/**
 * A guard: the batch fails unless `condition` (bound with `args`) holds when
 * it runs. A condition that comes out NULL (a NULL bound, a MAX() over no
 * rows) counts as not holding: bare `NOT (NULL)` is NULL, the SELECT would
 * yield no row, and the guard would pass by accident.
 */
export const guard = (condition: string, ...args: unknown[]): Sql => ({
  sql: `INSERT INTO market_guard (ok) SELECT NULL WHERE NOT COALESCE((${condition}), 0)`,
  args,
});

export interface MarketDb {
  all<T>(q: Sql): Promise<T[]>;
  first<T>(q: Sql): Promise<T | null>;
  /** Runs the statements as one transaction. False when a guard did not hold: nothing was written. */
  commit(statements: readonly Sql[]): Promise<boolean>;
}

/** Whether an error is a market guard that did not hold (and not a real failure). */
export const isGuardFailure = (err: unknown): boolean => /market_guard/.test(err instanceof Error ? `${err.message} ${String(err.cause ?? "")}` : String(err));

export function d1MarketDb(db: D1Database): MarketDb {
  const prep = (q: Sql): D1PreparedStatement => db.prepare(q.sql).bind(...q.args);
  return {
    async all<T>(q: Sql) {
      return (await prep(q).all<T>()).results;
    },
    async first<T>(q: Sql) {
      return prep(q).first<T>();
    },
    async commit(statements) {
      try {
        await db.batch(statements.map(prep));
        return true;
      } catch (err) {
        if (isGuardFailure(err)) return false;
        throw err;
      }
    },
  };
}
