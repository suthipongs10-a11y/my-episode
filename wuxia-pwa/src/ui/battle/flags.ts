// What the cues of a command's playback ask the screen to do, as the latest of
// each kind. The screen keys an element by the id of its cue, so a cue that
// comes again (a second hit) restarts the element's animation.
import type { ActiveCue } from "./usePlayback";
import type { Cue } from "./timeline";

type Of<K extends Cue["kind"]> = Extract<Cue, { kind: K }>;
interface With<K extends Cue["kind"]> {
  id: number;
  cue: Of<K>;
}

export interface Flags {
  lunge: With<"lunge"> | null;
  cast: With<"cast"> | null;
  foeJolt: With<"jolt"> | null;
  playerJolt: With<"jolt"> | null;
  flash: With<"flash"> | null;
  punch: With<"punch"> | null;
  hurt: With<"hurt"> | null;
  shake: With<"shake"> | null;
  edge: With<"edge"> | null;
  charge: With<"charge"> | null;
  breakBanner: With<"breakBanner"> | null;
  foeOut: With<"foeOut"> | null;
  foeIn: With<"foeIn"> | null;
  playerDown: boolean;
  guardUp: boolean;
  /** The beast's turn is on (P4-04). */
  petAct: With<"petAct"> | null;
}

export const NO_FLAGS: Flags = {
  lunge: null,
  cast: null,
  foeJolt: null,
  playerJolt: null,
  flash: null,
  punch: null,
  hurt: null,
  shake: null,
  edge: null,
  charge: null,
  breakBanner: null,
  foeOut: null,
  foeIn: null,
  playerDown: false,
  guardUp: false,
  petAct: null,
};

export function deriveFlags(cues: readonly ActiveCue[]): Flags {
  const f: Flags = { ...NO_FLAGS };
  for (const { id, cue } of cues) {
    switch (cue.kind) {
      case "lunge":
        f.lunge = { id, cue };
        break;
      case "cast":
        f.cast = { id, cue };
        break;
      case "jolt":
        if (cue.target === "foe") f.foeJolt = { id, cue };
        else f.playerJolt = { id, cue };
        break;
      case "flash":
        f.flash = { id, cue };
        break;
      case "punch":
        f.punch = { id, cue };
        break;
      case "hurt":
        f.hurt = { id, cue };
        break;
      case "shake":
        f.shake = { id, cue };
        break;
      case "edge":
        f.edge = { id, cue };
        break;
      case "charge":
        f.charge = { id, cue };
        break;
      case "breakBanner":
        f.breakBanner = { id, cue };
        break;
      case "foeOut":
        f.foeOut = { id, cue };
        break;
      case "foeIn":
        f.foeIn = { id, cue };
        break;
      case "playerDown":
        f.playerDown = true;
        break;
      case "guardUp":
        f.guardUp = true;
        break;
      case "petAct":
        f.petAct = { id, cue };
        break;
      default:
        break;
    }
  }
  return f;
}
