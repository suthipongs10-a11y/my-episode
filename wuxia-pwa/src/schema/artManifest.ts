// art-manifest.json: the art registry written by `npm run import-art` (P0-02).
// Keys are image paths relative to public/assets/.
import { z } from "zod";
import { artPath, positiveInt } from "./common";

export const artEntrySchema = z.strictObject({
  width: positiveInt,
  height: positiveInt,
  bytes: positiveInt,
});

export const artManifestSchema = z.strictObject({
  version: positiveInt,
  files: z.record(artPath(), artEntrySchema),
});

export type ArtEntry = z.infer<typeof artEntrySchema>;
export type ArtManifest = z.infer<typeof artManifestSchema>;
