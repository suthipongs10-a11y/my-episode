// One simulated player, one line, one starting value: 60 days through step().
import type { GameData } from "../../src/schema";
import { Agent } from "./agent";
import { alchemist } from "./alchemist";
import { type LineKit, playDay } from "./common";
import type { Safety } from "./safety";
import { sectLine } from "./sectline";
import { DAYS, LINES, type LineId, type RunResult } from "./types";
import { warrior } from "./warrior";

export const KITS: Record<LineId, LineKit> = { warrior, alchemist, sect: sectLine };

/** Plays `days` days and returns the player, state and books included. */
export function playLine(data: GameData, safety: Safety, line: LineId, seed: number, days: number = DAYS, trace?: (s: string) => void): Agent {
  const a = new Agent(data, line, seed, safety);
  if (trace) a.trace = trace;
  const kit = KITS[line];
  for (let guard = 0; guard < days * 3 && a.s.day <= days && a.stuck === null; guard++) playDay(a, kit);
  return a;
}

export function runOne(data: GameData, safety: Safety, line: LineId, seed: number, days: number = DAYS, trace?: (s: string) => void): RunResult {
  return playLine(data, safety, line, seed, days, trace).result();
}

/** Starting values per line in the report. */
export const SEEDS = 20;

/** Every line, `seeds` starting values each (1 to `seeds`), in a fixed order. */
export function runAll(data: GameData, safety: Safety, seeds: number = SEEDS, days: number = DAYS): Record<LineId, RunResult[]> {
  const out = {} as Record<LineId, RunResult[]>;
  for (const line of LINES) out[line] = Array.from({ length: seeds }, (_, i) => runOne(data, safety, line, i + 1, days));
  return out;
}
