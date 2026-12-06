import { useMemo } from "react";
import { alchemyView, canDo, placeActions, playerView, sectView, stableView, WORLD, type PlaceAction } from "../../engine";
import { SECT_UI } from "../text/phase4";
import { STABLE_UI } from "../text/stable";
import { DAY_OVER_TEXT as DO } from "../text/thai";
import { InboxButton } from "../arena/Inbox";
import { MailboxButton } from "../market/Mailbox";
import { ActionButton } from "../components/ActionButton";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { heroSceneArt, placeHeroArt, sceneArtFor, SCROLL_ITEM } from "../layout/sceneArt";
import { data } from "../store/instance";
import { P } from "../world/places";
import { gameActions, useGame } from "../store/useGame";
import { CHAT_UI } from "../text/feed";
import { travelText } from "../text/travel";

export function PlayScreen() {
  const game = useGame((s) => s.game);
  const online = useGame((s) => s.mode === "online");
  const narration = useGame((s) => s.narration);
  const saveFailed = useGame((s) => s.saveFailed);

  const view = useMemo(() => (game ? playerView(game, data) : null), [game]);
  const actions = useMemo(() => {
    if (!game) return [];
    // The sect yard's first button is "take the exam" in the data; for a disciple it opens the sect's page.
    const disciple = (sectView(game, data)?.rank ?? "none") !== "none";
    const furnace = alchemyView(game, data).furnace;
    const first = data.recipes[0];
    const noFurnace = first ? canDo(game, data, { type: "brew", recipe: first.id, fire: "mid", size: "small", choice: null }) : null;
    return placeActions(game, data).map((a) => {
      if (a.id === "sect_exam" && disciple) return { ...a, label: SECT_UI.title };
      // A furnace the player does not have yet says so on its button instead of opening an empty page.
      if (a.kind === "panel" && a.panel === "brew" && !furnace && noFurnace) return { ...a, status: noFurnace };
      return a;
    });
  }, [game]);
  const stable = useMemo(() => (game ? stableView(game, data) : null), [game]);
  if (!view) return null;

  const press = (action: PlaceAction) => {
    const store = gameActions();
    // The house upgrade shows the two levels and asks before paying; it is a screen, not a bare action.
    if (action.id === "upgrade_home") store.go("upgrade");
    else if (action.kind === "act" && action.action) store.perform(action.action);
    else if (action.kind === "panel" && action.panel === "brew" && !action.status.ok) store.refuse(action.status.reason);
    else if (action.kind === "panel" && action.panel) store.openPanel({ id: action.panel, title: action.label });
    // P3-08: a place action that opens a full screen (the breakthrough at home).
    else if (action.kind === "screen" && action.screen && action.status.ok) store.go(action.screen);
    else if (!action.status.ok) store.refuse(action.status.reason);
  };

  const dayOver = view.time.dayOver;
  const atHome = view.location?.id === "home";
  // ON-09: away from home the bed is the inn's, for its price: walk there, then take the room.
  const away = game !== null && game.cityNow !== game.city;
  const innPlace = data.world.empire.travel.inn.place;
  const atInn = view.location?.id === innPlace;
  const innName = data.locations.find((l) => l.id === innPlace)?.name ?? "";
  const endDay = () =>
    gameActions().perform(
      away ? (atInn ? { type: "inn_rest" } : { type: "travel", to: innPlace }) : atHome ? { type: "sleep" } : { type: "travel", to: "home" },
    );
  const endDayLabel = away ? travelText(data, atInn ? "restInn" : "goInn", { place: innName }) : atHome ? DO.sleep : P(DO.goHome);

  // At the hut the hero stands in front of it; everywhere else the place alone.
  const art = placeHeroArt(view, (game?.bag[SCROLL_ITEM] ?? 0) > 0) ?? heroSceneArt("home", view) ?? sceneArtFor(view);
  const placeName = view.place?.name ?? "";
  // The house's level names are the home city's own words (a ruined hut); another city names its house itself, so no subtitle there.
  const levelName = view.location?.levels && game?.city === WORLD.homeCity ? view.home?.name : null;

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
            {endDayLabel}
          </button>
        </Panel>
      ) : null}

      <InboxButton />
      {online ? (
        <button type="button" className="btn chat-link" data-part="to-chat" onClick={() => gameActions().go("chat")}>
          {CHAT_UI.title}
        </button>
      ) : null}
      <MailboxButton />

      {atHome && stable && (stable.pets.length > 0 || stable.nest !== null || stable.eggs.length > 0) ? (
        <button type="button" className="btn stable-link" data-part="to-stable" onClick={() => gameActions().go("stable")}>
          <Art path="icon/nav_pet.webp" alt="" className="icon icon-28" />
          <span>{STABLE_UI.toStable}</span>
          <small>{STABLE_UI.slots(stable.used, stable.capacity)}</small>
        </button>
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
      </div>
    </div>
  );
}
