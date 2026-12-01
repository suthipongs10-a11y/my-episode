// How a chance already worked out by the engine is coloured and named. The
// cut-offs are a look, not a rule: the number itself is never touched.
import type { CHANCE_BAND_NAME } from "../text/thai";

export type ChanceBand = keyof typeof CHANCE_BAND_NAME;

export function bandOf(percent: number): ChanceBand {
  if (percent < 35) return "risky";
  if (percent < 65) return "even";
  return "good";
}
