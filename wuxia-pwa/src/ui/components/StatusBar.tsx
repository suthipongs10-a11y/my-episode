import { playerView, usedTester } from "../../engine";
import { data } from "../store/instance";
import { useGame } from "../store/useGame";
import { DAY_OVER_NAME, RESOURCE_NAME, TESTER_TEXT, TIME_SLOT_NAME } from "../text/thai";
import { Art } from "./Art";
import { Meter } from "./Meter";

// Always on top of the game screens: day, time of day, realm, hp, qi, coins.
// Two rows and no more than 72px tall at 360px, so it can stay put.
export function StatusBar() {
  const game = useGame((s) => s.game);
  if (!game) return null;
  const view = playerView(game, data);
  const { time } = view;
  const slotName = time.slot === null ? DAY_OVER_NAME : TIME_SLOT_NAME[time.slot];
  const timeIcon = `icon/time_${time.slot ?? "night"}.webp`;
  return (
    <header className="status-bar" aria-label="สถานะของเจ้า">
      <div className="status-row">
        <span className="status-time">
          <Art path={timeIcon} alt="" className="icon icon-22" />
          <strong>วันที่ {time.day}</strong>
          <span>ยาม{slotName}</span>
        </span>
        <span className="status-realm">{view.realm?.name ?? ""}</span>
        {usedTester(game) ? (
          <span className="status-badge" title={TESTER_TEXT.badgeTitle} aria-label={TESTER_TEXT.badgeTitle}>
            {TESTER_TEXT.badge}
          </span>
        ) : null}
        <span className="status-coins" aria-label={RESOURCE_NAME.coins}>
          <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-22" />
          <strong>{view.coins}</strong>
        </span>
      </div>
      <div className="status-row status-meters">
        <Meter label="เลือด" value={view.hp} max={view.combat.maxHp} tone="hp" />
        <Meter label="ปราณ" value={view.castingQi} max={view.combat.maxCastingQi} tone="qi" />
      </div>
    </header>
  );
}
