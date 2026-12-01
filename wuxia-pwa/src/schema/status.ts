// statuses.json: out-of-combat statuses (P3-01). An event's `status` effect
// puts one on the player for some days; it ends when enough new days have
// begun. `effects` are the mechanical parts the engine reads, so a new status
// is data, not code.
import { z } from "zod";
import { artPath, descText, idSchema, thaiText } from "./common";

export const statusEffectsSchema = z
  .strictObject({
    /** Multiplies the power of every skill the player uses in a fight, e.g. 0.8. Not the plain attack command. */
    skillPower: z.number().positive().optional(),
  })
  .refine((e) => Object.keys(e).length > 0, { message: "effects must have at least one effect" });

export const statusSchema = z.strictObject({
  id: idSchema,
  name: thaiText,
  desc: descText,
  icon: artPath("icon"),
  effects: statusEffectsSchema,
});

export type StatusEffects = z.infer<typeof statusEffectsSchema>;
export type Status = z.infer<typeof statusSchema>;
