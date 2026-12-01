import type { Caller } from "./caller";
import { ForgeError, forbidden, invalid } from "./errors";
import { finish, writeAudit } from "./jobs";
import { isAmountMicro } from "./money";

export interface Settings {
  monthly_budget_micro: number;
  allowed_repos: string[];
  kill_switch: boolean;
  /** Default ceiling = estimated maximum x this (SPEC section 6: 1.3). */
  cap_multiplier: number;
}

export const DEFAULT_SETTINGS: Settings = {
  monthly_budget_micro: 0,
  allowed_repos: [],
  kill_switch: false,
  cap_multiplier: 1.3,
};

const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export async function getSettings(db: D1Database): Promise<Settings> {
  const rows = await db.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  const out: Settings = { ...DEFAULT_SETTINGS };
  for (const { key, value } of rows.results) {
    try {
      const v: unknown = JSON.parse(value);
      if (key === "monthly_budget_micro" && isAmountMicro(v)) out.monthly_budget_micro = v;
      if (key === "allowed_repos" && Array.isArray(v)) out.allowed_repos = v.filter((r): r is string => typeof r === "string");
      if (key === "kill_switch") out.kill_switch = v === true;
      if (key === "cap_multiplier" && typeof v === "number" && v >= 1 && v <= 10) out.cap_multiplier = v;
    } catch {
      // A corrupt row falls back to the default; kill_switch is handled below.
      if (key === "kill_switch") out.kill_switch = true;
    }
  }
  return out;
}

/** Settings can only be changed by the owner; every change is audited. */
/** Parses the deploy-time hard ceiling. Anything unusable means zero: fail closed. */
export function parseHardCapMicro(raw: string | undefined): number {
  const usd = Number(raw);
  if (raw === undefined || raw.trim() === "" || !Number.isFinite(usd) || usd < 0) return 0;
  const micro = Math.round(usd * 1_000_000);
  return isAmountMicro(micro) ? micro : 0;
}

/** The monthly limit actually enforced: the owner's budget, never above the hard ceiling. */
export function effectiveMonthlyCapMicro(settings: Settings, hardCapMicro: number): number {
  return settings.monthly_budget_micro > 0 ? Math.min(settings.monthly_budget_micro, hardCapMicro) : hardCapMicro;
}

export async function updateSettings(db: D1Database, patch: Partial<Settings>, caller: Caller, now: number, hardCapMicro?: number): Promise<Settings> {
  if (caller.kind !== "owner") throw forbidden("only the owner can change settings, from the PWA");
  const clean: Partial<Settings> = {};
  if (patch.monthly_budget_micro !== undefined) {
    if (!isAmountMicro(patch.monthly_budget_micro)) throw invalid("monthly budget must be a non-negative amount");
    if (hardCapMicro !== undefined && patch.monthly_budget_micro > hardCapMicro) {
      throw invalid(`monthly budget cannot exceed the hard ceiling of ${hardCapMicro / 1_000_000} USD set at deploy time`);
    }
    clean.monthly_budget_micro = patch.monthly_budget_micro;
  }
  if (patch.allowed_repos !== undefined) {
    if (!Array.isArray(patch.allowed_repos) || patch.allowed_repos.length > 20 || !patch.allowed_repos.every((r) => typeof r === "string" && REPO_RE.test(r))) {
      throw invalid('allowed repos must be a list of up to 20 "owner/name" entries');
    }
    clean.allowed_repos = [...new Set(patch.allowed_repos)];
  }
  if (patch.kill_switch !== undefined) {
    if (typeof patch.kill_switch !== "boolean") throw invalid("kill switch must be true or false");
    clean.kill_switch = patch.kill_switch;
  }
  if (patch.cap_multiplier !== undefined) {
    const m = patch.cap_multiplier;
    if (typeof m !== "number" || !Number.isFinite(m) || m < 1 || m > 10) throw invalid("ceiling multiplier must be between 1 and 10");
    clean.cap_multiplier = m;
  }
  const stmts = Object.entries(clean).map(([key, value]) =>
    db
      .prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(key, JSON.stringify(value), now),
  );
  if (stmts.length > 0) {
    await db.batch(stmts);
    await writeAudit(db, now, caller, "settings", null, clean);
  }
  return getSettings(db);
}

export function monthStart(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export interface BudgetSummary {
  month_start: number;
  budget_micro: number;
  spent_micro: number;
  /** Deploy-time hard ceiling, and the limit actually enforced this month. */
  hard_cap_micro: number;
  enforced_cap_micro: number;
  /** Approximate: Forge's own ledger, not the Console's balance. */
  remaining_micro: number;
  kill_switch: boolean;
}

export async function budgetSummary(db: D1Database, now: number, hardCapMicro: number): Promise<BudgetSummary> {
  const settings = await getSettings(db);
  const start = monthStart(now);
  const row = await db.prepare("SELECT COALESCE(SUM(cost_micro), 0) AS spent FROM ledger WHERE at >= ?").bind(start).first<{ spent: number }>();
  const spent = row?.spent ?? 0;
  return {
    month_start: start,
    budget_micro: settings.monthly_budget_micro,
    spent_micro: spent,
    hard_cap_micro: hardCapMicro,
    enforced_cap_micro: effectiveMonthlyCapMicro(settings, hardCapMicro),
    remaining_micro: Math.max(0, effectiveMonthlyCapMicro(settings, hardCapMicro) - spent),
    kill_switch: settings.kill_switch,
  };
}

export async function isKilled(db: D1Database): Promise<boolean> {
  return (await getSettings(db)).kill_switch;
}

/** running -> budget_stopped. Returns false when the job was not running. */
export async function stopForBudget(db: D1Database, jobId: string, reason: string, now: number): Promise<boolean> {
  try {
    await finish(db, jobId, { status: "budget_stopped", error: reason }, now);
    return true;
  } catch (e) {
    if (e instanceof ForgeError && e.code === "conflict") return false;
    throw e;
  }
}
