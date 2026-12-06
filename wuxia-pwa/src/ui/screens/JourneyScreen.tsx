import { useMemo, useState } from "react";
import { journeyOptions, playerView, type JourneyOption } from "../../engine";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { reasonSentence, reasonShort } from "../text/thai";
import { travelText } from "../text/travel";

function Road({ option, onGo }: { option: JourneyOption; onGo: (o: JourneyOption) => void }) {
  const ok = option.status.ok;
  return (
    <li className="news-row" data-city={option.city}>
      <div className="news-text">
        <strong className="news-name">{option.name}</strong>
        {option.here ? (
          <small className="news-gives">{travelText(data, "here")}</small>
        ) : (
          <span className="news-meta">
            <span>{travelText(data, "days", { days: option.days })}</span>
            <span>{travelText(data, "coins", { coins: option.coins })}</span>
          </span>
        )}
      </div>
      {option.here ? null : (
        <div className="news-side">
          <button
            type="button"
            className={`btn btn-small news-buy${ok ? " btn-primary" : " is-blocked"}`}
            aria-disabled={!ok}
            onClick={() => onGo(option)}
          >
            <span>{travelText(data, "go", { city: option.name })}</span>
            {option.status.ok ? null : <small>{reasonShort(option.status.reason, { data })}</small>}
          </button>
        </div>
      )}
    </li>
  );
}

// ON-09: the road list of the village square. Every road, price and refusal is
// the engine's (journeyOptions); every word is the data's (travel.words).
export function JourneyScreen() {
  const game = useGame((s) => s.game);
  const [note, setNote] = useState<string | null>(null);
  const options = useMemo(() => (game ? journeyOptions(game, data) : []), [game]);
  const me = useMemo(() => (game ? playerView(game, data) : null), [game]);
  if (!game || !me) return null;
  const store = gameActions();

  const go = (o: JourneyOption) => {
    if (!o.status.ok) return setNote(reasonSentence(o.status.reason, { data }));
    setNote(null);
    if (store.perform({ type: "journey", to: o.city })) store.go("play");
    else setNote(gameActions().narration?.lines[0] ?? null);
  };

  return (
    <div className="info-screen news journey">
      <div className="market-top news-top">
        <ScreenHeader title={travelText(data, "title")} backLabel={travelText(data, "back")} onBack={() => store.go("play")} />
        <p className="news-purse">
          <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-28" />
          <strong>{me.coins}</strong>
        </p>
      </div>
      <p className="news-greet">{travelText(data, "hint")}</p>
      {note ? (
        <Panel className="narration narration-warn news-note" live>
          <p>{note}</p>
        </Panel>
      ) : null}
      <Panel className="news-panel">
        <ul className="news-list">
          {options.map((o) => (
            <Road key={o.city} option={o} onGo={go} />
          ))}
        </ul>
      </Panel>
    </div>
  );
}
