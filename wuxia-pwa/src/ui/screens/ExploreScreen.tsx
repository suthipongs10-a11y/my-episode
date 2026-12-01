import { useMemo } from "react";
import { exploreView } from "../../engine";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { EVENT_SCREEN_TEXT as T, reasonShort } from "../text/thai";

// The explore button's depth list (P3-01): one button per forest depth, the
// engine's verdict on each. After exploring, the main screen tells what was found.
export function ExploreScreen() {
  const game = useGame((s) => s.game);
  const depths = useMemo(() => (game ? exploreView(game, data) : []), [game]);
  if (!game) return null;
  const store = gameActions();
  return (
    <div className="info-screen explore">
      <ScreenHeader title={T.exploreTitle} backLabel="กลับ" onBack={() => store.go("play")} />
      <div className="actions" role="group" aria-label={T.exploreTitle}>
        {depths.map((d) => (
          <button
            key={d.depth}
            type="button"
            className={`btn${d.verdict.ok ? " btn-primary" : " is-blocked"}`}
            aria-disabled={!d.verdict.ok}
            onClick={() => {
              if (store.perform({ type: "explore", depth: d.depth })) store.go("play");
            }}
          >
            {d.name}
            {d.verdict.ok ? null : <small className="action-note">{` · ${reasonShort(d.verdict.reason, { data })}`}</small>}
          </button>
        ))}
      </div>
    </div>
  );
}
