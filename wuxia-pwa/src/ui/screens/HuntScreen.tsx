import { useMemo, useState } from "react";
import { type Action, type DepthEntry, huntView, playerView, type Reason, STREAK, type Verdict } from "../../engine";
import { AtRisk } from "../battle/EndSheet";
import { LOW_HP_RATIO } from "../battle/constants";
import { ActBanner } from "../components/ActBanner";
import { Art } from "../components/Art";
import { CAMP_HP_RATIO, heroSceneArt } from "../layout/sceneArt";
import { Meter } from "../components/Meter";
import { PetWarning } from "../components/PetWarning";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { ConfirmSheet } from "../components/Sheet";
import { data } from "../store/instance";
import { slotNote } from "../store/slots";
import { gameActions, useGame } from "../store/useGame";
import { ACT_CAPTION } from "../text/phase4";
import { BESTIARY_TEXT, depthLockText, HUNT_TEXT as T, reasonSentence, reasonShort } from "../text/thai";

/** How far a locked depth's kill count is, as the engine reports it (DepthEntry.progress); the screen counts nothing. */
function lockOf(depth: DepthEntry): { text: string; have: number; need: number } | null {
  const v: Verdict = depth.hunt;
  if (v.ok || v.reason.code !== "depth_locked") return null;
  const kills = depth.progress.find((p) => p.kind === "defeat");
  return {
    text: depthLockText(v.reason.unmet, kills?.have ?? null, { data }),
    have: kills?.have ?? 0,
    need: kills?.need ?? 0,
  };
}

/** The time an action takes, as small print on its button; nothing for a free one. */
function SlotSmall({ note }: { note: string | null }) {
  return note ? <small>{note}</small> : null;
}

/** huntView().streaks lists every wild normal monster beaten once; those not yet won often enough come back as streak_locked. */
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
  if (!game || !view || !me) return null;
  const ready = view.streaks.filter((s) => !streakLocked(s.verdict));
  const building = view.streaks.filter((s) => streakLocked(s.verdict));

  const low = me.hp < me.combat.maxHp * LOW_HP_RATIO;
  const store = gameActions();
  // Hurt, the forest page is the camp; otherwise it is the moment before the hunt: following the tracks.
  const camped = me.hp < me.combat.maxHp * CAMP_HP_RATIO;
  const banner = camped ? heroSceneArt("camp", me) : heroSceneArt("track", me);

  const start = (action: Action) => {
    setNote(null);
    if (low) setPending(action);
    else if (!store.perform(action)) setNote(gameActions().narration?.lines[0] ?? null);
  };
  const refuse = (reason: Reason) => setNote(reasonSentence(reason, { data }));

  return (
    <div className="info-screen hunt">
      <ScreenHeader title={T.title} backLabel="กลับ" onBack={() => store.go("play")} />

      <ActBanner art={banner} caption={camped ? ACT_CAPTION.camp : ACT_CAPTION.track} part={camped ? "camp-art" : "track-art"} />
      <Panel className="hunt-state" label={T.yourState}>
        <p className="hunt-now">
          <strong>{T.yourState}</strong> {T.hpNow(me.hp, me.combat.maxHp, me.castingQi, me.combat.maxCastingQi)}
        </p>
        {low ? <p className="hunt-warn">{T.lowHp}</p> : null}
        <p className="hunt-safe">{T.safe}</p>
      </Panel>
      <PetWarning />

      {view.atRisk.length > 0 ? (
        <Panel className="hunt-risk" label={T.atRiskTitle}>
          <AtRisk items={view.atRisk} withLine={false} />
        </Panel>
      ) : null}

      {note ? (
        <Panel className="narration narration-warn hunt-note" label="ผลล่าสุด" live>
          <p>{note}</p>
        </Panel>
      ) : null}

      <h3 className="hunt-heading">{T.depths}</h3>
      <ul className="depth-list">
        {view.depths.map((d) => {
          const lock = lockOf(d);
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
                    <small>{ok ? slotNote(game, data, { type: "hunt", depth: d.depth }) : !d.hunt.ok ? reasonShort(d.hunt.reason, { data }) : ""}</small>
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
                            {e.verdict.ok ? <SlotSmall note={slotNote(game, data, { type: "challenge", monster: e.monster.id })} /> : <small>{reasonShort(e.verdict.reason, { data })}</small>}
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
        {view.streaks.length === 0 ? <p className="hunt-none">{T.streakNone}</p> : null}
        <ul>
          {ready.map((s) => (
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
                {s.verdict.ok ? <SlotSmall note={slotNote(game, data, { type: "hunt_streak", monster: s.monster.id })} /> : <small>{reasonShort(s.verdict.reason, { data })}</small>}
              </button>
            </li>
          ))}
          {building.map((b) => (
            <li key={b.monster.id} className="elite-row is-building">
              <button
                type="button"
                className="elite-open"
                aria-label={BESTIARY_TEXT.open(b.monster.name)}
                onClick={() => store.openMonster(b.monster.id)}
              >
                <Art path={b.monster.art} alt="" className="elite-art" />
                <span className="elite-name">
                  {b.monster.name}
                  <small>{T.streakLocked(b.wins, b.need)}</small>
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
