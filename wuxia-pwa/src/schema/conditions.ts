// Conditions: when a realm can be entered, a place opens, or an event may
// happen. One shape everywhere, so the engine evaluates them with one function
// (P3-01) and the validator checks their references in one place.
import { z } from "zod";
import { coreStatSchema, idSchema, positiveInt, tierSchema } from "./common";

/** Minimum core stats, e.g. `{ "mind": 8 }`. */
export const statMinSchema = z
  .partialRecord(coreStatSchema, positiveInt)
  .refine((r) => Object.keys(r).length > 0, { message: "statMin must name at least one stat" });

/**
 * A relationship level with each named character (npcs.json id) at least this
 * high, e.g. `{ "n02_innkeeper": 3 }`. Levels are the engine's (rules.ts
 * RELATION): -1, 0, 1, 2, 3.
 */
export const relationMinSchema = z
  .record(idSchema, z.int())
  .refine((r) => Object.keys(r).length > 0, { message: "relationMin must name at least one character" });

/** Having defeated monsters of a place, e.g. 4 distinct normal monsters of the outer forest. */
export const defeatSchema = z
  .strictObject({
    location: idSchema,
    depth: positiveInt.optional(),
    tier: tierSchema.optional(),
    /** Number of kills, the same monster counted again. */
    count: positiveInt.optional(),
    /** Number of different monsters. */
    distinct: positiveInt.optional(),
  })
  .refine((d) => (d.count === undefined) !== (d.distinct === undefined), {
    message: "defeat needs exactly one of count or distinct",
  });

/**
 * Every key is optional and all present keys must hold. `{}` always holds.
 * Realms are referred to by their `order` in realms.json.
 */
export const conditionShape = {
  dayMin: positiveInt.optional(),
  realmMin: positiveInt.optional(),
  realmMax: positiveInt.optional(),
  hasItem: idSchema.optional(),
  statMin: statMinSchema.optional(),
  /** Story flags that must all be set. */
  flags: z.array(idSchema).min(1).optional(),
  /** Story flags that must all be unset. */
  flagsNot: z.array(idSchema).min(1).optional(),
  defeat: defeatSchema.optional(),
  /** P3-02: relationship levels with characters. */
  relationMin: relationMinSchema.optional(),
};

const realmOrderOk = (c: { realmMin?: number | undefined; realmMax?: number | undefined }) =>
  c.realmMin === undefined || c.realmMax === undefined || c.realmMin <= c.realmMax;
export const realmOrderMessage = { message: "realmMin must not be greater than realmMax", path: ["realmMax"] };

export const conditionSchema = z.strictObject(conditionShape).refine(realmOrderOk, realmOrderMessage);
export { realmOrderOk };

export type StatMin = z.infer<typeof statMinSchema>;
export type RelationMin = z.infer<typeof relationMinSchema>;
export type DefeatCondition = z.infer<typeof defeatSchema>;
export type Condition = z.infer<typeof conditionSchema>;
