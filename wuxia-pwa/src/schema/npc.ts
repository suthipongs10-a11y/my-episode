// npcs.json: the characters. `location` is null when they have no fixed place.
import { z } from "zod";
import { artPath, checkArtPrefix, idSchema, thaiText } from "./common";

export const npcSchema = z
  .strictObject({
    id: idSchema,
    name: thaiText,
    location: idSchema.nullable(),
    art: artPath("char"),
  })
  .superRefine((n, ctx) => checkArtPrefix(ctx, n.id, n.art, ["art"]));

export type Npc = z.infer<typeof npcSchema>;
