import { useEffect } from "react";
import { Art } from "../components/Art";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { WORLD_UI as T } from "../text/world";
import { birthView } from "../world/worldView";
import "../styles/world.css";

/**
 * The birth city, told once when a life begins: the city's picture, its name,
 * two lines about it and the village the player was born in. The text sits
 * below the picture, never over it.
 */
export function BirthScreen() {
  const game = useGame((s) => s.game);
  const view = game ? birthView(game, data) : null;
  // Nothing to show for a city the data lacks: the game goes straight on.
  if (!view) return <BirthSkip />;
  return (
    <main className="birth-screen" data-part="birth">
      <figure className="birth-art">
        <Art path={view.art} alt="" />
      </figure>
      <div className="birth-text">
        <small className="birth-kicker">{T.birthKicker}</small>
        <h1 data-part="birth-city">{view.city}</h1>
        {view.intro.map((line, i) => (
          <p key={i} className="birth-line" data-part={`birth-line-${i + 1}`}>
            {line}
          </p>
        ))}
        <p className="birth-village" data-part="birth-village">
          {T.birthVillage(view.village)}
        </p>
      </div>
      <button type="button" className="btn btn-primary btn-big birth-go" data-act="birth-go" onClick={() => gameActions().dismissBirth()}>
        {T.birthGo}
      </button>
    </main>
  );
}

function BirthSkip() {
  useEffect(() => gameActions().dismissBirth(), []);
  return null;
}
