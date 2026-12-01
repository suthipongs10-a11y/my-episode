import { useMemo, useState } from "react";
import { breakthroughView, EQUIP_SLOTS, playerView, type CoreStats } from "../../engine";
import { Art } from "../components/Art";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { PetPanel } from "./PetScreens";
import {
  BREAKTHROUGH_UI as BT,
  PEOPLE_TEXT as PT,
  relationLevelName,
  STATUS_UI as ST,
  COMBAT_STAT_NAME,
  CORE_STAT_NAME,
  EQUIP_SLOT_NAME,
  LOADOUT_TEXT,
  PET_TEXT,
  PROTAGONIST_NAME,
  RESOURCE_NAME,
} from "../text/thai";

const STATS = Object.keys(CORE_STAT_NAME) as (keyof CoreStats)[];

const RESOURCES = [
  { key: "coins", icon: "icon/it_coin_pouch.webp" },
  { key: "fame", icon: "icon/res_fame.webp" },
  { key: "contribution", icon: "icon/res_contribution.webp" },
  { key: "virtue", icon: "icon/res_virtue.webp" },
] as const;

/** The way into the breakthrough screen: the next step and how far the qi has gathered. */
function BreakthroughEntry() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? breakthroughView(game, data) : null), [game]);
  if (!view) return null;
  const next = view.next;
  return (
    <Panel className="stat-panel bt-entry" label={BT.title}>
      <h3>{BT.title}</h3>
      {next ? (
        <>
          <p className="hero-note">{`${BT.next}: ${next.name}`}</p>
          <Meter label={BT.qiTitle} tone="cultivation" value={view.qi.have} max={view.qi.need ?? 1} text={BT.qiText(view.qi.have, view.qi.need ?? 0)} />
        </>
      ) : (
        <p className="hero-note">{BT.top}</p>
      )}
      <button type="button" className="btn btn-primary" onClick={() => gameActions().go("breakthrough")}>
        <span>{BT.open}</span>
        <small>{BT.cardNote}</small>
      </button>
    </Panel>
  );
}

