// Shared building blocks for every data schema: the fixed value sets, ids,
// player-facing text, image paths, and a helper for objects whose type is told
// by which key they carry. Pure TypeScript and Zod only. The engine imports its
// types from src/schema/, so nothing here may import React or touch the DOM.
import { z } from "zod";

// ---------------------------------------------------------------------------
// Fixed value sets

export const ELEMENTS = ["metal", "wood", "earth", "water", "fire", "none"] as const;
export const TIERS = ["normal", "elite", "king", "boss"] as const;
/** Time slots of a day. `any` means every slot and is never mixed with the others. */
export const SLOTS = ["dawn", "morning", "noon", "afternoon", "evening", "night", "any"] as const;
/** The five core stats. `qi` here is the core stat, not the casting bar or the cultivation total. */
export const CORE_STATS = ["body", "qi", "mind", "wit", "luck"] as const;
/**
 * Combat statuses. P2-01 replaced "guard" (guarding is a command, not a status)
 * with the two the combat rules need: bind (cannot use the dodge command) and
 * blind (attacks and skills miss more often).
 *
 * ON-03 added two for the sects' signature skills:
 *   frost    the holder's own clock stops: its actions are not counted (so its
 *            cooldowns, turn-triggered ultimates and gathered moves all wait),
 *            and it acts after the other side whatever its speed
 *   silence  the holder can use no skill and start no ultimate: plain blows only
 */
export const COMBAT_STATUSES = ["poison", "burn", "stun", "slow", "bind", "blind", "frost", "silence"] as const;
export const EVENT_TEMPLATES = [
  "T01", "T02", "T03", "T04", "T05", "T06", "T07",
  "T08", "T09", "T10", "T11", "T12", "T13",
] as const;
export const ART_FOLDERS = ["bg", "char", "monster", "pet", "cg", "icon", "ui"] as const;

export const elementSchema = z.enum(ELEMENTS);
export const tierSchema = z.enum(TIERS);
export const slotSchema = z.enum(SLOTS);
export const coreStatSchema = z.enum(CORE_STATS);
export const combatStatusSchema = z.enum(COMBAT_STATUSES);
export const eventTemplateSchema = z.enum(EVENT_TEMPLATES);
export const artFolderSchema = z.enum(ART_FOLDERS);

export type Element = z.infer<typeof elementSchema>;
export type Tier = z.infer<typeof tierSchema>;
export type Slot = z.infer<typeof slotSchema>;
export type CoreStat = z.infer<typeof coreStatSchema>;
export type CombatStatus = z.infer<typeof combatStatusSchema>;
export type EventTemplate = z.infer<typeof eventTemplateSchema>;
export type ArtFolder = z.infer<typeof artFolderSchema>;

// ---------------------------------------------------------------------------
// Ids and numbers

export const ID_PATTERN = /^[a-z][a-z0-9_]*$/;

/** Every id, flag and reference: lower case letters, digits and `_`, starting with a letter. */
export const idSchema = z
  .string()
  .regex(ID_PATTERN, { message: "id must match ^[a-z][a-z0-9_]*$" });

/** Power values, counts and quantities. */
export const positiveInt = z.int().positive();
/** Prices and other amounts that may be zero but never negative. */
export const nonNegativeInt = z.int().nonnegative();
/** A change applied by an event. Zero would do nothing, so it is a mistake. */
export const nonZeroInt = z.int().refine((n) => n !== 0, { message: "must not be 0" });
/** A probability, 0 to 1 inclusive. */
export const chanceSchema = z.number().min(0).max(1);
/** A fraction of a stat used as a bonus or a mod, e.g. 0.3 for 30%. */
export const fractionSchema = z.number().min(-1).max(1);
/** A damage multiplier. */
export const multSchema = z.number().positive();

// ---------------------------------------------------------------------------
// Text

const THAI = /[฀-๿]/;

/** Text the player sees as a name, title, body or button label: not blank, at least one Thai letter. */
export const thaiText = z.string().superRefine((s, ctx) => {
  if (s.trim().length === 0) ctx.addIssue({ code: "custom", message: "must not be empty" });
  else if (!THAI.test(s)) ctx.addIssue({ code: "custom", message: "must contain Thai text" });
});

/** A description that may be only symbols and numbers, e.g. "× 1.0". */
export const descText = z.string().refine((s) => s.trim().length > 0, { message: "must not be empty" });

// ---------------------------------------------------------------------------
// Slot lists

/** One or more time slots; `any` stands alone. */
export const slotListSchema = z
  .array(slotSchema)
  .min(1)
  .refine((s) => !s.includes("any") || s.length === 1, {
    message: `"any" already means every slot; do not list it with other slots`,
  })
  .refine((s) => new Set(s).size === s.length, { message: "slots must not repeat" });

