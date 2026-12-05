// The parts of the fight screen, top to bottom. Each is drawn from what the
// engine answered (the FightView) or, while a command is playing, from the
// `Shown` that follows the events; none of them works anything out.
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { FightPetView, FightView, ModView, OutsideStatusesView, OutsideStatusView, SkillCard, StatusView } from "../../engine";
import { Art } from "../components/Art";
import { Sheet } from "../components/Sheet";
import { effectText, multView, SkillCardView } from "../components/SkillCardView";
import { PET_UI } from "../text/phase4";
import {
  BATTLE_TEXT as T,
  ELEMENT_NAME,
  emphasis,
  MOD_STAT_NAME,
  STATUS_NAME,
  STATUS_UI,
  TIER_TAG,
} from "../text/thai";
import { Bar } from "./Bars";
import { CueLayer } from "./CueLayer";
import { PORTRAIT_LOW_RATIO } from "./constants";
import { ELEMENT_ICON, modIcon, STATUS_ICON } from "./fx";
import type { Flags } from "./flags";
import type { BannerModel } from "./banner";
import type { Shown } from "./shown";
import type { LogEntry } from "./timeline";
import type { ActiveCue } from "./usePlayback";

/** Whether the screen may move things (the player has not asked for less motion). */
export type Motion = { reduced: boolean };

// ---------------------------------------------------------------------------
// Top bar

