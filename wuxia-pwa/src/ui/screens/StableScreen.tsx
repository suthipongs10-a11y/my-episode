// ON-08: the stable. Every kept beast, the slots, the nest. Reads stableView; the
// buttons are engine actions through the store's perform, so local and online play
// are the same screen.
import { useMemo, useState } from "react";
import { STABLE, stableView, type EggView } from "../../engine";
import { Art } from "../components/Art";
import { NoteBox, VerdictButton, Why, useNote } from "../components/Parts";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { ConfirmSheet, Sheet } from "../components/Sheet";
import { BeastCard, FeedSheet } from "../stable/parts";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { STABLE_UI as T } from "../text/stable";
import { itemNameOf } from "../text/thai";
import "../styles/stable.css";

const petNameOf = (id: string) => data.pets.find((p) => p.id === id)?.name ?? id;

function EggPicker({ eggs, onPick, onClose }: { eggs: EggView[]; onPick: (e: EggView) => void; onClose: () => void }) {
  return (
    <Sheet label={T.nestPick} onClose={onClose}>
      <h3 className="sheet-title">{T.nestPick}</h3>
      <p className="sheet-body">{T.nestPickNote}</p>
      <ul className="bag-list">
        {eggs.map((e) => (
          <li key={e.item} className="egg-row" data-egg={e.item}>
            <Art path={data.items.find((i) => i.id === e.item)?.art ?? ""} alt="" className="icon icon-48" />
            <div className="trade-text">
              <strong>{itemNameOf(data, e.item)}</strong>
              <small>
                {T.eggDays(e.hatchDays)} · {T.eggHave(e.have)}
              </small>
              <small>
                {T.eggMay} {e.hatches.map((h) => `${petNameOf(h.pet)} ${Math.round(h.share * 100)}%`).join(" · ")}
              </small>
              <Why verdict={e.verdict} />
            </div>
            <VerdictButton verdict={e.verdict} label={T.eggLay} tag={`lay-${e.item}`} onPress={() => onPick(e)} />
          </li>
        ))}
      </ul>
      <div className="sheet-buttons">
        <button type="button" className="btn" onClick={onClose}>
          {T.close}
        </button>
      </div>
    </Sheet>
  );
}

export function StableScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? stableView(game, data) : null), [game]);
  const { note, say } = useNote(null);
  const [feeding, setFeeding] = useState<number | null>(null);
  const [releasing, setReleasing] = useState<number | null>(null);
  const [laying, setLaying] = useState(false);
  if (!game || !view) return null;
  const store = gameActions();
  const next = STABLE.capacity.find((c) => c > view.capacity) ?? null;
  const releaseTarget = releasing === null ? null : view.pets.find((p) => p.key === releasing);
  const nestEgg = view.nest ? data.items.find((i) => i.id === view.nest?.egg) : null;

  const lay = (e: EggView) => {
    if (!e.verdict.ok) {
      store.refuse(e.verdict.reason);
    } else {
      store.perform({ type: "egg_incubate", item: e.item });
      setLaying(false);
    }
    say();
  };

  return (
    <div className="info-screen stable-screen">
      <ScreenHeader title={T.title} backLabel={T.back} onBack={() => store.go("play")} />

      <Panel className="stat-panel stable-slots" label={T.slotsTitle}>
        <div className="skill-head">
          <h3>{T.slotsTitle}</h3>
          <span data-part="slots">{T.slots(view.used, view.capacity)}</span>
        </div>
        <div className="slot-pips" aria-hidden="true">
          {Array.from({ length: view.capacity }, (_, i) => (
            <i key={i} className={i < view.used ? "is-used" : ""} />
          ))}
        </div>
        <p className="bt-note">
          {T.slotsLeft(view.room)} · {T.slotsEggNote}
        </p>
        {next !== null ? (
          <>
            <p className="bt-note" data-part="more-slots">
              {T.moreSlots(next)}
            </p>
            <button type="button" className="btn trade-button" onClick={() => store.go("upgrade")}>
              {T.moreSlotsGo}
            </button>
          </>
        ) : (
          <p className="bt-note">{T.slotsMax}</p>
        )}
        {game.location !== STABLE.place ? <p className="trade-why">{T.homeOnly}</p> : null}
      </Panel>

      <Panel className="stat-panel stable-nest" label={T.nestTitle}>
        <h3>{T.nestTitle}</h3>
        {view.nest ? (
          <div className="nest-row" data-part="nest">
            <Art path={nestEgg?.art ?? ""} alt="" className="icon icon-48 nest-egg" />
            <div className="trade-text">
              <strong>{itemNameOf(data, view.nest.egg)}</strong>
              <small data-part="nest-nights">{T.nestNights(view.nest.nightsLeft)}</small>
              <small>{T.nestHatchDay(view.nest.hatchDay)}</small>
            </div>
          </div>
        ) : (
          <>
            <p className="bt-note">{view.eggs.length > 0 ? T.nestEmpty : T.nestNone}</p>
            {view.eggs.length > 0 ? (
              <button type="button" className="btn btn-primary" data-act="open-nest" onClick={() => setLaying(true)}>
                {T.nestLay}
              </button>
            ) : null}
          </>
        )}
      </Panel>

      {note ? <NoteBox note={note} /> : null}

      {view.pets.length === 0 ? (
        <Panel>
          <p className="empty-note" data-part="stable-empty">
            {T.empty}
          </p>
        </Panel>
      ) : (
        <ul className="bag-list beast-list">
          {view.pets.map((v) => (
            <BeastCard
              key={v.key}
              v={v}
              onFeed={() => setFeeding(v.key)}
              onRelease={() => setReleasing(v.key)}
              onDetail={() => store.go("pet")}
            />
          ))}
        </ul>
      )}

      {feeding !== null ? <FeedSheet beastKey={feeding} onClose={() => setFeeding(null)} /> : null}
      {laying ? <EggPicker eggs={view.eggs} onPick={lay} onClose={() => setLaying(false)} /> : null}
      {releaseTarget ? (
        <ConfirmSheet
          title={T.releaseTitle(releaseTarget.pet.name)}
          body={T.releaseBody}
          yes={T.releaseYes}
          no={T.releaseNo}
          onYes={() => {
            store.perform({ type: "pet_release", pet: releaseTarget.key });
            setReleasing(null);
            say();
          }}
          onNo={() => setReleasing(null)}
        />
      ) : null}
    </div>
  );
}
