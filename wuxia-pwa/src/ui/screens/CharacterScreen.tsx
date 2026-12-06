import { useMemo } from "react";
import { alchemyView, breakthroughView, EQUIP_SLOTS, petView, playerView, sectView, wornToken, type CoreStats } from "../../engine";
import { Art } from "../components/Art";
import { Crest } from "../components/Crest";
import { StigmaPanel } from "../components/StigmaMark";
import { bonusLine, TOKEN_UI } from "../text/sectgear";
import { WORLD_UI } from "../text/world";
import { placeView } from "../world/worldView";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { SceneSpeedSetting } from "../components/SceneSpeedSetting";
import { OnlineSettings } from "../online/OnlineSettings";
import { ONLINE_TEXT } from "../text/online";
import { SCENE_TEXT } from "../text/scenes";
import { gameActions, useGame } from "../store/useGame";
import { FeedSetting } from "../feed/FeedTicker";
import { gearSpecialLine, PET_UI, SECT_UI } from "../text/phase4";
import {
  alchemyLevelName,
  bondLevelName,
  SECT_RANK_NAME,
  TOURNAMENT_RESULT_NAME,
  BREAKTHROUGH_UI as BT,
  PEOPLE_TEXT as PT,
  relationLevelName,
  STATUS_UI as ST,
  COMBAT_STAT_NAME,
  CORE_STAT_NAME,
  EQUIP_SLOT_NAME,
  LOADOUT_TEXT,
  PROTAGONIST_NAME,
  RESOURCE_NAME,
} from "../text/thai";

const STATS = Object.keys(CORE_STAT_NAME) as (keyof CoreStats)[];
const ALCHEMY_LABEL = "ฝีมือปรุงยา";
const T4 = {
  level: (n: number, max: number, name: string) => `ระดับ ${n}/${max} · ${name}`,
  xp: (xp: number, next: number | null) => (next === null ? `ประสบการณ์ ${xp} · สูงสุดแล้ว` : `ประสบการณ์ ${xp}/${next}`),
} as const;

const RESOURCES = [
  { key: "coins", icon: "icon/it_coin_pouch.webp" },
  { key: "fame", icon: "icon/res_fame.webp" },
  { key: "contribution", icon: "icon/res_contribution.webp" },
  { key: "virtue", icon: "icon/res_virtue.webp" },
] as const;

/** A part of the page that folds away, so a page of many things stays findable. */
function Group({ id, title, open = true, children }: { id: string; title: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details className="char-group" open={open} data-group={id}>
      <summary>
        <h3>{title}</h3>
        <span className="char-group-mark" aria-hidden="true" />
      </summary>
      <div className="char-group-body">{children}</div>
    </details>
  );
}

/** The player's crafts and standing: the furnace, the sect, the tournament (P4-04). */
function Standing() {
  const game = useGame((s) => s.game);
  const alchemy = useMemo(() => (game ? alchemyView(game, data) : null), [game]);
  const sect = useMemo(() => (game ? sectView(game, data) : null), [game]);
  if (!alchemy) return null;
  const sk = alchemy.skill;
  return (
    <ul className="standing-list" data-part="standing">
      <li data-part="alchemy">
        <span className="standing-k">{ALCHEMY_LABEL}</span>
        <span className="standing-v">
          {T4.level(sk.level, sk.maxLevel, alchemyLevelName(sk.level))}
          <Meter
            label={ALCHEMY_LABEL}
            tone="cultivation"
            value={sk.next === null ? 1 : sk.xp - sk.from}
            max={sk.next === null ? 1 : sk.next - sk.from}
            text={T4.xp(sk.xp, sk.next)}
          />
        </span>
      </li>
      {sect ? (
        <>
          <li data-part="sect-rank">
            <span className="standing-k">{SECT_UI.rankTitle}</span>
            <span className="standing-v">{SECT_RANK_NAME[sect.rank]}</span>
          </li>
          {sect.rank !== "none" ? (
            <li data-part="sect-points">
              <span className="standing-k">{SECT_UI.points}</span>
              <span className="standing-v">
                {SECT_UI.pointsNow(sect.contribution)} · {SECT_UI.earned(sect.earned)}
              </span>
            </li>
          ) : null}
          <li data-part="tournament">
            <span className="standing-k">{SECT_UI.tournamentTitle}</span>
            <span className="standing-v">{TOURNAMENT_RESULT_NAME[sect.tournament.result]}</span>
          </li>
        </>
      ) : null}
    </ul>
  );
}

/** ON-02: where the player was born and which sect they belong to, with the crest small beside the sect. */
function PlaceLine({ place }: { place: NonNullable<ReturnType<typeof placeView>> }) {
  return (
    <div className="place-line" data-part="place">
      <span data-part="birth-city">
        <small>{WORLD_UI.cityLabel}</small> <strong>{place.city}</strong>
        <small className="place-village"> · {place.village}</small>
      </span>
      <span className="place-sect" data-part="sect-name">
        {place.sect ? (
          <>
            <Crest face={place.sect} size={22} />
            <strong>{place.sect.name}</strong>
          </>
        ) : (
          <small>{WORLD_UI.noSect}</small>
        )}
      </span>
    </div>
  );
}

