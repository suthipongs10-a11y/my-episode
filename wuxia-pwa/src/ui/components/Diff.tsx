// The numbers a piece of gear would change, read from the engine itself (P1-03),
// shared by the bag's sheet and the craftsman's "wear it now?" sheet (P4-04).
import { type GameState, type PlayerView, playerView, step } from "../../engine";
import { data } from "../store/instance";
import { BAG_TEXT as T, STAT_DIFF_NAME } from "../text/thai";

type StatKey = keyof typeof STAT_DIFF_NAME;
const ALWAYS: readonly StatKey[] = ["atk", "def", "spd"];
const ORDER: readonly StatKey[] = ["maxHp", "maxCastingQi", "atk", "def", "spd", "body", "qi", "mind", "wit", "luck"];

function valueOf(view: PlayerView, key: StatKey): number {
  switch (key) {
    case "maxHp":
      return view.combat.maxHp;
    case "maxCastingQi":
      return view.combat.maxCastingQi;
    case "atk":
    case "def":
    case "spd":
      return view.combat[key];
    default:
      return view.stats[key];
  }
}

export interface DiffRow {
  key: StatKey;
  before: number;
  after: number;
}

/** What the player's numbers would be after `action`, from the engine itself. null when the engine would refuse. */
export function diffAfter(game: GameState, action: Parameters<typeof step>[2]): DiffRow[] | null {
  const result = step(game, data, action);
  if (!result.ok) return null;
  const before = playerView(game, data);
  const after = playerView(result.state, data);
  return ORDER.flatMap((key) => {
    const a = valueOf(before, key);
    const b = valueOf(after, key);
    return a !== b || ALWAYS.includes(key) ? [{ key, before: a, after: b }] : [];
  });
}

export function DiffTable({ rows, title }: { rows: DiffRow[]; title: string }) {
  const changed = rows.some((r) => r.before !== r.after);
  return (
    <section className="diff" aria-label={title}>
      <h4>{title}</h4>
      <ul>
        {rows.map((r) => {
          const delta = r.after - r.before;
          return (
            <li key={r.key} className={delta > 0 ? "is-up" : delta < 0 ? "is-down" : ""}>
              <span className="diff-name">{STAT_DIFF_NAME[r.key]}</span>
              <span className="diff-values">
                {r.before} <span aria-hidden="true">→</span> <strong>{r.after}</strong>
              </span>
              <span className="diff-delta">{delta === 0 ? "" : delta > 0 ? `+${delta}` : `${delta}`}</span>
            </li>
          );
        })}
      </ul>
      {changed ? null : <p className="diff-none">{T.noChange}</p>}
    </section>
  );
}

