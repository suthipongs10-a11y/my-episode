import { Art, isRegisteredArt } from "../components/Art";
import { ELEMENT_COLOR, FX_PATH } from "./fx";
import type { Target } from "./timeline";
import type { ActiveCue } from "./usePlayback";

interface CueLayerProps {
  target: Target;
  cues: readonly ActiveCue[];
}

// The effect pictures, damage numbers, words and status icons of one side. The
// pictures are drawn on black and laid with `mix-blend-mode: screen` (battle.css),
// so this layer must not sit inside anything that makes its own stacking context
// between it and the picture it lies over (the stage and the player row do not).
// A picture that is not registered is simply not drawn; the number still is.
export function CueLayer({ target, cues }: CueLayerProps) {
  return (
    <div className={`cue-layer cue-${target}`} aria-hidden="true">
      {cues.map(({ id, cue }) => {
        if (!("target" in cue) || cue.target !== target) return null;
        const dx = ((id % 3) - 1) * (target === "player" ? 36 : 26);
        switch (cue.kind) {
          case "fx": {
            // A sect skill's own picture when it is drawn; else the stock picture of the beat.
            const path = cue.art !== undefined && isRegisteredArt(cue.art) ? cue.art : FX_PATH[cue.fx];
            return isRegisteredArt(path) ? (
              <Art key={id} path={path} alt="" className={`fx fx-${cue.fx}${cue.big ? " fx-big" : ""}${cue.hit ? " fx-hit" : ""}`} />
            ) : null;
          }
          case "number":
            return (
              <span
                key={id}
                className={`num${cue.crit ? " num-crit" : ""}${cue.tone === "heal" ? " num-heal" : ""}`}
                style={{ color: ELEMENT_COLOR[cue.tone], ["--dx" as string]: `${dx}px` }}
              >
                {cue.text}
                {cue.tags && cue.tags.length > 0 ? (
                  <span className="num-tags">
                    {cue.tags.map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                  </span>
                ) : null}
              </span>
            );
          case "word":
            return (
              <span key={id} className={`word${cue.big ? " word-big" : ""}`}>
                {cue.text}
              </span>
            );
          case "icon":
            return (
              <span key={id} className={`pop-icon pop-${cue.change}`}>
                {cue.icon ? <Art path={cue.icon} alt="" className="pop-img" /> : null}
                <span className="pop-label">{cue.label}</span>
              </span>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
