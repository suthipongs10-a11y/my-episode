// ON-08: what the stable puts over any screen: the sheet for a beast waiting
// because the stable was full, and the reveal of an egg hatching.
import { useEffect, useMemo, useState } from "react";
import { canDo, stableView } from "../../engine";
import { useReducedMotion } from "../battle/prefs";
import { Art } from "../components/Art";
import { Why } from "../components/Parts";
import { Sheet } from "../components/Sheet";
import { useReveal } from "../events/useReveal";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { GRADE_CARE, STABLE_UI as T } from "../text/stable";
import { itemNameOf } from "../text/thai";
import { GradeBadge } from "./parts";

type Pending = { keep: boolean; release: number | null } | null;

/**
 * A strip under the status bar while a beast waits, and the sheet that settles
 * it. The sheet opens by itself the first time a beast waits; "decide later"
 * folds it into the strip, which opens it again from any screen.
 */
export function ArrivalHost({ sheetAllowed }: { sheetAllowed: boolean }) {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? stableView(game, data) : null), [game]);
  const waiting = view?.arrivals[0] ?? null;
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  // Open by itself once for each beast that starts waiting.
  const tag = waiting === null ? null : `${waiting}:${view?.arrivals.length ?? 0}:${game?.day ?? 0}`;
  useEffect(() => {
    if (tag !== null && tag !== seen) {
      setSeen(tag);
      setOpen(true);
    }
    if (tag === null) {
      setSeen(null);
      setOpen(false);
      setPending(null);
    }
  }, [tag, seen]);

  if (!game || !view || waiting === null || !view.arrival) return null;
  const pet = data.pets.find((p) => p.id === waiting);
  if (!pet) return null;
  const store = gameActions();
  const showSheet = open && sheetAllowed;
  const settle = (p: NonNullable<Pending>) => {
    store.perform({ type: "pet_arrival", keep: p.keep, release: p.release });
    setPending(null);
  };
  const swapOut = pending && pending.release !== null ? view.pets.find((p) => p.key === pending.release) : null;

  return (
    <>
      <button type="button" className="arrival-strip" data-part="arrival-strip" onClick={() => setOpen(true)}>
        <Art path={pet.art[0] ?? ""} alt="" className="icon icon-28" />
        <span>{T.arrivalBanner(pet.name)}</span>
        <span aria-hidden="true">›</span>
      </button>
      {showSheet ? (
        <Sheet label={T.arrivalTitle(pet.name)} onClose={() => (pending ? setPending(null) : setOpen(false))}>
          <div className="arrival-head" data-part="arrival-sheet">
            <Art path={pet.art[0] ?? ""} alt={pet.name} className="beast-img" />
            <div className="beast-title">
              <h3 className="sheet-title">{T.arrivalTitle(pet.name)}</h3>
              <GradeBadge grade={pet.grade} />
              <small>{GRADE_CARE[pet.grade]}</small>
            </div>
          </div>
          {pending ? (
            <>
              <p className="sheet-body" data-part="arrival-confirm">
                {pending.keep && swapOut ? T.arrivalConfirmSwap(swapOut.pet.name, pet.name) : T.arrivalConfirmLetGo(pet.name)}
              </p>
              <div className="sheet-buttons">
                <button type="button" className="btn btn-primary" data-act="arrival-yes" onClick={() => settle(pending)}>
                  {T.arrivalYes}
                </button>
                <button type="button" className="btn" onClick={() => setPending(null)}>
                  {T.arrivalNo}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="sheet-body">{view.room > 0 ? T.arrivalRoomBody : T.arrivalBody(view.capacity)}</p>
              {view.arrivals.length > 1 ? <p className="bt-note">{T.arrivalMore(view.arrivals.length - 1)}</p> : null}
              <div className="sheet-buttons">
                {view.room > 0 ? (
                  <button type="button" className="btn btn-primary" data-act="arrival-keep" disabled={!view.arrival.keep.ok} onClick={() => settle({ keep: true, release: null })}>
                    {T.arrivalKeep}
                  </button>
                ) : null}
              </div>
              {view.room === 0 ? (
                <>
                  <h4 className="arrival-sub">{T.arrivalSwap}</h4>
                  <ul className="bag-list">
                    {view.pets.map((v) => {
                      const verdict = canDo(game, data, { type: "pet_arrival", keep: true, release: v.key });
                      return (
                        <li key={v.key} className="arrival-swap" data-swap={v.key}>
                          <Art path={v.art} alt="" className="icon icon-48" />
                          <div className="trade-text">
                            <strong>{v.pet.name}</strong>
                            <span className="beast-tags">
                              <GradeBadge grade={v.grade} />
                              {v.following ? <span className="beast-tag is-follow">{T.following}</span> : null}
                            </span>
                            <Why verdict={verdict} />
                          </div>
                          <button
                            type="button"
                            className="btn trade-button"
                            data-act={`swap-${v.key}`}
                            aria-disabled={!verdict.ok}
                            onClick={() => (verdict.ok ? setPending({ keep: true, release: v.key }) : store.refuse(verdict.reason))}
                          >
                            {T.arrivalSwapGo(v.pet.name)}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : null}
              <div className="sheet-buttons">
                <button type="button" className="btn" data-act="arrival-letgo" onClick={() => setPending({ keep: false, release: null })}>
                  {T.arrivalLetGo}
                </button>
                <button type="button" className="btn" data-act="arrival-later" onClick={() => setOpen(false)}>
                  {T.arrivalLater}
                </button>
              </div>
            </>
          )}
        </Sheet>
      ) : null}
    </>
  );
}

const FATE_LINE = { joined: T.hatchJoined, stabled: T.hatchStabled, waiting: T.hatchWaiting } as const;

/** The egg cracks and the newborn appears. Tap to skip; reduced motion shows the end at once. */
export function HatchReveal() {
  const hatch = useGame((s) => s.hatch);
  const reduced = useReducedMotion();
  const reveal = useReveal(hatch?.seq ?? 0, [1100, 900], reduced);
  useEffect(() => {
    if (!hatch) return undefined;
    gameActions().setTelling(!reveal.done);
    return () => gameActions().setTelling(false);
  }, [hatch, reveal.done]);
  if (!hatch) return null;
  const pet = data.pets.find((p) => p.id === hatch.pet);
  const egg = data.items.find((i) => i.id === hatch.egg);
  if (!pet) return null;
  return (
    <div className="hatch-reveal" role="dialog" aria-modal="true" aria-label={T.hatchTitle} data-part="hatch" data-stage={reveal.stage} onClick={reveal.done ? undefined : reveal.skip}>
      <div className="hatch-art">
        {reveal.stage < 2 ? (
          <Art path={egg?.art ?? ""} alt="" className={`hatch-egg${reveal.stage === 0 ? " is-shaking" : " is-cracked"}`} />
        ) : (
          <Art path={pet.art[0] ?? ""} alt={pet.name} className="hatch-pet" />
        )}
      </div>
      {reveal.stage === 0 ? <p>{T.hatchShake}</p> : null}
      {reveal.stage === 1 ? <p>{T.hatchCrack}</p> : null}
      {reveal.stage >= 2 ? (
        <>
          <h2 data-part="hatch-name">{T.hatchBorn(pet.name)}</h2>
          <GradeBadge grade={pet.grade} />
          <p className="bt-note">{T.hatchFromEgg(itemNameOf(data, hatch.egg))}</p>
          <p>{FATE_LINE[hatch.fate]}</p>
        </>
      ) : null}
      {reveal.done ? (
        <button type="button" className="btn btn-primary" data-act="hatch-done" onClick={() => gameActions().finishHatch()}>
          {T.hatchDone}
        </button>
      ) : (
        <p className="ev-hint">{T.hatchSkip}</p>
      )}
    </div>
  );
}
