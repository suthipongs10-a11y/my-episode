import { useMemo, useState } from "react";
import {
  type Action,
  bestiaryView,
  canDo,
  type DepthEntry,
  evaluateCondition,
  type GameState,
  huntView,
  playerView,
  type Reason,
  STREAK,
  type Verdict,
} from "../../engine";
import { LOW_HP_RATIO } from "../battle/constants";
import { Art } from "../components/Art";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { ConfirmSheet } from "../components/Sheet";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { BESTIARY_TEXT, depthLockText, HUNT_TEXT as T, reasonSentence, reasonShort } from "../text/thai";

type Cond = Parameters<typeof evaluateCondition>[0];
type Defeat = NonNullable<Cond["defeat"]>;

/**
 * How far the player is toward a kill count, asked of the engine: the most the
 * condition can be raised to while it still holds. The screen counts nothing.
 */
function defeatProgress(game: GameState, d: Defeat): number {
  const need = d.distinct ?? d.count ?? 0;
  for (let k = need; k > 0; k--) {
    const cond: Cond = { defeat: d.distinct !== undefined ? { ...d, distinct: k } : { ...d, count: k } };
    if (evaluateCondition(cond, game, data)) return k;
  }
  return 0;
}

function lockOf(game: GameState, depth: DepthEntry): { text: string; have: number; need: number } | null {
  const v: Verdict = depth.hunt;
  if (v.ok || v.reason.code !== "depth_locked") return null;
  const d = v.reason.unmet.defeat;
  const have = d ? defeatProgress(game, d) : null;
  return {
    text: depthLockText(v.reason.unmet, have, { data }),
    have: have ?? 0,
    need: d ? (d.distinct ?? d.count ?? 0) : 0,
  };
}

/** huntView().streaks also lists streaks not yet earned (P2-06); `building` below shows those. */
const streakLocked = (v: Verdict) => !v.ok && v.reason.code === "streak_locked";

