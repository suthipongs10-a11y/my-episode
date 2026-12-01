import { useEffect, useMemo, useRef, useState } from "react";
import { type ChargeView, type FightCommand, fightView, type FightView, playerView, type StepEvent } from "../../engine";
import { type BannerModel, bannerModel } from "../battle/banner";
import { Banner, CardTray, CommandBar, type CommandKind, Dock, type DockContent, FoeStage, LogPanel, LogLine, PlayerRow, TopBar } from "../battle/BattleParts";
import { EndSheet } from "../battle/EndSheet";
import { deriveFlags } from "../battle/flags";
import { useOneTap, useReducedMotion } from "../battle/prefs";
import { stageFor } from "../battle/scene";
import { type Shown, shownFromView } from "../battle/shown";
import { buildLog, type LogEntry, type PlanEnv } from "../battle/timeline";
import { usePlayback } from "../battle/usePlayback";
import { Art } from "../components/Art";
import { Sheet } from "../components/Sheet";
import type { StepRecord } from "../store/gameStore";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { BATTLE_TEXT as T, moveNameOf, reasonSentence, reasonShort } from "../text/thai";
import "../styles/battle.css";

/** What a foe's gathered move looks like when the engine's own view of it is gone (it was cancelled in the same command). */
function fallbackCharge(move: string, ultimate: boolean): ChargeView {
  return { move, name: moveNameOf(data, move), ultimate, landsNext: true, interruptible: true, need: 0, copied: null };
}

