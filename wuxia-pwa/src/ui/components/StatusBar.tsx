import { useState } from "react";
import { petView, playerView, usedTester } from "../../engine";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { PET_UI } from "../text/phase4";
import { ONLINE_TEXT } from "../text/online";
import { DAY_OVER_NAME, RESOURCE_NAME, STATUS_UI, TESTER_TEXT, TIME_SLOT_NAME } from "../text/thai";
import { placeView } from "../world/worldView";
import { WORLD_UI } from "../text/world";
import { cityNameOf, travelText } from "../text/travel";
import { Art } from "./Art";
import { Crest } from "./Crest";
import { Meter } from "./Meter";
import { Sheet } from "./Sheet";
import { StigmaBadge } from "./StigmaMark";

// Always on top of the game screens: day, time of day, realm, hp, qi, coins.
// Two rows and no more than 72px tall at 360px, so it can stay put.
export function StatusBar() {
  // While an outcome is being told the bar still shows the numbers from before it.
  const game = useGame((s) => {
    if (s.tellingOutcome || s.scene) {
      const held = s.scene?.before ?? s.eventStep?.before ?? s.breakthroughStep?.before ?? s.brewStep?.before;
      if (held) return held;
    }
    return s.game;
  });
  const [openStatus, setOpenStatus] = useState<string | null>(null);
  const mode = useGame((s) => s.mode);
  if (!game) return null;
  const view = playerView(game, data);
  const hungryPet = petView(game, data)?.hungry === true;
  const { time } = view;
  // ON-02: the birth city and the sect, as one small crest at the start of the meters' row; the words are its label.
  const place = placeView(game, data);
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
        <span
          className={`status-badge status-mode is-${mode}`}
          data-part="mode-badge"
          title={mode === "online" ? ONLINE_TEXT.badgeOnlineTitle : ONLINE_TEXT.badgeLocalTitle}
          aria-label={mode === "online" ? ONLINE_TEXT.badgeOnlineTitle : ONLINE_TEXT.badgeLocalTitle}
        >
          {mode === "online" ? ONLINE_TEXT.badgeOnline : ONLINE_TEXT.badgeLocal}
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
        {place?.sect ? (
          <span className="status-crest" data-part="status-place" role="img" aria-label={WORLD_UI.barLabel(place.city, place.sect.name)} title={WORLD_UI.barLabel(place.city, place.sect.name)}>
            <Crest face={place.sect} size={22} />
          </span>
        ) : null}
        {/* ON-09: the city the player stands in, shown only away from home. */}
        {game.cityNow !== game.city ? (
          <span className="status-chip is-away" data-part="status-away">
            <span>{travelText(data, "away", { city: cityNameOf(data, game.cityNow) })}</span>
          </span>
        ) : null}
        <Meter label="เลือด" value={view.hp} max={view.combat.maxHp} tone="hp" />
        <Meter label="ลมปราณ" value={view.castingQi} max={view.combat.maxCastingQi} tone="qi" />
        {hungryPet ? (
          <button type="button" className="status-chip is-pet" data-part="pet-hungry" aria-label={PET_UI.hungryChip} onClick={() => gameActions().go("pet")}>
            <Art path="icon/nav_pet.webp" alt="" className="icon icon-22" />
            <span>{PET_UI.hungryShort}</span>
          </button>
        ) : null}
        <StigmaBadge game={game} />
        {view.statuses.map((s) => (
          <button
            key={s.id}
            type="button"
            className="status-chip"
            data-status={s.id}
            aria-label={`${s.status?.name ?? ""} ${STATUS_UI.daysLeft(s.daysLeft)}`}
            onClick={() => setOpenStatus(s.id)}
          >
            {s.status ? <Art path={s.status.icon} alt="" className="icon icon-22" /> : null}
            <span>{STATUS_UI.daysShort(s.daysLeft)}</span>
          </button>
        ))}
      </div>
      <div className="status-row status-cultivation">
        <Meter
          label={STATUS_UI.cultivationLabel}
          tone="cultivation"
          value={view.cultivatedQi}
          max={view.nextRealm?.qiRequired ?? 0}
          text={STATUS_UI.cultivation(view.cultivatedQi, view.nextRealm?.qiRequired ?? null, view.breakthroughReady)}
          thin
          full={view.nextRealm === null}
        />
      </div>
      {view.statuses.map((s) =>
        openStatus === s.id ? (
          <Sheet key={s.id} label={s.status?.name ?? ""} onClose={() => setOpenStatus(null)}>
            <h3 className="sheet-title">{s.status?.name ?? ""}</h3>
            <p className="sheet-body">{s.status?.desc ?? ""}</p>
            <p className="sheet-body">{STATUS_UI.daysLeft(s.daysLeft)}</p>
            <div className="sheet-buttons">
              <button type="button" className="btn btn-primary" onClick={() => setOpenStatus(null)}>
                {STATUS_UI.closeSheet}
              </button>
            </div>
          </Sheet>
        ) : null,
      )}
    </header>
  );
}