export function TopBar({ place, round, level, extra, action }: { place: string; round: number; level: number; extra?: string | null; action?: ReactNode }) {
  return (
    <div className="b-top">
      {/* A fight with a limit on its rounds says how many are left where the place is named: the scene names the place. */}
      {extra ? (
        <span className="b-chip b-chip-limit" data-part="rounds-left">
          {extra}
        </span>
      ) : (
        <span className="b-chip b-chip-place">{place}</span>
      )}
      <h2 className="b-round">{T.round(round)}</h2>
      {action ?? <span className="b-chip b-chip-know">{T.knowledge(level)}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status chips

interface Chip {
  key: string;
  icon: string | null;
  text: string;
  /** The word shown beside the icon for a moment when the status has just been put on. */
  name: string;
}

function chipsOf(statuses: readonly StatusView[], mods: readonly ModView[]): Chip[] {
  return [
    ...statuses.map((s) => ({
      key: `s-${s.status}`,
      icon: STATUS_ICON[s.status],
      text: T.statusChip(STATUS_NAME[s.status], s.turns),
      name: T.statusNew(STATUS_NAME[s.status]),
    })),
    // Two moves can each hold a mod of the same stat: the key counts them apart.
    ...mods.map((m, i) => ({
      key: `m-${m.stat}-${mods.slice(0, i).filter((x) => x.stat === m.stat).length}`,
      icon: modIcon(m.stat, m.value),
      text: T.modChip(MOD_STAT_NAME[m.stat], m.value >= 0, m.turns),
      name: T.modNew(MOD_STAT_NAME[m.stat], m.value >= 0),
    })),
  ];
}

const MAX_CHIPS = 2;

/**
 * The statuses on one side. A chip that was not there a moment ago is "new": its
 * icon swells and bounces once with the name of the status beside it, for about
 * a second, and then settles into the chip it always is. Only transform and
 * opacity move. The first drawing of the screen, and a player who asked for
 * less motion, get no pop.
 */
export function StatusChips({ statuses, mods, className, calm }: { statuses: readonly StatusView[]; mods: readonly ModView[]; className?: string; calm?: boolean }) {
  const chips = chipsOf(statuses, mods);
  const keys = chips.map((c) => c.key).join("|");
  // What was on the side at the last drawing, and which of it arrived since the screen was first drawn.
  const [seen, setSeen] = useState<{ keys: string; fresh: readonly string[] }>({ keys, fresh: [] });
  if (seen.keys !== keys) {
    const now = new Set(chips.map((c) => c.key));
    const was = new Set(seen.keys === "" ? [] : seen.keys.split("|"));
    const fresh = [...seen.fresh.filter((k) => now.has(k)), ...chips.map((c) => c.key).filter((k) => !was.has(k) && !seen.fresh.includes(k))];
    setSeen({ keys, fresh });
  }
  const isNew = (key: string) => !calm && seen.fresh.includes(key);
  const shown = chips.filter((c, i) => i < MAX_CHIPS || isNew(c.key));
  const rest = chips.length - shown.length;
  return (
    <div className={`b-chips${className ? ` ${className}` : ""}`}>
      {shown.map((c) => (
        <span key={c.key} className={`b-status-chip${isNew(c.key) ? " is-new" : ""}`} data-new={isNew(c.key) ? "1" : undefined}>
          {c.icon ? <Art path={c.icon} alt="" className="b-chip-icon" /> : null}
          <span className="chip-text">{c.text}</span>
          {isNew(c.key) ? (
            <span className="chip-name" aria-hidden="true">
              {c.name}
            </span>
          ) : null}
        </span>
      ))}
      {rest > 0 ? <span className="b-status-chip b-status-more">{T.more(rest)}</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The stage

interface FoeStageProps {
  view: FightView;
  shown: Shown;
  /** The foe's picture (the second phase has its own). */
  art: string;
  scene: string;
  flags: Flags;
  cues: readonly ActiveCue[];
  banner: ReactNode;
  /** The word of the victory seal while it is on the stage ("ชนะ"); null otherwise. */
  stamp?: { text: string; slam: boolean } | null;
  reduced?: boolean;
}

/** The stage leans in (a heavy blow) and comes back. Runs from a layout effect so a frozen impact can hold it still. */
function usePunch(ref: React.RefObject<HTMLDivElement | null>, id: number | undefined) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || id === undefined || typeof el.animate !== "function") return;
    el.animate(
      [
        { transform: "scale(1)", easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" },
        { transform: "scale(1.055)", offset: 0.32 },
        { transform: "scale(1)" },
      ],
      { duration: 360 },
    );
  }, [id]);
}

export function FoeStage({ view, shown, art, scene, flags, cues, banner, stamp, reduced }: FoeStageProps) {
  const worldRef = useRef<HTMLDivElement>(null);
  usePunch(worldRef, reduced ? undefined : flags.punch?.id);
  const foe = view.foe;
  const known = foe.level >= 1;
  const tier = TIER_TAG[foe.card.tier];
  const hpText = known && foe.maxHp !== null && shown.foe.hp !== null ? T.hp(shown.foe.hp, foe.maxHp) : T.unknownHp;
  const charging = shown.foe.charging !== null;
  const out = shown.foe.gone;
  return (
    <div className={`stage${charging ? " is-charging" : ""}`}>
      {/* Everything that is the scene (not the labels over it) leans in together on a heavy blow. It has a
          floor of its own, so the effect pictures that blend with it never meet a transparent group. */}
      <div className="stage-world" ref={worldRef}>
      <Art path={scene} alt="" className="stage-bg" />
      <div className="stage-shade" />
      {charging ? <div className="foe-aura" key={`aura${flags.charge?.id ?? 0}`} /> : null}
      <div className="foe-box" key={`box${flags.foeIn?.id ?? 0}`}>
        <div className="foe-lunge" key={`l${flags.lunge?.id ?? 0}`} data-on={flags.lunge ? "1" : undefined}>
          <div className={`foe-jolt${flags.foeJolt ? ` jolt-${flags.foeJolt.cue.power}` : ""}`} key={`j${flags.foeJolt?.id ?? 0}`}>
            <div className={`foe-body${charging ? " is-gathering" : ""}${out ? " is-gone" : ""}${flags.foeOut && !flags.foeOut.cue.escaped ? " is-falling" : ""}${flags.foeOut?.cue.escaped ? " is-fleeing" : ""}`} key={`c${flags.charge?.id ?? 0}`}>
              <Art path={art} alt={foe.card.name} className="foe-img" />
              {flags.flash ? <Art key={flags.flash.id} path={art} alt="" className="foe-img foe-white" /> : null}
            </div>
          </div>
        </div>
      </div>
      <CueLayer target="foe" cues={cues} />
      </div>
      {stamp ? (
        <div className={`win-stamp${stamp.slam ? " is-slam" : ""}`} role="img" aria-label={stamp.text}>
          <span>{stamp.text}</span>
        </div>
      ) : null}
      <div className="foe-head">
        <div className="foe-name-row">
          {known ? (
            <span className="foe-element" title={T.element(ELEMENT_NAME[foe.card.element ?? "none"])}>
              <Art path={ELEMENT_ICON[foe.card.element ?? "none"]} alt={T.element(ELEMENT_NAME[foe.card.element ?? "none"])} className="foe-element-img" />
            </span>
          ) : (
            <span className="foe-element foe-element-unknown" aria-label={T.element(T.unknown)}>
              {T.unknown}
            </span>
          )}
          <h3 className="foe-name">{foe.card.name}</h3>
          {tier ? <span className="foe-tier">{tier}</span> : null}
        </div>
        <Bar tone="foe" percent={shown.foe.hpPercent} text={hpText} label={T.foeHpAria(shown.foe.hpPercent)} />
        <StatusChips statuses={shown.foe.statuses} mods={shown.foe.mods} calm={reduced} />
      </div>
      {banner}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The warning band

export function Banner({ model, breaking }: { model: BannerModel; breaking: boolean }) {
  return (
    <div className={`banner${model.ultimate ? " banner-ultimate" : " banner-skill"}${model.copy ? " banner-copy" : ""}${breaking ? " is-breaking" : ""}`} role="alert">
      <Art path="icon/st_charge.webp" alt="" className="banner-icon" />
      <div className="banner-text">
        <strong className="banner-title">{model.title}</strong>
        <span className="banner-sub">{model.sub}</span>
      </div>
      {model.copy && model.copy !== "wasted" ? (
        <span className="banner-element" title={T.element(ELEMENT_NAME[model.copy.element])}>
          <Art path={ELEMENT_ICON[model.copy.element]} alt={T.element(ELEMENT_NAME[model.copy.element])} className="banner-element-img" />
        </span>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The log

export function LogLine({ entry }: { entry: LogEntry }) {
  const parts = emphasis(entry.text);
  return (
    <span className={`log-line log-${entry.side}`}>
      {parts.map((part, i) => (i % 2 === 1 ? <em key={i}>{part}</em> : <span key={i}>{part}</span>))}
    </span>
  );
}

export function LogPanel({ entries, onOpen }: { entries: readonly LogEntry[]; onOpen: () => void }) {
  const last = entries.slice(-2);
  return (
    <button type="button" className="log" onClick={onOpen} aria-label={`${T.logTitle} ${T.logHint}`}>
      <span className="log-lines" aria-live="polite">
        {last.length === 0 ? <span className="log-line log-world">{T.logEmpty}</span> : last.map((e, i) => <LogLine key={`${entries.length - last.length + i}-${e.text}`} entry={e} />)}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// The player's row

interface PlayerRowProps {
  portrait: string;
  alt: string;
  shown: Shown;
  maxHp: number;
  maxQi: number;
  flags: Flags;
  cues: readonly ActiveCue[];
  reduced?: boolean;
  /** Statuses from outside the fight that are still on the player (P3-08); null for none. */
  outside?: OutsideStatusesView | null;
  /** The companion beast (P4-04); null for a player who keeps none. */
  pet?: FightPetView | null;
}

/** What the beast's corner of the row says: when it acts next, that it stands guard, or why it sits the fight out. */
export function petStatus(pet: FightPetView): { text: string; state: "out" | "now" | "wait" | "guard" } {
  if (pet.hungry) return { text: PET_UI.fightHungry, state: "out" };
  if (!pet.inFight) return { text: PET_UI.fightNotIn, state: "out" };
  if (pet.guard) return { text: PET_UI.fightGuard, state: "guard" };
  if (pet.roundsLeft === 0) return { text: PET_UI.fightNow, state: "now" };
  return { text: PET_UI.fightIn(pet.roundsLeft ?? 0), state: "wait" };
}

/** The beast in the player's row: its picture, and in words how many rounds until it acts (P4-04). */
export function PetSlot({ pet, act, reduced }: { pet: FightPetView; act: { id: number; ability: keyof typeof PET_UI.fightAbility } | null; reduced?: boolean }) {
  const st = petStatus(pet);
  const ability = PET_UI.fightAbility[pet.ability.kind];
  return (
    <div className={`pet-slot is-${st.state}`} data-pet={pet.id} data-state={st.state} data-rounds-left={pet.roundsLeft ?? ""} aria-label={`${pet.pet.name} ${st.text}`}>
      <div className={`pet-slot-img${act && !reduced ? ` is-acting act-${act.ability}` : ""}`} key={`a${act?.id ?? 0}`}>
        <Art path={pet.art} alt="" className="pet-slot-art" />
      </div>
      <span className="pet-slot-text" data-part="pet-count">
        {st.text}
      </span>
      <span className="pet-slot-ability" aria-hidden="true">
        {ability}
      </span>
    </div>
  );
}

/**
 * The statuses of the days outside the fight, as icons with the days left.
 * A tap says what each is and what it does to the player's skills. The numbers
 * are the engine's (`skillPower`); only the percent is written here.
 */
export function OutsideChips({ outside }: { outside: OutsideStatusesView | null | undefined }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!outside || outside.statuses.length === 0) return null;
  const picked = outside.statuses.find((s) => s.id === open) ?? null;
  const effect = (s: OutsideStatusView) => {
    const name = s.status?.name ?? "";
    if (s.skillPower === 1) return STATUS_UI.fightNoSkill(name);
    const percent = Math.round(s.skillPower * 100);
    return s.skillPower < 1 ? STATUS_UI.fightWeak(name, percent) : STATUS_UI.fightStrong(name, percent);
  };
  return (
    <>
      <div className="b-outside" role="group" aria-label={STATUS_UI.title}>
        {outside.statuses.map((s) => (
          <button
            key={s.id}
            type="button"
            className="b-outside-chip"
            data-status={s.id}
            aria-label={`${s.status?.name ?? ""} ${STATUS_UI.daysLeft(s.daysLeft)}`}
            onClick={() => setOpen(s.id)}
          >
            {s.status ? <Art path={s.status.icon} alt="" className="b-chip-icon" /> : null}
            <span>{STATUS_UI.daysShort(s.daysLeft)}</span>
          </button>
        ))}
      </div>
      {picked ? (
        <Sheet label={picked.status?.name ?? ""} onClose={() => setOpen(null)}>
          <h3 className="sheet-title">{picked.status?.name ?? ""}</h3>
          <p className="sheet-body">{picked.status?.desc ?? ""}</p>
          <p className="sheet-body" data-part="outside-effect">
            {effect(picked)}
          </p>
          <p className="sheet-body">{STATUS_UI.daysLeft(picked.daysLeft)}</p>
          <div className="sheet-buttons">
            <button type="button" className="btn btn-primary" onClick={() => setOpen(null)}>
              {STATUS_UI.closeSheet}
            </button>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}

/** The protagonist's picture is knocked back when a blow lands; harder for an ultimate. A layout effect, so a frozen impact can hold it. */
function useKnockback(ref: React.RefObject<HTMLDivElement | null>, hurt: { id: number; power: 1 | 2 } | undefined) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !hurt || typeof el.animate !== "function") return;
    const d = hurt.power === 2 ? 11 : 6;
    el.animate(
      [
        { transform: "translate(0, 0) scale(1)", easing: "cubic-bezier(0.2, 0.8, 0.3, 1)" },
        { transform: `translate(${-d}px, ${d * 0.5}px) scale(${hurt.power === 2 ? 0.9 : 0.95})`, offset: 0.3 },
        { transform: `translate(${d * 0.35}px, ${-d * 0.2}px) scale(1.02)`, offset: 0.62 },
        { transform: "translate(0, 0) scale(1)" },
      ],
      { duration: hurt.power === 2 ? 460 : 340 },
    );
  }, [hurt?.id]);
}

export function PlayerRow({ portrait, alt, shown, maxHp, maxQi, flags, cues, reduced, outside, pet }: PlayerRowProps) {
  const p = shown.player;
  const hpPercent = maxHp > 0 ? (p.hp / maxHp) * 100 : 0;
  const qiPercent = maxQi > 0 ? (p.castingQi / maxQi) * 100 : 0;
  const low = !p.down && maxHp > 0 && p.hp / maxHp < PORTRAIT_LOW_RATIO;
  const portraitRef = useRef<HTMLDivElement>(null);
  useKnockback(portraitRef, reduced || !flags.hurt ? undefined : { id: flags.hurt.id, power: flags.hurt.cue.power });
  return (
    <div className={`prow${p.down ? " is-down" : ""}${pet ? " has-pet" : ""}${pet && outside && outside.statuses.length > 0 ? " has-outside" : ""}`}>
      <div className={`prow-portrait${low ? " is-low" : ""}`} ref={portraitRef} data-low={low ? "1" : undefined}>
        <Art path={portrait} alt={alt} className="prow-img" />
        {flags.hurt && !reduced ? <span className={`prow-hurt hurt-${flags.hurt.cue.power}`} key={flags.hurt.id} /> : null}
      </div>
      <div className="prow-bars">
        <div className={flags.playerJolt ? "bar-shake" : undefined} key={`h${flags.playerJolt?.id ?? 0}`}>
          <Bar tone="hp" percent={hpPercent} text={T.hpMeter(p.hp, maxHp)} label={T.hpLabel} />
        </div>
        <Bar tone="qi" percent={qiPercent} text={T.qiMeter(p.castingQi, maxQi)} label={T.qiLabel} />
        <StatusChips statuses={p.statuses} mods={p.mods} className="b-chips-player" calm={reduced} />
      </div>
      {/* The statuses from outside the fight, and the companion beast, share the room at the end of the row. */}
      {pet && outside && outside.statuses.length > 0 ? (
        <div className="prow-pet prow-outside">
          <OutsideChips outside={outside} />
        </div>
      ) : null}
      <div className="prow-pet">
        {pet ? <PetSlot pet={pet} act={flags.petAct ? { id: flags.petAct.id, ability: flags.petAct.cue.ability } : null} reduced={reduced} /> : <OutsideChips outside={outside} />}
      </div>
      {flags.guardUp ? <Art path="ui/fx_guard.webp" alt="" className="fx fx-guard fx-stay" /> : null}
      <CueLayer target="player" cues={cues} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// The cards

interface CardTrayProps {
  view: FightView;
  selected: number | null;
  casting: { id: number; slot: number | null } | null;
  busy: boolean;
  onPress: (slot: number) => void;
}

export function CardTray({ view, selected, casting, busy, onPress }: CardTrayProps) {
  return (
    <div className="tray" role="group" aria-label={T.handLabel}>
      {view.skills.map((card) => {
        const usable = card.verdict.ok;
        // An interrupt that can be used against the gathered move rises and glows;
        // one the player cannot pay for stays down and dim (the band says why).
        const glow = card.interrupts && usable && !busy;
        const isCasting = casting !== null && casting.slot === card.slot;
        return (
          <div className={`card-slot${glow ? " is-raised" : ""}`} key={card.slot}>
            <SkillCardView
              skill={card.skill}
              mult={card.mult}
              dim={card.skill !== null && !usable}
              selected={selected === card.slot}
              glow={glow}
              casting={isCasting}
              busy={busy}
              onPress={() => onPress(card.slot)}
              className={isCasting ? `cast-${casting.id % 2}` : undefined}
            />
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The dock under the cards: the expanded card, or what to do now

export type DockContent =
  | { kind: "none" }
  /** A refused command, told in a line. */
  | { kind: "notice"; text: string }
  /** The expanded card; `reason` when it cannot be used now. */
  | { kind: "card"; card: SkillCard; reason: string | null };

interface DockProps {
  content: DockContent;
  oneTap: boolean;
  onOneTap: (on: boolean) => void;
  onConfirm: () => void;
  /** The card shown can be used now. */
  canUse: boolean;
}

/** The card's note in the dock: the multiplier it really hits with, and what it was before when that differs. */
function DockDesc({ skill, mult }: { skill: NonNullable<SkillCard["skill"]>; mult: number | null }) {
  const m = multView(skill, mult);
  if (!m) return <p className="dock-desc">{skill.desc}</p>;
  const note = effectText(skill);
  return (
    <p className="dock-desc">
      <em className={`card-mult${m.dir ? ` is-${m.dir}` : ""}`} data-part="dock-mult">
        {m.text}
        {m.dir ? <span className="card-mult-arrow" aria-hidden="true">{m.dir === "down" ? " ▼" : " ▲"}</span> : null}
      </em>
      {m.dir ? <small className="dock-was"> ({T.multWas(m.base)})</small> : null}
      {note ? ` ${note}` : ""}
    </p>
  );
}

/** Drawn over the log and the player's row: the picked card in full, with the button that uses it. */
export function Dock({ content, oneTap, onOneTap, onConfirm, canUse }: DockProps) {
  if (content.kind === "none") return null;
  if (content.kind === "notice") {
    return (
      <div className="dock dock-notice" role="status">
        <p>{content.text}</p>
      </div>
    );
  }
  const skill = content.card.skill;
  if (!skill) {
    return (
      <div className="dock dock-notice" role="status">
        <p>{T.slotEmptyHint}</p>
      </div>
    );
  }
  return (
    <div className="dock" role="group" aria-label={skill.name}>
      <div className="dock-card">
        <Art path={skill.art} alt="" className="dock-art" />
        <div className="dock-text">
          <strong className="dock-name">{skill.name}</strong>
          {content.reason ? (
            <span className="dock-reason">{content.reason}</span>
          ) : (
            <span className="dock-meta">
              {T.element(ELEMENT_NAME[skill.element])} · {skill.qiCost > 0 ? T.cost(skill.qiCost) : T.noCost}
              {skill.interrupt ? ` · ${T.interruptTag}` : ""}
            </span>
          )}
        </div>
      </div>
      <DockDesc skill={skill} mult={content.card.mult} />
      <div className="dock-row">
        <button type="button" className="btn btn-primary" aria-disabled={!canUse} onClick={onConfirm}>
          {T.confirm}
        </button>
        <button type="button" className={`dock-switch${oneTap ? " is-on" : ""}`} role="switch" aria-checked={oneTap} onClick={() => onOneTap(!oneTap)}>
          <span className="dock-knob" aria-hidden="true" />
          <span>{T.oneTap}</span>
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The five basic commands

export type CommandKind = "attack" | "guard" | "dodge" | "item" | "run";

const COMMAND_ICON: Record<CommandKind, string> = {
  attack: "icon/cmd_attack.webp",
  guard: "icon/cmd_guard.webp",
  dodge: "icon/cmd_dodge.webp",
  item: "icon/cmd_item.webp",
  run: "icon/cmd_flee.webp",
};

interface CommandBarProps {
  view: FightView;
  busy: boolean;
  /** The opponent is gathering a move: guard and dodge glow. */
  warning: boolean;
  /** The attack button is the one the player just used (it lunges). */
  attacking: number | null;
  onCommand: (kind: CommandKind) => void;
}

export function CommandBar({ view, busy, warning, attacking, onCommand }: CommandBarProps) {
  const c = view.commands;
  const chance = (p: number) => T.percent(Math.round(p * 100));
  const rows: { kind: CommandKind; ok: boolean; chance: string | null }[] = [
    { kind: "attack", ok: c.attack.ok, chance: null },
    { kind: "guard", ok: c.guard.ok, chance: null },
    { kind: "dodge", ok: c.dodge.ok, chance: chance(c.dodge.chance) },
    { kind: "item", ok: true, chance: null },
    { kind: "run", ok: c.run.ok, chance: c.run.ok ? chance(c.run.chance) : null },
  ];
  return (
    <div className="cmds" role="group" aria-label={T.commandsLabel}>
      {rows.map((r) => {
        const glow = warning && (r.kind === "guard" || r.kind === "dodge") && r.ok && !busy;
        return (
          <button
            key={r.kind}
            type="button"
            className={`cmd${r.ok ? "" : " is-dim"}${glow ? " is-glow" : ""}${busy ? " is-busy" : ""}`}
            aria-disabled={!r.ok || busy ? true : undefined}
            onClick={() => onCommand(r.kind)}
          >
            <span className={r.kind === "attack" && attacking !== null ? `cmd-icon cmd-lunge-${attacking % 2}` : "cmd-icon"}>
              <Art path={COMMAND_ICON[r.kind]} alt="" className="cmd-img" />
            </span>
            <span className="cmd-label">{T.commands[r.kind]}</span>
            {r.chance ? <span className="cmd-chance">{r.chance}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
