import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { gameData } from "../../data";
import { type ChargeView, type FightCommand, fightView, type FightView, playerView, type Protagonist, type StepEvent } from "../../engine";
import { type BannerModel, bannerModel } from "../battle/banner";
import { Banner, CardTray, CommandBar, type CommandKind, Dock, type DockContent, FoeStage, LogPanel, LogLine, PlayerRow, TopBar } from "../battle/BattleParts";
import { EndSheet } from "../battle/EndSheet";
import { deriveFlags } from "../battle/flags";
import { sectEffectOf } from "../battle/fx";
import { useFinale } from "../battle/finale";
import { markTipSeen, tipSeen, useOneTap, useReducedMotion, useTipVersion } from "../battle/prefs";
import { stageFor } from "../battle/scene";
import { type Shown, shownFromView } from "../battle/shown";
import { buildLog, type LogEntry, type PlanEnv } from "../battle/timeline";
import { type PlaybackStep, usePlayback } from "../battle/usePlayback";
import { Art } from "../components/Art";
import { Sheet } from "../components/Sheet";
import type { ReportKind } from "../store/fightReport";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { BATTLE_P4 } from "../text/phase4";
import { BATTLE_TEXT as T, TIP_TEXT, moveNameOf, reasonSentence, reasonShort } from "../text/thai";
import "../styles/battle.css";

/** What a foe's gathered move looks like when the engine's own view of it is gone (it was cancelled in the same command). */
function fallbackCharge(data: typeof gameData, move: string, ultimate: boolean): ChargeView {
  return { move, name: moveNameOf(data, move), ultimate, landsNext: true, interruptible: true, need: 0, copied: null };
}

/**
 * Where a fight on the battle board comes from. The player's own fights read it
 * from the game store; a duel (ON-03) reads it from the arena store, where the
 * server holds the fight and the client only draws the views it sends.
 */
export interface BattleSource {
  /** The data names and moves are looked up in (a duel adds the shadow as an opponent). */
  data: typeof data;
  /** The engine's view now; null when the fight is over. */
  view: FightView | null;
  step: PlaybackStep | null;
  /** Every event of the fight so far, for its log. */
  events: StepEvent[];
  /** Set once the fight is over: how it ended and the stage as it was for the last command. */
  ended: { kind: ReportKind; stage: FightView | null } | null;
  protagonist: Protagonist;
  armed: boolean;
  location: string;
  city: string;
  /** A command is on its way to the server and unanswered. */
  waiting: boolean;
  /** Sends a command; `say` tells the player why it was not done. */
  send(command: FightCommand, say: (text: string | null) => void): void;
  stepDone(seq: number): void;
  /** The sheet drawn when the fight is over and its ending has been played. */
  sheet: ReactNode;
  /** Anything else drawn over the board (a duel's way to give up). */
  extra?: ReactNode;
  /** A button in the top bar where the knowledge chip stands (a duel has none to show). */
  topAction?: ReactNode;
}

/** The screen of a fight in progress, and of the sheet that ends it. Drawn by App whenever there is a fight. */
export function BattleScreen() {
  const game = useGame((s) => s.game);
  const lastStep = useGame((s) => s.lastStep);
  const ended = useGame((s) => s.ended);
  const fightEvents = useGame((s) => s.fightEvents);
  const view = useMemo(() => (game ? fightView(game, data) : null), [game]);
  const me = useMemo(() => (game ? playerView(game, data) : null), [game]);
  const src: BattleSource | null =
    game && me
      ? {
          data,
          view,
          step: lastStep,
          events: fightEvents,
          ended: ended ? { kind: ended.report.kind, stage: ended.stage } : null,
          protagonist: game.origin.protagonist,
          armed: me.equipment.weapon != null,
          location: game.location,
          city: game.cityNow,
          waiting: false,
          send: (command, say) => {
            if (!gameActions().perform({ type: "fight", command })) say(gameActions().narration?.lines[0] ?? null);
          },
          stepDone: (seq) => gameActions().finishStep(seq),
          sheet: <EndSheet />,
        }
      : null;
  return src ? <BattleBoard src={src} /> : null;
}

