import { type CSSProperties, useLayoutEffect, useMemo, useRef, useState } from "react";
import { playerView, travelOptions, type TravelOption, worldWords } from "../../engine";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { type LabelBox, type LabelPlace, MAP_ASPECT, MAP_PICTURE, MAP_SPOTS, placeLabels } from "../layout/mapLayout";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { HALL_UI } from "../text/arena";
import { describeCondition, reasonSentence } from "../text/thai";
import { artOrHome } from "../world/worldView";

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
  const mapArt = useMemo(() => {
    const map = game ? playerView(game, data).map : null;
    return map ? artOrHome(map.art, map.fallbackArt) : MAP_PICTURE;
  }, [game]);
  // The player's own village by name (the birth city's), not the home city's wording for every city.
  const title = useMemo(() => {
    const village = game ? worldWords(game, data)?.village : undefined;
    return village ? `แผนที่${village}` : "แผนที่หมู่บ้าน";
  }, [game]);
  const mapRef = useRef<HTMLDivElement>(null);
  const [labelPlaces, setLabelPlaces] = useState<Record<string, LabelPlace>>({});
  // Another city's names are longer: each name finds its own side of its dot (placeLabels), measured as drawn.
  const namesKey = options.map((o) => o.look.name).join("|");
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const measure = () => {
      const { width, height } = map.getBoundingClientRect();
      const boxes: LabelBox[] = options.flatMap((o) => {
        const spot = MAP_SPOTS[o.location.id];
        const label = map.querySelector<HTMLElement>(`[data-spot="${o.location.id}"] .hotspot-label`);
        if (!spot || !label) return [];
        return [{ id: o.location.id, cx: (spot.x / 100) * width + (spot.nudge?.x ?? 0), cy: (spot.y / 100) * height + (spot.nudge?.y ?? 0), w: label.offsetWidth, h: label.offsetHeight, prefer: spot.label }];
      });
      const next = placeLabels(boxes, width, height);
      setLabelPlaces((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(map);
    return () => watch.disconnect();
  }, [namesKey]); // eslint-disable-line react-hooks/exhaustive-deps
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
      <ScreenHeader title={title} backLabel="กลับ" onBack={() => gameActions().go("play")} />

      <div className="map" ref={mapRef} style={{ aspectRatio: MAP_ASPECT }}>
        <Art path={mapArt} alt={title} />
        {options.map((option) => {
          const spot = MAP_SPOTS[option.location.id];
          if (!spot) return null;
          const locked = lockText(option) !== null;
          const place = labelPlaces[option.location.id];
          const style: CSSProperties & Record<"--dx", string> = {
            "--dx": `${place?.dx ?? 0}px`,
            left: `calc(${spot.x}% + ${spot.nudge?.x ?? 0}px)`,
            top: `calc(${spot.y}% + ${spot.nudge?.y ?? 0}px)`,
          };
          const state = option.here ? " is-here" : locked ? " is-locked" : "";
          return (
            <button
              key={option.location.id}
              type="button"
              data-spot={option.location.id}
              className={`hotspot label-${place?.side ?? spot.label}${state}${selected === option.location.id ? " is-selected" : ""}`}
              style={style}
              aria-label={option.look.name}
              aria-current={option.here ? "location" : undefined}
              onClick={() => choose(option)}
            >
              <span className="pin">
                {locked ? <Art path="icon/ui_lock.webp" alt="" className="icon icon-22" /> : null}
              </span>
              <span className="hotspot-label" aria-hidden="true">
                {option.look.name}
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
                  <span className="place-name">{option.look.name}</span>
                  {option.here ? <small>เจ้าอยู่ที่นี่</small> : null}
                  {lock !== null ? <small>{lock}</small> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <button type="button" className="btn btn-big hall-entry" data-act="open-hall" onClick={() => gameActions().go("boards")}>
        <span>{HALL_UI.entry}</span>
        <small>{HALL_UI.entryNote}</small>
      </button>
    </div>
  );
}
