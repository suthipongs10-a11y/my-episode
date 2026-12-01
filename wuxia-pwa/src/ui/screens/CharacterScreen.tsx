import { useMemo, useState } from "react";
import { breakthroughView, EQUIP_SLOTS, playerView, type CoreStats } from "../../engine";
import { Art } from "../components/Art";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import {
  BREAKTHROUGH_INTERIM_TEXT as BT,
  COMBAT_STAT_NAME,
  CORE_STAT_NAME,
  EQUIP_SLOT_NAME,
  itemNameOf,
  LOADOUT_TEXT,
  PROTAGONIST_NAME,
  RESOURCE_NAME,
  reasonShort,
} from "../text/thai";

const STATS = Object.keys(CORE_STAT_NAME) as (keyof CoreStats)[];

const RESOURCES = [
  { key: "coins", icon: "icon/it_coin_pouch.webp" },
  { key: "fame", icon: "icon/res_fame.webp" },
  { key: "contribution", icon: "icon/res_contribution.webp" },
  { key: "virtue", icon: "icon/res_virtue.webp" },
] as const;

/**
 * The interim breakthrough control (P3-02): the chance, an optional pill, the
 * stat to raise, the price of failure, one button. P3-03 makes the real screen.
 */
function BreakthroughControl() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? breakthroughView(game, data) : null), [game]);
  const [pill, setPill] = useState<string | null>(null);
  const [stat, setStat] = useState<keyof CoreStats>("body");
  if (!view || !view.next) return null;
  const option = view.chance.pills.find((p) => p.item === pill && p.have > 0) ?? null;
  const usable = view.chance.pills.filter((p) => p.have > 0);
  const chance = option ? option.chance : view.chance.withoutPill;
  const major = view.statGain?.kind === "all";
  const attempt = () => {
    const ok = gameActions().perform({ type: "breakthrough", pill: option ? option.item : null, stat: major ? null : stat });
    setPill(null);
    if (ok) gameActions().go("play");
  };
  return (
    <Panel className="stat-panel">
      <h3>{BT.title}</h3>
      <p className="hero-note">{BT.odds(chance)}</p>
      {usable.map((p) => (
        <label key={p.item} className="field">
          <input type="checkbox" checked={pill === p.item} onChange={(e) => setPill(e.target.checked ? p.item : null)} />
          <span>{BT.withPill(itemNameOf(data, p.item), p.chance, p.have)}</span>
        </label>
      ))}
      {major ? (
        <p className="hero-note">{BT.allStats}</p>
      ) : (
        <select className="input" aria-label={BT.pickStat} value={stat} onChange={(e) => setStat(e.target.value as keyof CoreStats)}>
          {STATS.map((k) => (
            <option key={k} value={k}>
              {CORE_STAT_NAME[k]}
            </option>
          ))}
        </select>
      )}
      <p className="hero-note">{BT.failPrice(view.failure.qiLost)}</p>
      <button
        type="button"
        className={`btn btn-primary${view.verdict.ok ? "" : " is-blocked"}`}
        aria-disabled={!view.verdict.ok}
        onClick={() => view.verdict.ok && attempt()}
      >
        {view.verdict.ok ? BT.go : reasonShort(view.verdict.reason, { data })}
      </button>
    </Panel>
  );
}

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

      <BreakthroughControl />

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
