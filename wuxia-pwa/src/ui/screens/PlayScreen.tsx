import { useMemo } from "react";
import { breakthroughView, placeActions, playerView, type PlaceAction } from "../../engine";
import { BREAKTHROUGH_UI as BT, DAY_OVER_TEXT as DO } from "../text/thai";
import { ActionButton } from "../components/ActionButton";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { sceneArtFor } from "../layout/sceneArt";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";

export function PlayScreen() {
  const game = useGame((s) => s.game);
  const narration = useGame((s) => s.narration);
  const saveFailed = useGame((s) => s.saveFailed);

  const view = useMemo(() => (game ? playerView(game, data) : null), [game]);
  const actions = useMemo(() => (game ? placeActions(game, data) : []), [game]);
  const bt = useMemo(() => (game && game.location === "home" ? breakthroughView(game, data) : null), [game]);
  if (!view) return null;

  const press = (action: PlaceAction) => {
    const store = gameActions();
    // The house upgrade shows the two levels and asks before paying; it is a screen, not a bare action.
    if (action.id === "upgrade_home") store.go("upgrade");
    else if (action.kind === "act" && action.action) store.perform(action.action);
    else if (action.kind === "panel" && action.panel) store.openPanel({ id: action.panel, title: action.label });
    else if (!action.status.ok) store.refuse(action.status.reason);
  };

  const dayOver = view.time.dayOver;
  const atHome = view.location?.id === "home";
  const endDay = () => gameActions().perform(atHome ? { type: "sleep" } : { type: "travel", to: "home" });

  const art = sceneArtFor(view);
  const placeName = view.location?.name ?? "";
  const levelName = view.location?.levels ? view.home?.name : null;

  return (
    <div className="play">
      <figure className="scene">
        {art ? <Art path={art} alt={placeName} /> : null}
        <figcaption className="scene-name">
          <h2>{placeName}</h2>
          {levelName ? <span>{levelName}</span> : null}
        </figcaption>
      </figure>

      {dayOver ? (
        <Panel className="day-over" label={DO.title}>
          <h3>{DO.title}</h3>
          <p>{DO.body}</p>
          <button type="button" className="btn btn-primary" onClick={endDay}>
            {atHome ? DO.sleep : DO.goHome}
          </button>
        </Panel>
      ) : null}

      <Panel className={`narration narration-${narration?.tone ?? "info"}`} label="เหตุการณ์ล่าสุด" live>
        {(narration?.lines ?? []).map((line, i) => (
          <p key={`${i}-${line}`}>{line}</p>
        ))}
        {saveFailed ? <p className="narration-save">บันทึกเกมไม่สำเร็จ เกมยังเล่นต่อได้แต่เซฟอาจไม่ครบ</p> : null}
      </Panel>

      <div className="actions" role="group" aria-label="สิ่งที่ทำได้ที่นี่">
        {actions.map((action) => (
          <ActionButton key={action.id} action={action} onPress={press} />
        ))}
        {bt?.next ? (
          <button type="button" className="btn action-button" data-action="breakthrough" onClick={() => gameActions().go("breakthrough")}>
            <span className="action-label">{BT.entryHome}</span>
            <span className="action-note">{`${BT.next}: ${bt.next.name} ›`}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
