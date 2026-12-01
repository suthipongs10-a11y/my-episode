import { type CSSProperties, useMemo, useState } from "react";
import { travelOptions, type TravelOption } from "../../engine";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { MAP_ASPECT, MAP_PICTURE, MAP_SPOTS } from "../layout/mapLayout";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { describeCondition, reasonSentence } from "../text/thai";

const HINT = "แตะสถานที่เพื่อเดินทางไป";

/** Why a place cannot be entered, as a phrase; null when it can be. */
function lockText(option: TravelOption): string | null {
  const { status } = option;
  if (status.ok || status.reason.code !== "location_locked") return null;
  return describeCondition(status.reason.unmet, { data });
}

export function MapScreen() {
  const game = useGame((s) => s.game);
  const options = useMemo(() => (game ? travelOptions(game, data) : []), [game]);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<string>(HINT);

  const choose = (option: TravelOption) => {
    const store = gameActions();
    if (option.here) {
      store.go("play");
      return;
    }
    if (!option.status.ok) {
      setSelected(option.location.id);
      setNotice(reasonSentence(option.status.reason, { data }));
      return;
    }
    if (store.perform({ type: "travel", to: option.location.id })) store.go("play");
  };

  return (
    <div className="map-screen">
      <ScreenHeader title="แผนที่หมู่บ้าน" backLabel="กลับ" onBack={() => gameActions().go("play")} />

      <div className="map" style={{ aspectRatio: MAP_ASPECT }}>
        <Art path={MAP_PICTURE} alt="แผนที่หมู่บ้าน" />
        {options.map((option) => {
          const spot = MAP_SPOTS[option.location.id];
          if (!spot) return null;
          const locked = lockText(option) !== null;
          const style: CSSProperties = {
            left: `calc(${spot.x}% + ${spot.nudge?.x ?? 0}px)`,
            top: `calc(${spot.y}% + ${spot.nudge?.y ?? 0}px)`,
          };
          const state = option.here ? " is-here" : locked ? " is-locked" : "";
          return (
            <button
              key={option.location.id}
              type="button"
              className={`hotspot label-${spot.label}${state}${selected === option.location.id ? " is-selected" : ""}`}
              style={style}
              aria-label={option.location.name}
              aria-current={option.here ? "location" : undefined}
              onClick={() => choose(option)}
            >
              <span className="pin">
                {locked ? <Art path="icon/ui_lock.webp" alt="" className="icon icon-22" /> : null}
              </span>
              <span className="hotspot-label" aria-hidden="true">
                {option.location.name}
              </span>
            </button>
          );
        })}
      </div>

      <Panel className="map-notice" label="ข้อความจากแผนที่" live>
        <p>{notice}</p>
      </Panel>

      <ul className="place-list">
        {options.map((option) => {
          const lock = lockText(option);
          return (
            <li key={option.location.id}>
              <button
                type="button"
                className={`btn place-row${option.here ? " is-here" : ""}${lock !== null ? " is-blocked" : ""}${
                  selected === option.location.id ? " is-selected" : ""
                }`}
                aria-disabled={lock !== null}
                aria-current={option.here ? "location" : undefined}
                onClick={() => choose(option)}
              >
                <span className="place-mark">
                  {lock !== null ? <Art path="icon/ui_lock.webp" alt="" className="icon icon-28" /> : <i className="dot" />}
                </span>
                <span className="place-text">
                  <span className="place-name">{option.location.name}</span>
                  {option.here ? <small>เจ้าอยู่ที่นี่</small> : null}
                  {lock !== null ? <small>{lock}</small> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
