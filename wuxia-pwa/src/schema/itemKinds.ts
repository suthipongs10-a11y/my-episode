// The item kinds of items.json, in one list a shop's `buys` (location.ts) can
// name without importing the item schemas.
export const ITEM_KINDS = ["weapon", "armor", "accessory", "token", "pill", "material", "misc", "egg"] as const;
export type ItemKindName = (typeof ITEM_KINDS)[number];
