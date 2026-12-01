import { useMemo } from "react";
import { EQUIP_SLOTS, playerView, type CoreStats } from "../../engine";
import { Art } from "../components/Art";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { COMBAT_STAT_NAME, CORE_STAT_NAME, EQUIP_SLOT_NAME, LOADOUT_TEXT, PROTAGONIST_NAME, RESOURCE_NAME } from "../text/thai";

const STATS = Object.keys(CORE_STAT_NAME) as (keyof CoreStats)[];

const RESOURCES = [
  { key: "coins", icon: "icon/it_coin_pouch.webp" },
  { key: "fame", icon: "icon/res_fame.webp" },
  { key: "contribution", icon: "icon/res_contribution.webp" },
  { key: "virtue", icon: "icon/res_virtue.webp" },
] as const;

// Read-only in this phase: wearing and taking off belong to the bag work (P1-03).
export function CharacterScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? playerView(game, data) : null), [game]);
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
