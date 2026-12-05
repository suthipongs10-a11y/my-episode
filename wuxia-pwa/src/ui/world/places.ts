// ON-02C part B: the words of the player's city for the places of the village.
// Text in src/ui/text/ carries placeholders ({forest}, {home}, ...); they are
// filled here, from the engine's worldWords, so the same sentence reads with
// the player's own city's names. Without a life in progress the home city's
// words stand, which reads exactly as the text always did.
import { fillWorld, type GameState, homeWorldWords, PLACE_WORDS, worldWords, type WorldWords } from "../../engine";
import { gameData } from "../../data";

type GameData = typeof gameData;

let ambient: WorldWords | null = null;
let ambientFor: GameState | null = null;

/** The store tells this module which life is on screen; called whenever the game changes. */
export function trackWorld(game: GameState | null, data: GameData): void {
  if (game === ambientFor) return;
  ambientFor = game;
  ambient = game ? worldWords(game, data) : null;
}

/** The words in force: the life on screen, else the home city's. */
export function currentWords(data: GameData = gameData): WorldWords | null {
  return ambient ?? homeWorldWords(data);
}

const escapeRe = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const swaps = new WeakMap<WorldWords, { pattern: RegExp; map: Map<string, string> } | null>();

/**
 * The matcher that turns the home city's names for the eight places into
 * `to`'s. The names `to` already uses are matched too (and kept), longest
 * first, so a text that was filled before is not renamed twice ("ตลาด" inside a
 * longer market name of another city stays as it is).
 */
function swapOf(to: WorldWords, data: GameData) {
  if (!swaps.has(to)) {
    const home = homeWorldWords(data);
    const map = new Map<string, string>();
    if (home) for (const w of Object.values(PLACE_WORDS)) if (home[w] !== "" && to[w] !== "") map.set(home[w], to[w]);
    const keep = Object.values(PLACE_WORDS).flatMap((w) => (to[w] === "" ? [] : [to[w]]));
    for (const k of keep) if (!map.has(k)) map.set(k, k);
    const names = [...map.keys()].sort((x, y) => y.length - x.length);
    swaps.set(to, names.length === 0 ? null : { pattern: new RegExp(names.map(escapeRe).join("|"), "g"), map });
  }
  return swaps.get(to) ?? null;
}

/**
 * `text` as the player's city tells it. The text in src/ui/text/ is written
 * with the home city's names for the eight places of the village; here each
 * is replaced, in one pass, by the name the player's city gives it (the home
 * city's own words change nothing), and the world placeholders are filled.
 */
export const P = (text: string, words: WorldWords | null | undefined = undefined, data: GameData = gameData): string => {
  const to = words ?? currentWords(data);
  if (!to) return text;
  const swap = swapOf(to, data);
  const renamed = swap ? text.replace(swap.pattern, (name) => swap.map.get(name) ?? name) : text;
  return fillWorld(renamed, to);
};

/** The name this city gives place `id` (a locations.json id); the data's own name where the city gives none. */
export function placeNameOf(id: string, data: GameData, words: WorldWords | null | undefined = undefined): string {
  const w = words ?? currentWords(data);
  const word = Object.hasOwn(PLACE_WORDS, id) ? PLACE_WORDS[id as keyof typeof PLACE_WORDS] : undefined;
  const own = w && word ? w[word] : "";
  return own !== "" ? own : (data.locations.find((l) => l.id === id)?.name ?? "");
}
