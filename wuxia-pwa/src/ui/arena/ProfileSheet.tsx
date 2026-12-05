// The character card of another player (ON-03): what the server chose to show.
// Hidden-sect masking is the server's; this draws what it is given.
import { findBoard } from "../../engine";
import type { ProfileView, PublicRank } from "../../platform/arenaApi";
import { arenaApi, data } from "../store/instance";
import { Art } from "../components/Art";
import { Sheet } from "../components/Sheet";
import { Seal } from "../components/StigmaMark";
import { ARENA_COMMON as C, CARD_UI as K, DUEL_UI, LADDER_UI } from "../text/arena";
import { SECT_RANK_NAME } from "../text/thai";
import { cityName, itemName, realmName, sectName, tierName } from "./names";
import { LoadNote, Portrait, useLoad } from "./parts";

/** The slots in the order the card draws them; any other the server sends follows. */
const SLOT_ORDER = ["weapon", "armor", "accessory", "sectToken"] as const;

function whereText(r: PublicRank): string {
  if (r.scope === "sect") return K.ladderWhere(sectName(data, r.where), tierName(data, r.tier));
  if (r.scope === "city") return K.cityWhere(cityName(data, r.where));
  return K.empire;
}

/** The card drawn from a view. Pure of any request, so a screenshot or a test can hand it one. */
export function ProfileCard({ profile }: { profile: ProfileView }) {
  const slots = [...SLOT_ORDER.filter((s) => s in profile.equipment || s !== "sectToken"), ...Object.keys(profile.equipment).filter((k) => !(SLOT_ORDER as readonly string[]).includes(k))];
  const sect = sectName(data, profile.sect);
  const hasSect = profile.sect !== null && sect !== "";
  const pet = profile.pet ? data.pets.find((p) => p.id === profile.pet?.id) : undefined;
  return (
    <div className="profile-card" data-part="profile-card">
      <div className="profile-head">
        <Portrait path={profile.portrait} name={profile.name} size="card" />
        <div className="profile-id">
          <h3 data-part="profile-name">{profile.name}</h3>
          <dl>
            <div>
              <dt>{K.realm}</dt>
              <dd data-part="profile-realm">{realmName(data, profile.realm) || tierName(data, profile.tier)}</dd>
            </div>
            <div>
              <dt>{K.sect}</dt>
              <dd data-part="profile-sect">{hasSect ? `${sect} · ${SECT_RANK_NAME[profile.sectRank]}` : profile.sectRank === "none" && profile.sect === null ? K.noSect : K.hiddenSect}</dd>
            </div>
            {profile.city ? (
              <div>
                <dt>{K.city}</dt>
                <dd>{cityName(data, profile.city)}</dd>
              </div>
            ) : null}
            <div>
              <dt>{K.record}</dt>
              <dd data-part="profile-record">
                {K.wins(profile.wins)} · {K.losses(profile.losses)}
              </dd>
            </div>
          </dl>
          {profile.stigma > 0 ? (
            <div className="profile-stigma" data-part="stigma">
              <Seal n={profile.stigma} />
              <small>{K.stigmaNote}</small>
            </div>
          ) : null}
        </div>
      </div>

      <h4>{K.gear}</h4>
      <ul className="profile-gear" data-part="profile-gear">
        {slots.map((slot) => {
          const id = profile.equipment[slot] ?? null;
          const item = id === null ? undefined : data.items.find((i) => i.id === id);
          const label = K.slot[slot] ?? K.slotOther;
          return (
            <li key={slot} className={`profile-slot${item ? "" : " is-empty"}`} data-slot={slot} data-item={id ?? undefined}>
              {item ? <Art path={item.art} alt={item.name} className="icon icon-48" /> : <i className="icon icon-48 profile-hole" aria-hidden="true" />}
              <small className="profile-slot-name">{label}</small>
              <small className="profile-slot-item">{item ? item.name : id !== null ? itemName(data, id) || K.empty : K.empty}</small>
            </li>
          );
        })}
      </ul>

      <h4>{K.skills}</h4>
      {profile.loadout.some((s) => s !== null) ? (
        <ul className="profile-skills" data-part="profile-skills">
          {profile.loadout.map((id, i) => {
            const found = id === null ? undefined : data.skills.find((s) => s.id === id);
            const skill = found && found.owner === "player" ? found : undefined;
            return (
              <li key={`${i}-${id ?? ""}`} className={`profile-skill${skill ? "" : " is-empty"}`} data-skill={id ?? undefined}>
                {skill ? <Art path={skill.art} alt={K.openSkill(skill.name)} className="icon icon-48" /> : <i className="icon icon-48 profile-hole" aria-hidden="true" />}
                <small>{skill ? skill.name : K.empty}</small>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="arena-muted">{K.noSkills}</p>
      )}

      <h4>{K.pet}</h4>
      {pet && profile.pet ? (
        <div className="profile-pet" data-part="profile-pet">
          <Art path={pet.art[profile.pet.grown ? 1 : 0] ?? pet.art[0] ?? ""} alt={pet.name} className="icon icon-48" />
          <span>{K.petLine(pet.name, profile.pet.level)}</span>
        </div>
      ) : (
        <p className="arena-muted">{K.noPet}</p>
      )}

      <h4>{K.ranks}</h4>
      {profile.ranks.length > 0 ? (
        <ul className="profile-ranks" data-part="profile-ranks">
          {profile.ranks.map((r) => (
            <li key={`${r.board}-${r.scope}-${r.where ?? ""}`}>
              <span className="profile-rank-board">{findBoard(data, r.board)?.name ?? r.board}</span>
              <small>{whereText(r)}</small>
              <strong>{C.rank(r.rank)}</strong>
              {r.score !== null ? <small>{K.score(r.score)}</small> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="arena-muted">{K.noRanks}</p>
      )}
    </div>
  );
}

interface SheetProps {
  publicId: string;
  onClose: () => void;
  /** The viewer is a disciple who may hunt a traitor: the card then offers it. */
  onHunt?: (profile: ProfileView) => void;
  /** A ladder place the viewer may challenge from this card. */
  onChallenge?: () => void;
}

/** Opens the card of the player `publicId` as a sheet. */
export function ProfileSheet({ publicId, onClose, onHunt, onChallenge }: SheetProps) {
  const { load, reload } = useLoad(publicId, () => arenaApi.profile(publicId));
  return (
    <Sheet label={K.title} onClose={onClose}>
      {load.state === "ready" ? <ProfileCard profile={load.value.profile} /> : <LoadNote load={load} reload={reload} />}
      <div className="sheet-buttons">
        {onChallenge ? (
          <button type="button" className="btn btn-primary" data-act="card-challenge" onClick={onChallenge}>
            {LADDER_UI.challenge}
          </button>
        ) : null}
        {onHunt && load.state === "ready" && load.value.profile.stigma > 0 ? (
          <button type="button" className="btn btn-primary" data-act="card-hunt" onClick={() => onHunt(load.value.profile)}>
            {DUEL_UI.hunt}
          </button>
        ) : null}
        <button type="button" className="btn" data-act="card-close" onClick={onClose}>
          {K.close}
        </button>
      </div>
    </Sheet>
  );
}
