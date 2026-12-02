// What a simulated player may safely fight: the win rates of the combat
// report (docs/balance/sim_report.json, written by `npm run sim`), read as the
// work order asks. A row is a standard player of one realm with the "aware"
// policy at midday and nothing extra in the bag; the table answers "how does an
// opponent fare against a player of this realm", taking the nearest realm at or
// below the player's own (the report has no standard player above realm 6).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface SafetyRow {
  /** Share of fights that ended with the foe dead. */
  win: number;
  /** Share of fights not lost: wins, and foes that ran away (a deer is judged on this). */
  safe: number;
  /** Hp the player had left after a win, as a share of the maximum. */
  hpLeft: number;
  rounds: number;
}

interface RawRow {
  foe: string;
  player: string;
  policy: string;
  night: boolean;
  item: string | null;
  winRate: number;
  judgedRate: number;
  hpLeftWin: number;
  rounds: { p50: number };
}

const REPORT = fileURLToPath(new URL("../../docs/balance/sim_report.json", import.meta.url));

export class Safety {
  /** foe -> realm -> row */
  private readonly table = new Map<string, Map<number, SafetyRow>>();

  constructor(path: string = REPORT) {
    const raw = JSON.parse(readFileSync(path, "utf8")) as { rows: RawRow[] };
    for (const r of raw.rows) {
      if (r.policy !== "aware" || r.night || r.item !== null) continue;
      const m = /^R(\d)$/.exec(r.player);
      if (!m) continue;
      const realm = Number(m[1]);
      const byRealm = this.table.get(r.foe) ?? new Map<number, SafetyRow>();
      byRealm.set(realm, { win: r.winRate, safe: r.judgedRate, hpLeft: r.hpLeftWin, rounds: r.rounds.p50 });
      this.table.set(r.foe, byRealm);
    }
  }

  /** The row for a player of `realm`, or null when the report has no standard player that low against this foe. */
  row(foe: string, realm: number): SafetyRow | null {
    const byRealm = this.table.get(foe);
    if (!byRealm) return null;
    let best: number | null = null;
    for (const r of byRealm.keys()) if (r <= realm && (best === null || r > best)) best = r;
    return best === null ? null : (byRealm.get(best) ?? null);
  }

  /** True when the report lists this foe at all. */
  knows(foe: string): boolean {
    return this.table.has(foe);
  }
}
