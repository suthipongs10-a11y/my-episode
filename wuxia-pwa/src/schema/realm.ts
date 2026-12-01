// realms.json: the cultivation realms of chapter 1. A realm has no id; its
// `order` (1, 2, 3 ...) is how everything else refers to it.
import { z } from "zod";
import { chanceSchema, descText, idSchema, nonNegativeInt, positiveInt, thaiText } from "./common";
import { conditionSchema } from "./conditions";

export const REALM_STAGES = ["body_training", "qi_gathering", "foundation"] as const;
export const PILL_GRADES = ["low", "mid", "high"] as const;

export const foundationQualitySchema = z.strictObject({
  id: idSchema,
  name: thaiText,
  pillGrade: z.enum(PILL_GRADES),
  /** Stat bonus over the realm table, e.g. 0.1 for +10%. */
  statBonus: chanceSchema,
  source: thaiText,
  note: descText.optional(),
});

export const realmSchema = z.strictObject({
  order: positiveInt,
  name: thaiText,
  stage: z.enum(REALM_STAGES),
  hp: positiveInt,
  atk: positiveInt,
  def: positiveInt,
  /** Cultivated qi needed to reach this realm. 0 for the starting realm. */
  qiRequired: nonNegativeInt,
  /** A major breakthrough (a new stage) rather than a step inside one. */
  major: z.boolean(),
  requires: conditionSchema,
  qualities: z.array(foundationQualitySchema).min(1).optional(),
});

export type RealmStage = (typeof REALM_STAGES)[number];
export type PillGrade = (typeof PILL_GRADES)[number];
export type FoundationQuality = z.infer<typeof foundationQualitySchema>;
export type Realm = z.infer<typeof realmSchema>;