/** The way into the companion beast's page, with a line of how it is. */
function PetEntry() {
  const game = useGame((s) => s.game);
  const pet = useMemo(() => (game ? petView(game, data) : null), [game]);
  return (
    <Panel className="stat-panel pet-entry" label={PET_UI.title}>
      {pet ? (
        <>
          <div className="pet-entry-row">
            <Art path={pet.art} alt="" className="pet-entry-img" />
            <div>
              <strong>{pet.pet.name}</strong>
              <small data-part="pet-bond">{PET_UI.bond(pet.level, pet.maxLevel, bondLevelName(pet.level))}</small>
              {pet.hungry ? <small className="pet-entry-hungry">{PET_UI.hungryChip}</small> : null}
            </div>
          </div>
          <button type="button" className="btn character-loadout" data-open="pet" onClick={() => gameActions().go("pet")}>
            <span>{PET_UI.toPet}</span>
          </button>
        </>
      ) : (
        <p className="hero-note" data-part="no-pet">
          {PET_UI.none}
        </p>
      )}
    </Panel>
  );
}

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
  if (!view) return null;
  const next = view.nextRealm;
  const place = game ? placeView(game, data) : null;
  // ON-03: the sect's token has a slot of its own that cannot be emptied by hand.
  const token = game ? wornToken(game, data) : undefined;

  return (
    <div className="info-screen character-page">
      <ScreenHeader title="ตัวละคร" backLabel="กลับ" onBack={() => gameActions().go("play")} />

      <Panel className="hero">
        <div className="hero-portrait">
          <Art path={`char/${view.protagonist}.webp`} alt={PROTAGONIST_NAME[view.protagonist]} />
        </div>
        <div className="hero-text">
          <small>{PROTAGONIST_NAME[view.protagonist]}</small>
          <h3>{view.realm?.name ?? ""}</h3>
          {place ? <PlaceLine place={place} /> : null}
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

      {game ? <StigmaPanel game={game} /> : null}

      <BreakthroughEntry />

      <button type="button" className="btn character-loadout" onClick={() => gameActions().go("loadout")}>
        <span>{LOADOUT_TEXT.title}</span>
        <small>{LOADOUT_TEXT.fightNote}</small>
      </button>

      <Statuses view={view} />

      <Group id="stats" title="ค่าและพลังต่อสู้">
        <ul className="stat-grid five">
          {STATS.map((key) => (
            <li key={key}>
              <Art path={`icon/stat_${key}.webp`} alt="" className="icon icon-32" />
              <span>{CORE_STAT_NAME[key]}</span>
              <strong>{view.stats[key]}</strong>
            </li>
          ))}
        </ul>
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
      </Group>

      <Group id="wealth" title="ทรัพย์และชื่อเสียง">
        <ul className="stat-grid four">
          {RESOURCES.map(({ key, icon }) => (
            <li key={key}>
              <Art path={icon} alt="" className="icon icon-32" />
              <span>{RESOURCE_NAME[key]}</span>
              <strong>{view[key]}</strong>
            </li>
          ))}
        </ul>
      </Group>

      <Group id="standing" title="ฝีมือและสำนัก">
        <Standing />
      </Group>

      <Group id="pet" title={PET_UI.title}>
        <PetEntry />
      </Group>


      <Group id="equipment" title="ที่สวมอยู่">
        <ul className="equip-list">
          {EQUIP_SLOTS.map((slot) => {
            const item = view.equipment[slot];
            const special = item && "special" in item ? gearSpecialLine(item.special) : "";
            return (
              <li key={slot} className={item ? "" : "is-empty"}>
                <span className="equip-slot">{EQUIP_SLOT_NAME[slot]}</span>
                {item ? <Art path={item.art} alt="" className="icon icon-32" /> : null}
                <span className="equip-name">
                  {item ? item.name : "ว่าง"}
                  {special ? <small className="equip-special">{special}</small> : null}
                </span>
              </li>
            );
          })}
          {token ? (
            <li className="equip-token" data-part="sect-token" data-item={token.id}>
              <span className="equip-slot">{TOKEN_UI.slot}</span>
              <Art path={token.art} alt="" className="icon icon-32" />
              <span className="equip-name">
                {token.name}
                <small className="equip-special">{bonusLine(token.bonus)}</small>
                <small className="equip-fixed" data-part="token-fixed">
                  <Art path="icon/ui_lock.webp" alt="" className="icon icon-22" />
                  {TOKEN_UI.fixed}
                </small>
              </span>
            </li>
          ) : null}
        </ul>
      </Group>

      <Group id="people" title={PT.title} open={false}>
        <People view={view} />
      </Group>
      {/* P4-08: the told scenes' speed, also here where a player looks for settings. */}
      <Group id="settings" title={SCENE_TEXT.settingsTitle} open={false}>
        <Panel className="stat-panel">
          <SceneSpeedSetting />
          <FeedSetting />
        </Panel>
      </Group>
      <Group id="online" title={ONLINE_TEXT.settingsOnlineTitle} open={false}>
        <OnlineSettings />
      </Group>
    </div>
  );
}