/** The fight's stage, cards and commands, drawn from `src` and from nothing else. */
export function BattleBoard({ src }: { src: BattleSource }) {
  const { data, view, step: lastStep, ended, events: fightEvents } = src;
  const reduced = useReducedMotion();
  const [oneTap, setOneTap] = useOneTap();
  const [selected, setSelected] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [showBelt, setShowBelt] = useState(false);
  const shakeRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const lastBanner = useRef<BannerModel | null>(null);
  const tipVersion = useTipVersion();


  const env = (before: FightView | null): PlanEnv => ({
    text: { data, foe: before?.foe.card.name ?? view?.foe.card.name },
    slotOf: (move) => {
      const i = (before ?? view)?.skills.findIndex((c) => c.skill?.id === move) ?? -1;
      return i < 0 ? null : i;
    },
    skillOf: (move) => {
      const s = data.skills.find((x) => x.id === move);
      if (!s || s.owner !== "player") return null;
      // ON-03: a sect's own skill throws the sect's own effect picture.
      const effect = sectEffectOf(data.world.sects, move);
      return { element: s.element, interrupt: s.interrupt, ...(effect ? { effect } : {}) };
    },
    armed: src.armed,
  });
  void tipVersion;

  const pb = usePlayback({
    step: lastStep,
    after: view,
    data,
    env,
    reduced,
    onDone: (seq) => src.stepDone(seq),
    // The first time the opponent gathers an ultimate the playback waits for the player to read the hint.
    owed: (gate) => gate === "ultimate" && !tipSeen("ultimate"),
  });
  const finale = useFinale(ended ? ended.kind : null, pb.playing, reduced);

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

  // A frozen impact stands everything still: every animation on the screen, whatever started it (a CSS
  // animation, a CSS transition such as a bar running down, or one started from script), is paused for
  // the length of the hold and goes on from where it stood. This runs after the children's layout effects,
  // so the knock-back and the lean that a blow has just started are held at their first frame too.
  const paused = useRef<Animation[]>([]);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof root.getAnimations !== "function") return;
    if (pb.stopping) {
      const running = root.getAnimations({ subtree: true }).filter((a) => a.playState === "running");
      running.forEach((a) => a.pause());
      paused.current = running;
    } else {
      paused.current.forEach((a) => {
        if (a.playState === "paused") a.play();
      });
      paused.current = [];
    }
  }, [pb.stopping]);

  // The seal of victory lands with a blow on the whole screen.
  const stampPhase = finale.phase === "stamp";
  useEffect(() => {
    const el = shakeRef.current;
    if (!stampPhase || reduced || !el || typeof el.animate !== "function") return;
    el.animate(
      [
        { transform: "translate(0, 0)" },
        { transform: "translate(0, 7px)" },
        { transform: "translate(0, -3px)" },
        { transform: "translate(0, 1px)" },
        { transform: "translate(0, 0)" },
      ],
      { duration: 360, easing: "ease-out" },
    );
  }, [stampPhase, reduced]);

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

  if (!base || !shown) return null;
  // The opponent's name and picture come from the view the command ended in once a new one stepped in.
  const idView = shown.foe.replaced && view ? view : base;
  const foeId = idView.foe.card.id;
  const monster = data.monsters.find((m) => m.id === foeId);
  const art = shown.foe.phase >= 2 && monster?.phase2 ? monster.phase2.art : idView.foe.card.art;
  const stage = stageFor(base, data, src.location, src.city);
  const busy = pb.playing || src.waiting;
  const finished = !busy && view === null;
  // The entrance exam's body stage has a round limit: how many rounds are left, counting this one (P4-08: the engine's count).
  const roundsLeftText = idView.roundsLeft === null ? null : BATTLE_P4.roundsLeft(idView.roundsLeft);

  // The warning band.
  const gathered = shown.foe.charging;
  let model: BannerModel | null = null;
  if (gathered) {
    const live = [view?.foe.charging, base.foe.charging].find((c) => c && c.move === gathered.move) ?? fallbackCharge(data, gathered.move, gathered.ultimate);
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
    src.send(command, setNotice);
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

  const portrait = `char/${src.protagonist}.webp`;

  // The hints. The first fight's is told before the first command; the ultimate's is a gate in the playback.
  const toldFirst = fightEvents.some((e) => e.type === "fight_turn");
  const firstTip = !tipSeen("fight") && view !== null && !busy && !ended && !toldFirst && !lastStep;
  const hasInterrupt = (view ?? base).skills.some((c) => c.skill?.interrupt === true);
  const ultimateTip = pb.gated === "ultimate";
  const won = ended?.kind === "won";
  const stamp =
    won && (finale.phase === "stamp" || finale.phase === "done")
      ? { text: T.victory, slam: finale.phase === "stamp" && !reduced }
      : null;
  const finaleBusy = finale.phase === "wait" || finale.phase === "stamp" || finale.phase === "dark";
  const sheetReady = !busy && ended !== null && finale.phase === "done";

  return (
    <div
      ref={rootRef}
      className={`battle${busy ? " is-busy" : ""}${pb.stopping ? " is-stopped" : ""}${shown.player.down ? " is-down" : ""}${finaleBusy ? " is-finale" : ""}`}
      data-fight={view ? "on" : "over"}
      data-finale={finale.phase}
    >
      <div className="b-shake" ref={shakeRef}>
        <TopBar place={stage.place} round={shown.round} level={idView.foe.level} extra={roundsLeftText} action={src.topAction} />
        <FoeStage view={idView} shown={shown} art={art} scene={stage.art} flags={flags} cues={pb.cues} banner={bannerNode} stamp={stamp} reduced={reduced} />
        <div className="mid">
          <LogPanel entries={entries} onOpen={() => setShowLog(true)} />
          <PlayerRow
            portrait={portrait}
            alt={src.protagonist}
            shown={shown}
            maxHp={base.player.maxHp}
            maxQi={base.player.maxCastingQi}
            flags={flags}
            cues={pb.cues}
            reduced={reduced}
            outside={base.outside}
            pet={base.pet}
          />
          <Dock content={dock} oneTap={oneTap} onOneTap={setOneTap} onConfirm={confirm} canUse={selectedCard?.verdict.ok === true} />
        </div>
        <CardTray view={base} selected={selected} casting={casting} busy={busy || finished} onPress={pressCard} />
        <CommandBar view={base} busy={busy || finished} warning={warning} attacking={attacking} onCommand={pressCommand} />
      </div>
      {flags.edge ? <div className="edge-flash" key={flags.edge.id} /> : null}
      {flags.playerDown || shown.player.down ? <div className="down-shade" /> : null}
      {finale.phase === "dark" ? <div className="finale-dark" /> : null}
      {(pb.playing && !ultimateTip) || finaleBusy ? (
        <button type="button" className="skip-layer" aria-label={T.skip} onClick={pb.playing ? pb.skip : finale.skip} />
      ) : null}
      {ultimateTip ? (
        <UltimateTip
          hasInterrupt={hasInterrupt}
          onClose={() => {
            markTipSeen("ultimate");
            pb.resume();
          }}
        />
      ) : null}
      {firstTip ? (
        <Sheet label={TIP_TEXT.fight.title} onClose={() => markTipSeen("fight")}>
          <h3 className="sheet-title">{TIP_TEXT.fight.title}</h3>
          <ul className="tip-lines">
            {TIP_TEXT.fight.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <div className="sheet-buttons">
            <button type="button" className="btn btn-primary" onClick={() => markTipSeen("fight")}>
              {TIP_TEXT.understood}
            </button>
          </div>
        </Sheet>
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
      {src.extra}
      {sheetReady ? src.sheet : null}
    </div>
  );
}

/**
 * The hint of the first gathered ultimate. It sits over the stage, above the
 * warning band (whose top it measures, so the band stays readable under it),
 * and the fight waits until the player closes it.
 */
function UltimateTip({ hasInterrupt, onClose }: { hasInterrupt: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = ref.current;
    const root = card?.closest(".battle");
    const banner = root?.querySelector<HTMLElement>(".banner");
    const stage = root?.querySelector(".stage");
    if (!card || !root || !banner || !stage) return;
    // The band is drawn sliding in (a transform), so its own box is not where it will rest:
    // it rests on the bottom of the stage, at its layout height.
    const bannerTop = stage.getBoundingClientRect().bottom - 8 - banner.offsetHeight;
    const gap = root.getBoundingClientRect().bottom - bannerTop + 8;
    card.style.bottom = `${Math.max(8, gap)}px`;
  }, []);
  const t = TIP_TEXT.ultimate;
  return (
    <div className="tip-layer">
      <div className="tip-card" ref={ref} role="dialog" aria-modal="true" aria-label={t.title}>
        <h3 className="tip-title">{t.title}</h3>
        <ul className="tip-ways">
          <li>
            <strong>{t.interrupt.name}</strong>
            <span>{hasInterrupt ? t.interrupt.has : t.interrupt.none}</span>
          </li>
          <li>
            <strong>{t.guard.name}</strong>
            <span>{t.guard.text}</span>
          </li>
          <li>
            <strong>{t.dodge.name}</strong>
            <span>{t.dodge.text}</span>
          </li>
        </ul>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {TIP_TEXT.understood}
        </button>
      </div>
    </div>
  );
}

/** The sentences of the fight before the command that is playing (all of it when none is). */
function useLogEntries(events: StepEvent[], step: PlaybackStep | null, playing: boolean, env: PlanEnv): LogEntry[] {
  return useMemo(() => {
    if (events.length === 0) return [{ text: T.logResumed, side: "world" as const }];
    const upTo = playing && step ? events.length - step.events.length : events.length;
    return buildLog(events.slice(0, Math.max(0, upTo)), env).entries;
    // The text environment only changes with the opponent, which the events themselves carry.
  }, [events, step?.seq, playing]);
}