// The forest as a list of choices: the three depths, the elites of the open
// ones, the streaks, and the way to the loadout. Every "can I?" is the engine's
// verdict for the very action the button sends.
export function HuntScreen() {
  const game = useGame((s) => s.game);
  const [pending, setPending] = useState<Action | null>(null);
  /** Why the last refused button was refused; cleared by the next try. */
  const [note, setNote] = useState<string | null>(null);
  const view = useMemo(() => (game ? huntView(game, data) : null), [game]);
  const me = useMemo(() => (game ? playerView(game, data) : null), [game]);
  // Normal monsters the player has beaten at least once but not often enough for a streak.
  const building = useMemo(() => {
    if (!game || !view) return [];
    const ready = new Set(view.streaks.filter((s) => !streakLocked(s.verdict)).map((s) => s.monster.id));
    return bestiaryView(game, data).flatMap((e) => {
      const m = data.monsters.find((x) => x.id === e.card.id);
      if (!m || m.tier !== "normal" || m.spawn !== "wild" || e.wins === 0 || ready.has(m.id)) return [];
      if (!m.habitats.some((h) => h.location === "forest")) return [];
      const verdict = canDo(game, data, { type: "hunt_streak", monster: m.id });
      return verdict.ok || verdict.reason.code !== "streak_locked" ? [] : [{ card: e.card, verdict, wins: e.wins }];
    });
  }, [game, view]);
  if (!game || !view || !me) return null;

  const low = me.hp < me.combat.maxHp * LOW_HP_RATIO;
  const store = gameActions();

  const start = (action: Action) => {
    setNote(null);
    if (low) setPending(action);
    else if (!store.perform(action)) setNote(gameActions().narration?.lines[0] ?? null);
  };
  const refuse = (reason: Reason) => setNote(reasonSentence(reason, { data }));

  return (
    <div className="info-screen hunt">
      <ScreenHeader title={T.title} backLabel="กลับ" onBack={() => store.go("play")} />

      <Panel className="hunt-state" label={T.yourState}>
        <p className="hunt-now">
          <strong>{T.yourState}</strong> {T.hpNow(me.hp, me.combat.maxHp, me.castingQi, me.combat.maxCastingQi)}
        </p>
        {low ? <p className="hunt-warn">{T.lowHp}</p> : null}
        <p className="hunt-safe">{T.safe}</p>
      </Panel>

      {note ? (
        <Panel className="narration narration-warn hunt-note" label="ผลล่าสุด" live>
          <p>{note}</p>
        </Panel>
      ) : null}

      <h3 className="hunt-heading">{T.depths}</h3>
      <ul className="depth-list">
        {view.depths.map((d) => {
          const lock = lockOf(game, d);
          const ok = d.hunt.ok;
          return (
            <li key={d.depth} className={`depth-card${d.open ? "" : " is-locked"}`}>
              <div className="depth-art">
                <Art path={d.art} alt="" className="depth-img" />
                <div className="depth-title">
                  {d.open ? null : <Art path="icon/ui_lock.webp" alt="" className="icon icon-22" />}
                  <h4>{d.name}</h4>
                </div>
              </div>
              <div className="depth-body">
                {lock ? (
                  <>
                    <p className="depth-lock">{lock.text || T.locked}</p>
                    {lock.need > 0 ? (
                      <Meter
                        label={T.locked}
                        tone="cultivation"
                        value={lock.have}
                        max={lock.need}
                        text={`${lock.have} / ${lock.need}`}
                      />
                    ) : null}
                  </>
                ) : (
                  <button
                    type="button"
                    className={`btn btn-primary${ok ? "" : " is-blocked"}`}
                    aria-disabled={!ok}
                    onClick={() => (ok ? start({ type: "hunt", depth: d.depth }) : !d.hunt.ok && refuse(d.hunt.reason))}
                  >
                    <span>{T.hunt}</span>
                    <small>{ok ? T.huntNote : !d.hunt.ok ? reasonShort(d.hunt.reason, { data }) : ""}</small>
                  </button>
                )}
                {d.open && d.elites.length > 0 ? (
                  <div className="elite-block">
                    {d.elites.length > 0 ? <h5>{T.elites}</h5> : null}
                    <ul>
                      {d.elites.map((e) => (
                        <li key={e.monster.id} className="elite-row">
                          <button
                            type="button"
                            className="elite-open"
                            aria-label={BESTIARY_TEXT.open(e.monster.name)}
                            onClick={() => store.openMonster(e.monster.id)}
                          >
                            <Art path={e.monster.art} alt="" className="elite-art" />
                            <span className="elite-name">{e.monster.name}</span>
                          </button>
                          <button
                            type="button"
                            className={`btn btn-small${e.verdict.ok ? " btn-primary" : " is-blocked"}`}
                            aria-disabled={!e.verdict.ok}
                            onClick={() =>
                              e.verdict.ok ? start({ type: "challenge", monster: e.monster.id }) : refuse(e.verdict.reason)
                            }
                          >
                            <span>{T.challenge}</span>
                            {e.verdict.ok ? null : <small>{reasonShort(e.verdict.reason, { data })}</small>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      <h3 className="hunt-heading">{T.streaks}</h3>
      <Panel className="streak-panel">
        <p className="hunt-streak-intro">{T.streakIntro(STREAK.fightsMin, STREAK.fightsMax)}</p>
        {view.streaks.filter((s) => !streakLocked(s.verdict)).length === 0 && building.length === 0 ? <p className="hunt-none">{T.streakNone}</p> : null}
        <ul>
          {view.streaks.filter((s) => !streakLocked(s.verdict)).map((s) => (
            <li key={s.monster.id} className="elite-row">
              <button
                type="button"
                className="elite-open"
                aria-label={BESTIARY_TEXT.open(s.monster.name)}
                onClick={() => store.openMonster(s.monster.id)}
              >
                <Art path={s.monster.art} alt="" className="elite-art" />
                <span className="elite-name">
                  {s.monster.name}
                  <small>{T.streakWins(s.wins)}</small>
                </span>
              </button>
              <button
                type="button"
                className={`btn btn-small${s.verdict.ok ? " btn-primary" : " is-blocked"}`}
                aria-disabled={!s.verdict.ok}
                onClick={() => (s.verdict.ok ? start({ type: "hunt_streak", monster: s.monster.id }) : refuse(s.verdict.reason))}
              >
                <span>{T.streakGo}</span>
                {s.verdict.ok ? null : <small>{reasonShort(s.verdict.reason, { data })}</small>}
              </button>
            </li>
          ))}
          {building.map((b) => (
            <li key={b.card.id} className="elite-row is-building">
              <button
                type="button"
                className="elite-open"
                aria-label={BESTIARY_TEXT.open(b.card.name)}
                onClick={() => store.openMonster(b.card.id)}
              >
                <Art path={b.card.art} alt="" className="elite-art" />
                <span className="elite-name">
                  {b.card.name}
                  <small>{T.streakWins(b.wins)}</small>
                </span>
              </button>
              <span className="streak-need">{b.verdict.ok ? "" : reasonShort(b.verdict.reason, { data })}</span>
            </li>
          ))}
        </ul>
      </Panel>

      <button type="button" className="btn hunt-loadout" onClick={() => store.go("loadout")}>
        <span>{T.loadout}</span>
        <small>{T.loadoutNote}</small>
      </button>

      {pending ? (
        <ConfirmSheet
          title={T.lowHpTitle}
          body={T.lowHpBody}
          yes={T.lowHpYes}
          no={T.lowHpNo}
          onYes={() => {
            const action = pending;
            setPending(null);
            if (!store.perform(action)) setNote(gameActions().narration?.lines[0] ?? null);
          }}
          onNo={() => setPending(null)}
        />
      ) : null}
    </div>
  );
}
