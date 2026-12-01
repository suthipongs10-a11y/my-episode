/** Money is integer micro-USD everywhere inside the Worker. */
export const MICRO = 1_000_000;
/** Upper sanity bound for any single amount: 1,000,000 USD. */
export const MAX_AMOUNT_MICRO = 1_000_000 * MICRO;

export function isAmountMicro(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= MAX_AMOUNT_MICRO;
}

/** Converts a USD number to micro-USD, or null when it is not a valid amount. */
export function usdToMicro(usd: unknown): number | null {
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) return null;
  const micro = Math.round(usd * MICRO);
  return isAmountMicro(micro) ? micro : null;
}

export function microToUsd(micro: number): number {
  return micro / MICRO;
}

/** Ceiling that tolerates float noise just above an integer. */
export function ceilMicro(x: number): number {
  return Math.ceil(x - 1e-9);
}
