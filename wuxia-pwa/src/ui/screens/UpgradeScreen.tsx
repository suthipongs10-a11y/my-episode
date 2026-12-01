import { useMemo, useState } from "react";
import { canDo, type PlayerView, playerView } from "../../engine";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { ConfirmSheet } from "../components/Sheet";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { reasonSentence, UPGRADE_TEXT as T } from "../text/thai";

type HomeLevel = NonNullable<PlayerView["home"]>;

interface Row {
  label: string;
  value: (l: HomeLevel) => string;
  raw: (l: HomeLevel) => number;
}

const ROWS: readonly Row[] = [
  { label: T.qiPerSlot, value: (l) => `${l.qiPerSlot}`, raw: (l) => l.qiPerSlot },
  { label: T.storage, value: (l) => T.slots(l.storage), raw: (l) => l.storage },
  { label: T.herbPlots, value: (l) => T.plots(l.herbPlots), raw: (l) => l.herbPlots },
  { label: T.furnace, value: (l) => (l.furnace ? T.have : T.none), raw: (l) => (l.furnace ? 1 : 0) },
];

function LevelCard({ level, caption, better }: { level: HomeLevel; caption: string; better?: HomeLevel }) {
  return (
    <Panel className="home-card">
      <small className="home-caption">
        {caption} · {T.level(level.level)}
      </small>
      <Art path={level.art} alt={level.name} />
      <h3>{level.name}</h3>
      <dl>
        {ROWS.map((row) => (
          <div key={row.label} className={better && row.raw(level) > row.raw(better) ? "is-better" : ""}>
            <dt>{row.label}</dt>
            <dd>{row.value(level)}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

// Compares the house as it is with the next level, then asks before paying.
// Whether it can be done, and why not, is the engine's verdict.
export function UpgradeScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? playerView(game, data) : null), [game]);
  const verdict = useMemo(() => (game ? canDo(game, data, { type: "upgrade_home" }) : null), [game]);
  const [asking, setAsking] = useState(false);
  if (!game || !view || !view.home || !verdict) return null;
  const { home, nextHome } = view;

  const press = () => {
    if (!verdict.ok) {
      gameActions().refuse(verdict.reason);
      return;
    }
    setAsking(true);
  };

  const confirm = () => {
    setAsking(false);
    const store = gameActions();
    // Back to the house afterwards: its picture is the new level's.
    if (store.perform({ type: "upgrade_home" })) store.go("play");
  };

  return (
    <div className="info-screen upgrade">
      <ScreenHeader title={T.title} backLabel="กลับ" onBack={() => gameActions().go("play")} />

      {nextHome ? (
        <>
          <div className="home-compare">
            <LevelCard level={home} caption={T.now} />
            <LevelCard level={nextHome} caption={T.next} better={home} />
          </div>
          <Panel className="upgrade-buy">
            <div className="upgrade-price">
              <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-28" />
              <strong>{T.price(nextHome.price)}</strong>
              <span>เจ้ามี {view.coins}</span>
            </div>
            {!verdict.ok ? <p className="trade-why">{reasonSentence(verdict.reason, { data })}</p> : null}
            <button
              type="button"
              className={`btn btn-primary${verdict.ok ? "" : " is-blocked"}`}
              aria-disabled={!verdict.ok}
              onClick={press}
            >
              {T.button(nextHome.price)}
            </button>
            <p className="upgrade-note">{T.laterNote}</p>
          </Panel>
        </>
      ) : (
        <>
          <div className="home-compare single">
            <LevelCard level={home} caption={T.now} />
          </div>
          <Panel>
            <p className="empty-note">{T.maxed}</p>
          </Panel>
        </>
      )}

      {asking && nextHome ? (
        <ConfirmSheet
          title={T.confirmTitle(nextHome.name, nextHome.price)}
          body={T.confirmBody}
          yes={T.confirmYes}
          no={T.confirmNo}
          onYes={confirm}
          onNo={() => setAsking(false)}
        />
      ) : null}
    </div>
  );
}