/** Characters the player has a relationship with: face, name, the level in words and the way to the next one. */
function People({ view }: { view: ReturnType<typeof playerView> }) {
  return (
    <Panel className="stat-panel people" label={PT.title}>
      <h3>{PT.title}</h3>
      {view.relations.length === 0 ? <p className="hero-note">{PT.none}</p> : null}
      <ul className="people-list">
        {view.relations.map((r) => {
          const name = relationLevelName(r.level);
          const cold = r.level < 0;
          return (
            <li key={r.id} className={`people-row${cold ? " is-cold" : ""}`} data-npc={r.id} data-level={r.level} data-value={r.value}>
              <Art path={r.npc.art} alt="" className="people-face" />
              <div className="people-text">
                <strong>{r.npc.name}</strong>
                <span className="people-level">{name}</span>
                {r.next ? (
                  <Meter
                    label={r.npc.name}
                    tone={cold ? "cold" : "cultivation"}
                    // The bar runs from where the current level starts to where the next one does.
                    value={r.value - r.from}
                    max={r.next.at - r.from}
                    text={cold ? PT.coldBar(name, r.next.at - r.value) : PT.toNext(relationLevelName(r.next.level), r.next.at - r.value)}
                  />
                ) : (
                  <Meter label={r.npc.name} tone="cultivation" value={1} max={1} text={PT.topBar} />
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** Out-of-combat statuses and what each does. */
function Statuses({ view }: { view: ReturnType<typeof playerView> }) {
  return (
    <Panel className="stat-panel" label={ST.title}>
      <h3>{ST.title}</h3>
      {view.statuses.length === 0 ? <p className="hero-note">{ST.none}</p> : null}
      <ul className="status-list">
        {view.statuses.map((s) => (
          <li key={s.id} data-status={s.id}>
            {s.status ? <Art path={s.status.icon} alt="" className="icon icon-32" /> : null}
            <div>
              <strong>{s.status?.name ?? ""}</strong> <span className="status-days">{ST.daysLeft(s.daysLeft)}</span>
              <p>{s.status?.desc ?? ""}</p>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function CharacterScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? playerView(game, data) : null), [game]);
  // P4-03: the companion beast's temporary page opens in place (P4-04 gives it a screen of its own).
  const [petOpen, setPetOpen] = useState(false);
  if (!view) return null;
  const next = view.nextRealm;

  return (
    <div className="info-screen">
      <ScreenHeader title="ตัวละคร" backLabel="กลับ" onBack={() => gameActions().go("play")} />

      <Panel className="hero">
        <div className="hero-portrait">
          <Art path={`char/${view.protagonist}.webp`} alt={PROTAGONIST_NAME[view.protagonist]} />
        </div>
        <div className="hero-text">
          <small>{PROTAGONIST_NAME[view.protagonist]}</small>
          <h3>{view.realm?.name ?? ""}</h3>
          {next ? (
            <Meter
              label="ปราณสะสม"
              tone="cultivation"
              value={view.cultivatedQi}
              max={next.qiRequired}
              text={`ปราณสะสม ${view.cultivatedQi}/${next.qiRequired}`}
            />
          ) : (
            <p className="hero-note">ถึงขั้นสูงสุดแล้ว</p>
          )}
          {next ? <small>ขั้นถัดไป: {next.name}</small> : null}
        </div>
      </Panel>

      <BreakthroughEntry />

      <Statuses view={view} />

      <Panel className="stat-panel">
        <h3>ค่าหลัก</h3>
        <ul className="stat-grid five">
          {STATS.map((key) => (
            <li key={key}>
              <Art path={`icon/stat_${key}.webp`} alt="" className="icon icon-32" />
              <span>{CORE_STAT_NAME[key]}</span>
              <strong>{view.stats[key]}</strong>
            </li>
          ))}
        </ul>
        <h3>พลังต่อสู้</h3>
        <ul className="stat-grid three">
          <li>
            <span>{COMBAT_STAT_NAME.atk}</span>
            <strong>{view.combat.atk}</strong>
          </li>
          <li>
            <span>{COMBAT_STAT_NAME.def}</span>
            <strong>{view.combat.def}</strong>
          </li>
          <li>
            <span>{COMBAT_STAT_NAME.spd}</span>
            <strong>{view.combat.spd}</strong>
          </li>
        </ul>
      </Panel>

      <Panel className="stat-panel">
        <h3>ทรัพย์และชื่อเสียง</h3>
        <ul className="stat-grid four">
          {RESOURCES.map(({ key, icon }) => (
            <li key={key}>
              <Art path={icon} alt="" className="icon icon-32" />
              <span>{RESOURCE_NAME[key]}</span>
              <strong>{view[key]}</strong>
            </li>
          ))}
        </ul>
      </Panel>

      <button type="button" className="btn character-loadout" onClick={() => gameActions().go("loadout")}>
        <span>{LOADOUT_TEXT.title}</span>
        <small>{LOADOUT_TEXT.fightNote}</small>
      </button>

      <button type="button" className="btn character-loadout" data-open="pet" onClick={() => setPetOpen((o) => !o)}>
        <span>{petOpen ? PET_TEXT.close : PET_TEXT.open}</span>
        <small>{PET_TEXT.openNote}</small>
      </button>
      {petOpen ? <PetPanel /> : null}

      <People view={view} />

      <Panel className="stat-panel">
        <h3>ที่สวมอยู่</h3>
        <ul className="equip-list">
          {EQUIP_SLOTS.map((slot) => {
            const item = view.equipment[slot];
            return (
              <li key={slot} className={item ? "" : "is-empty"}>
                <span className="equip-slot">{EQUIP_SLOT_NAME[slot]}</span>
                {item ? <Art path={item.art} alt="" className="icon icon-32" /> : null}
                <span className="equip-name">{item ? item.name : "ว่าง"}</span>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}