// ---------------------------------------------------------------------------
// Image paths

const ART_PATH = /^([^/]+)\/([^/]+)\.webp$/;
const ART_NAME = /^[a-z0-9][a-z0-9_]*$/;

function artPathProblem(path: string, folders: readonly ArtFolder[]): string | undefined {
  const m = ART_PATH.exec(path);
  if (!m) return `image path must look like "<folder>/<name>.webp", got "${path}"`;
  const [, folder = "", name = ""] = m;
  if (!(ART_FOLDERS as readonly string[]).includes(folder)) {
    return `image folder "${folder}" is not one of ${ART_FOLDERS.join(", ")}`;
  }
  if (!(folders as readonly string[]).includes(folder)) {
    return `image for this kind of entry must be in ${folders.map((f) => `${f}/`).join(" or ")}, got "${folder}/"`;
  }
  if (!ART_NAME.test(name)) return `image file name "${name}" must use only a-z, 0-9 and _`;
  return undefined;
}

/**
 * An image path under public/assets/, e.g. "icon/w_iron_sword.webp". Whether
 * the file exists is deliberately not checked: missing art is normal here and
 * the game shows a placeholder.
 */
export function artPath(...folders: ArtFolder[]) {
  const allowed: readonly ArtFolder[] = folders.length > 0 ? folders : ART_FOLDERS;
  return z.string().superRefine((path, ctx) => {
    const problem = artPathProblem(path, allowed);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });
}

/** File name of an art path without folder and extension. */
export function artFileName(path: string): string {
  return ART_PATH.exec(path)?.[2] ?? "";
}

/**
 * Project rule: the image of a monster, skill, item, character or pet is named
 * after its id. Called from those schemas' superRefine with the path of the
 * field inside the entry.
 */
export function checkArtPrefix(
  ctx: z.RefinementCtx,
  id: string,
  path: string,
  where: (string | number)[],
): void {
  const name = artFileName(path);
  // P4-01: a variant may borrow its family's image until it has its own: the
  // mid-grade foundation pill (id pill_foundation_mid) shows pill_foundation.
  if (name && !name.startsWith(id) && !id.startsWith(`${name}_`)) {
    ctx.addIssue({
      code: "custom",
      path: where,
      message: `image file name "${name}" must start with the entry id "${id}"`,
    });
  }
}

// ---------------------------------------------------------------------------
// Objects whose kind is told by a key

type Branches = Record<string, z.ZodType>;
type BranchOutput<B extends Branches> = z.output<B[keyof B]>;

/**
 * Parses a value with one branch chosen by `pick`. Unlike z.union, the errors
 * come from that one branch, with their real paths, instead of one "Invalid
 * input" per branch. `pick` returns the branch name, or a message saying why
 * none fits.
 */
export function pickUnion<B extends Branches>(
  what: string,
  branches: B,
  pick: (value: Record<string, unknown>) => { branch: keyof B } | { error: string },
): z.ZodType<BranchOutput<B>> {
  return z.unknown().transform((value, ctx): BranchOutput<B> => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      ctx.addIssue({ code: "custom", message: `${what} must be an object` });
      return z.NEVER;
    }
    const picked = pick(value as Record<string, unknown>);
    if ("error" in picked) {
      ctx.addIssue({ code: "custom", message: picked.error });
      return z.NEVER;
    }
    const schema = branches[picked.branch] as z.ZodType<BranchOutput<B>>;
    const result = schema.safeParse(value);
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({ code: "custom", message: issue.message, path: [...issue.path] });
      }
      return z.NEVER;
    }
    return result.data;
  }) as unknown as z.ZodType<BranchOutput<B>>;
}

/**
 * An object that carries exactly one of the branch names as a key, and that
 * key tells its kind: `{ "give": "mat_spirit_herb", "qty": 2 }` is a `give`.
 */
export function keyedUnion<B extends Branches>(what: string, branches: B): z.ZodType<BranchOutput<B>> {
  const names = Object.keys(branches);
  return pickUnion(what, branches, (value) => {
    const found = names.filter((k) => Object.hasOwn(value, k));
    if (found.length === 1) return { branch: found[0] as keyof B };
    if (found.length === 0) {
      return {
        error: `${what} has no known type key (keys: ${Object.keys(value).join(", ") || "none"}); expected exactly one of ${names.join(", ")}`,
      };
    }
    return { error: `${what} has ${found.length} type keys (${found.join(", ")}); exactly one is allowed` };
  });
}
