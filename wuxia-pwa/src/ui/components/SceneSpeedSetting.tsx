import { SCENE_SPEEDS, useSceneSpeed } from "../scene/pace";
import { SCENE_TEXT } from "../text/scenes";
import "../styles/scene.css";

/**
 * P4-08: the speed of the told scenes (full, fast, off), one control shared by
 * the loadout and the character screen; both read and write the same setting.
 */
export function SceneSpeedSetting() {
  const [speed, setSpeed] = useSceneSpeed();
  return (
    <div className="loadout-speed" role="radiogroup" aria-label={SCENE_TEXT.speedTitle} data-part="scene-speed">
      <p className="loadout-fight-note">{SCENE_TEXT.speedTitle}</p>
      <div className="loadout-speed-row">
        {SCENE_SPEEDS.map((sp) => (
          <button
            key={sp}
            type="button"
            role="radio"
            aria-checked={speed === sp}
            data-speed={sp}
            className={`btn loadout-speed-btn${speed === sp ? " btn-primary" : ""}`}
            onClick={() => setSpeed(sp)}
          >
            {SCENE_TEXT.speed[sp]}
          </button>
        ))}
      </div>
      <p className="loadout-fight-note">{SCENE_TEXT.speedNote}</p>
    </div>
  );
}