/** The screen of a fight in progress, and of the sheet that ends it. Drawn by App whenever there is a fight. */
export function BattleScreen() {
  const game = useGame((s) => s.game);
  const lastStep = useGame((s) => s.lastStep);
  const ended = useGame((s) => s.ended);
  const fightEvents = useGame((s) => s.fightEvents);
  const reduced = useReducedMotion();
  const [oneTap, setOneTap] = useOneTap();
  const [selected, setSelected] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [showBelt, setShowBelt] = useState(false);
  const shakeRef = useRef<HTMLDivElement>(null);
  const lastBanner = useRef<BannerModel | null>(null);

  const view = useMemo(() => (game ? fightView(game, data) : null), [game]);
  const me = useMemo(() => (game ? playerView(game, data) : null), [game]);

  const env = (before: FightView | null): PlanEnv => ({
    text: { data, foe: before?.foe.card.name ?? view?.foe.card.name },
    slotOf: (move) => {
      const i = (before ?? view)?.skills.findIndex((c) => c.skill?.id === move) ?? -1;
      return i < 0 ? null : i;
    },
    skillOf: (move) => {
      const s = data.skills.find((x) => x.id === move);
      return s && s.owner === "player" ? { element: s.element, interrupt: s.interrupt } : null;
    },
    armed: me?.equipment.weapon != null,
  });

  const pb = usePlayback({
    step: lastStep,
    after: view,
    data,
    env,
    reduced,
    onDone: (seq) => gameActions().finishStep(seq),
  });

  // What the cards and buttons show: the state before the command while it plays, the engine's view after.
  const base: FightView | null = pb.playing ? (pb.before ?? view) : (view ?? ended?.stage ?? null);
  const shown: Shown | null = pb.shown ?? (view ? shownFromView(view) : (pb.held ?? (ended?.stage ? shownFromView(ended.stage) : null)));
  const flags = useMemo(() => deriveFlags(pb.cues), [pb.cues]);

  // The whole screen shakes by animating the wrapper, so nothing inside it is remounted.
  useEffect(() => {
    const el = shakeRef.current;
    const power = flags.shake?.cue.power;
    if (!el || !power || typeof el.animate !== "function") return;
    const d = power === 2 ? 9 : 4;
    el.animate(
      [
        { transform: "translate(0, 0)" },
        { transform: `translate(${-d}px, ${d / 2}px) rotate(${power === 2 ? -0.5 : -0.2}deg)` },
        { transform: `translate(${d}px, ${-d / 2}px) rotate(${power === 2 ? 0.5 : 0.2}deg)` },
        { transform: `translate(${-d * 0.7}px, ${d / 3}px)` },
        { transform: `translate(${d * 0.5}px, ${-d / 4}px)` },
        { transform: "translate(0, 0)" },
      ],
      { duration: power === 2 ? 520 : 280, easing: "ease-out" },
    );
  }, [flags.shake?.id, flags.shake?.cue.power]);

  // A refusal told in the dock goes away by itself.
  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(null), 3200);
    return () => clearTimeout(t);
  }, [notice]);

  // A new command clears the selection and any notice.
  useEffect(() => {
    if (lastStep) {
      setSelected(null);
      setNotice(null);
    }
  }, [lastStep?.seq]);

  // The log: everything told so far in this fight, then what the playing command has revealed.
  const past = useLogEntries(fightEvents, lastStep, pb.playing, env(base));
  const entries: LogEntry[] = [...past, ...pb.entries];

  if (!game || !base || !shown || !me) return null;
  // The opponent's name and picture come from the view the command ended in once a new one stepped in.
  const idView = shown.foe.replaced && view ? view : base;
  const foeId = idView.foe.card.id;
  const monster = data.monsters.find((m) => m.id === foeId);
  const art = shown.foe.phase >= 2 && monster?.phase2 ? monster.phase2.art : idView.foe.card.art;
  const stage = stageFor(base, data, game.location);
  const busy = pb.playing;
  const finished = !busy && view === null;

  // The warning band.
  const gathered = shown.foe.charging;
  let model: BannerModel | null = null;
  if (gathered) {
    const live = [view?.foe.charging, base.foe.charging].find((c) => c && c.move === gathered.move) ?? fallbackCharge(gathered.move, gathered.ultimate);
    // The cards that interrupt are the engine's view with the move already gathered.
    const src = [view, base].find((v) => v?.foe.charging?.move === gathered.move) ?? view ?? base;
    model = bannerModel(live, src.skills, idView.foe.card);
  }
  if (model) lastBanner.current = model;
  const breaking = !model && flags.breakBanner !== null && lastBanner.current !== null;
  const bannerNode = model ? <Banner model={model} breaking={false} key="b" /> : breaking && lastBanner.current ? <Banner model={lastBanner.current} breaking key={`x${flags.breakBanner?.id}`} /> : null;

  // ---- commands ----

  const send = (command: FightCommand) => {
    setSelected(null);
    setNotice(null);
    setShowBelt(false);
    if (!gameActions().perform({ type: "fight", command })) {
      setNotice(gameActions().narration?.lines[0] ?? null);
    }
  };

  const pressCard = (slot: number) => {
    if (busy || finished) return;
    const card = base.skills[slot];
    if (!card) return;
    setNotice(null);
    if (card.skill === null) {
      setSelected(slot);
      return;
    }
    const usable = card.verdict.ok;
    if (usable && (selected === slot || oneTap)) {
      send({ kind: "skill", skill: card.skill.id });
      return;
    }
    setSelected(slot);
  };

  const confirm = () => {
    if (busy || finished || selected === null) return;
    const card = base.skills[selected];
    if (card?.skill && card.verdict.ok) send({ kind: "skill", skill: card.skill.id });
  };

  const pressCommand = (kind: CommandKind) => {
    if (busy || finished) return;
    setSelected(null);
    if (kind === "item") {
      setShowBelt(true);
      return;
    }
    const verdict = base.commands[kind];
    if (!verdict.ok) {
      setNotice(reasonSentence(verdict.reason, { data }));
      return;
    }
    send({ kind });
  };

  // ---- the dock ----

  const selectedCard = selected === null ? null : (base.skills[selected] ?? null);
  const ctx = { data };
  let dock: DockContent = { kind: "none" };
  if (!busy && notice) dock = { kind: "notice", text: notice };
  else if (!busy && selectedCard) {
    dock = {
      kind: "card",
      card: selectedCard,
      reason: selectedCard.skill && !selectedCard.verdict.ok ? reasonSentence(selectedCard.verdict.reason, ctx) : null,
    };
  }

  const warning = shown.foe.charging !== null && !busy;
  const casting = flags.cast && flags.cast.cue.slot !== null ? { id: flags.cast.id, slot: flags.cast.cue.slot } : null;
  const attacking = flags.cast && flags.cast.cue.slot === null ? flags.cast.id : null;

  const portrait = `char/${game.origin.protagonist}.webp`;

  return (
    <div className={`battle${busy ? " is-busy" : ""}${shown.player.down ? " is-down" : ""}`} data-fight={view ? "on" : "over"}>
      <div className="b-shake" ref={shakeRef}>
        <TopBar place={stage.place} round={shown.round} level={idView.foe.level} />
        <FoeStage view={idView} shown={shown} art={art} scene={stage.art} flags={flags} cues={pb.cues} banner={bannerNode} />
        <div className="mid">
          <LogPanel entries={entries} onOpen={() => setShowLog(true)} />
          <PlayerRow
            portrait={portrait}
            alt={me.protagonist}
            shown={shown}
            maxHp={base.player.maxHp}
            maxQi={base.player.maxCastingQi}
            flags={flags}
            cues={pb.cues}
          />
          <Dock content={dock} oneTap={oneTap} onOneTap={setOneTap} onConfirm={confirm} canUse={selectedCard?.verdict.ok === true} />
        </div>
        <CardTray view={base} selected={selected} casting={casting} busy={busy || finished} onPress={pressCard} />
        <CommandBar view={base} busy={busy || finished} warning={warning} attacking={attacking} onCommand={pressCommand} />
      </div>
      {flags.edge ? <div className="edge-flash" key={flags.edge.id} /> : null}
      {flags.playerDown || shown.player.down ? <div className="down-shade" /> : null}
      {busy ? (
        <button type="button" className="skip-layer" aria-label={T.skip} onClick={pb.skip} />
      ) : null}
      {showLog ? (
        <Sheet label={T.logTitle} onClose={() => setShowLog(false)}>
          <h3 className="sheet-title">{T.logTitle}</h3>
          <div className="log-history">
            {entries.length === 0 ? <span className="log-line log-world">{T.logEmpty}</span> : entries.map((e, i) => <LogLine key={`${i}-${e.text}`} entry={e} />)}
          </div>
          <div className="sheet-buttons">
            <button type="button" className="btn" onClick={() => setShowLog(false)}>
              {T.close}
            </button>
          </div>
        </Sheet>
      ) : null}
      {showBelt ? (
        <Sheet label={T.beltTitle} onClose={() => setShowBelt(false)}>
          <h3 className="sheet-title">{T.beltTitle}</h3>
          <p className="sheet-body">{base.belt.some((b) => b.item) ? T.beltPick : T.beltNone}</p>
          <ul className="belt-list">
            {base.belt.map((b) =>
              b.item ? (
                <li key={b.slot}>
                  <button
                    type="button"
                    className={`belt-row${b.verdict.ok ? "" : " is-dim"}`}
                    aria-disabled={!b.verdict.ok}
                    onClick={() => (b.verdict.ok && b.item ? send({ kind: "item", item: b.item.id }) : setNotice(!b.verdict.ok ? reasonSentence(b.verdict.reason, ctx) : null))}
                  >
                    <Art path={b.item.art} alt="" className="icon icon-48" />
                    <span className="belt-text">
                      <strong>{b.item.name}</strong>
                      {"desc" in b.item ? <small>{b.item.desc}</small> : null}
                      {!b.verdict.ok ? <small className="belt-why">{reasonShort(b.verdict.reason, ctx)}</small> : null}
                    </span>
                    <span className="belt-qty">{b.stolen && b.qty === 0 ? T.beltStolen : T.beltQty(b.qty)}</span>
                  </button>
                </li>
              ) : null,
            )}
          </ul>
          <div className="sheet-buttons">
            <button type="button" className="btn" onClick={() => setShowBelt(false)}>
              {T.close}
            </button>
          </div>
        </Sheet>
      ) : null}
      {!busy && ended ? <EndSheet /> : null}
    </div>
  );
}

/** The sentences of the fight before the command that is playing (all of it when none is). */
function useLogEntries(events: StepEvent[], step: StepRecord | null, playing: boolean, env: PlanEnv): LogEntry[] {
  return useMemo(() => {
    if (events.length === 0) return [{ text: T.logResumed, side: "world" as const }];
    const upTo = playing && step ? events.length - step.events.length : events.length;
    return buildLog(events.slice(0, Math.max(0, upTo)), env).entries;
    // The text environment only changes with the opponent, which the events themselves carry.
  }, [events, step?.seq, playing]);
}
