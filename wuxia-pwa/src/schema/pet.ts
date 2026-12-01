// pets.json: companion beasts. `art` lists the images of the pet in order.
import { z } from "zod";
import { artPath, checkArtPrefix, descText, idSchema, positiveInt, thaiText } from "./common";

export const petSchema = z
  .strictObject({
    id: idSchema,
    name: thaiText,
    role: z.enum(["attack", "defense", "support"]),
    ability: z.strictObject({ everyTurns: positiveInt, desc: descText }),
    art: z.array(artPath("pet")).min(1),
  })
  .superRefine((p, ctx) => p.art.forEach((a, i) => checkArtPrefix(ctx, p.id, a, ["art", i])));

export type Pet = z.infer<typeof petSchema>;
