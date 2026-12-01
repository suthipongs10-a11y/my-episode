// The parts of the fight screen, top to bottom. Each is drawn from what the
// engine answered (the FightView) or, while a command is playing, from the
// `Shown` that follows the events; none of them works anything out.
import type { ReactNode } from "react";
import type { FightView, ModView, SkillCard, StatusView } from "../../engine";
import { Art } from "../components/Art";
import { SkillCardView } from "../components/SkillCardView";
import {
  BATTLE_TEXT as T,
  ELEMENT_NAME,
  emphasis,
  MOD_STAT_NAME,
  STATUS_NAME,
  TIER_TAG,
} from "../text/thai";
import { Bar } from "./Bars";
import { CueLayer } from "./CueLayer";
import { ELEMENT_ICON, modIcon, STATUS_ICON } from "./fx";
import type { Flags } from "./flags";
import type { BannerModel } from "./banner";
import type { Shown } from "./shown";
import type { LogEntry } from "./timeline";
import type { ActiveCue } from "./usePlayback";

// ---------------------------------------------------------------------------
// Top bar

export function TopBar({ place, round, level }: { place: string; round: number; level: number }) {
  return (
    <div className="b-top">
      <span className="b-chip b-chip-place">{place}</span>
      <h2 className="b-round">{T.round(round)}</h2>
      <span className="b-chip b-chip-know">{T.knowledge(level)}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status chips

interface Chip {
  key: string;
  icon: string | null;
  text: string;
}

function chipsOf(statuses: readonly StatusView[], mods: readonly ModView[]): Chip[] {
  return [
    ...statuses.map((s) => ({ key: `s-${s.status}`, icon: STATUS_ICON[s.status], text: T.statusChip(STATUS_NAME[s.status], s.turns) })),
    ...mods.map((m) => ({
      key: `m-${m.stat}`,
      icon: modIcon(m.stat, m.value),
      text: T.modChip(MOD_STAT_NAME[m.stat], m.value >= 0, m.turns),
    })),
  ];
}

const MAX_CHIPS = 2;

export function StatusChips({ statuses, mods, className }: { statuses: readonly StatusView[]; mods: readonly ModView[]; className?: string }) {
  const chips = chipsOf(statuses, mods);
  const shown = chips.slice(0, MAX_CHIPS);
  const rest = chips.length - shown.length;
  return (
    <div className={`b-chips${className ? ` ${className}` : ""}`}>
      {shown.map((c) => (
        <span key={c.key} className="b-status-chip">
          {c.icon ? <Art path={c.icon} alt="" className="b-chip-icon" /> : null}
          <span>{c.text}</span>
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
}

export function FoeStage({ view, shown, art, scene, flags, cues, banner }: FoeStageProps) {
  const foe = view.foe;
  const known = foe.level >= 1;
  const tier = TIER_TAG[foe.card.tier];
  const hpText = known && foe.maxHp !== null && shown.foe.hp !== null ? T.hp(shown.foe.hp, foe.maxHp) : T.unknownHp;
  const charging = shown.foe.charging !== null;
  const out = shown.foe.gone;
  return (
    <div className={`stage${charging ? " is-charging" : ""}`}>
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
        <StatusChips statuses={shown.foe.statuses} mods={shown.foe.mods} />
      </div>
      {banner}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The warning band

export function Banner({ model, breaking }: { model: BannerModel; breaking: boolean }) {
  return (
    <div className={`banner${model.ultimate ? " banner-ultimate" : " banner-skill"}${breaking ? " is-breaking" : ""}`} role="alert">
      <Art path="icon/st_charge.webp" alt="" className="banner-icon" />
      <div className="banner-text">
        <strong className="banner-title">{model.title}</strong>
        <span className="banner-sub">{model.sub}</span>
      </div>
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
}

export function PlayerRow({ portrait, alt, shown, maxHp, maxQi, flags, cues }: PlayerRowProps) {
  const p = shown.player;
  const hpPercent = maxHp > 0 ? (p.hp / maxHp) * 100 : 0;
  const qiPercent = maxQi > 0 ? (p.castingQi / maxQi) * 100 : 0;
  return (
    <div className={`prow${p.down ? " is-down" : ""}`}>
      <div className="prow-portrait">
        <Art path={portrait} alt={alt} className="prow-img" />
      </div>
      <div className="prow-bars">
        <div className={flags.playerJolt ? "bar-shake" : undefined} key={`h${flags.playerJolt?.id ?? 0}`}>
          <Bar tone="hp" percent={hpPercent} text={T.hpMeter(p.hp, maxHp)} label={T.hpLabel} />
        </div>
        <Bar tone="qi" percent={qiPercent} text={T.qiMeter(p.castingQi, maxQi)} label={T.qiLabel} />
        <StatusChips statuses={p.statuses} mods={p.mods} className="b-chips-player" />
      </div>
      {/* The companion beast stands here in phase 4; the room is kept so the row will not have to change. */}
      <div className="prow-pet" aria-hidden="true" />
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
      <p className="dock-desc">{skill.desc}</p>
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
