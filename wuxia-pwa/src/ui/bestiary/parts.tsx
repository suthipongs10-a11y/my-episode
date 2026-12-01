// The parts of a bestiary page, shared by the page itself and by the news panel
// (which shows what a purchase just opened). Each one draws a MonsterCard as the
// engine filtered it: a field the card does not have is a sealed box, never a
// blank and never a guess. Nothing here reads the monster data.
import type { JSX } from "react";
import type { MonsterCard } from "../../engine";
import { Art } from "../components/Art";
import { data } from "../store/instance";
import { BESTIARY_TEXT as T, ELEMENT_NAME, itemNameOf, knowledgeName, TIER_TAG } from "../text/thai";
import { ELEMENT_ICON } from "../battle/fx";

/** Which level of knowledge opens each section; the engine's KNOWLEDGE.reveal is 1, 2, 3, 3. */
export type SectionId = "basics" | "moves" | "secrets" | "drops";
export const SECTION_LEVEL: Readonly<Record<SectionId, number>> = { basics: 1, moves: 2, secrets: 3, drops: 3 };
export const SECTION_ORDER: readonly SectionId[] = ["basics", "moves", "secrets", "drops"];

const itemArt = (id: string): string | null => data.items.find((i) => i.id === id)?.art ?? null;

/** Three ticks that fill as knowledge grows, and the name of the step reached. */
export function KnowledgeBar({ level, showName = true }: { level: number; showName?: boolean }) {
  return (
    <div className="kb" role="img" aria-label={T.barLabel(level)}>
      <span className="kb-ticks" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <i key={n} className={`kb-tick${level >= n ? " is-on" : ""}`} />
        ))}
      </span>
      {showName ? <span className="kb-name" aria-hidden="true">{knowledgeName(level)}</span> : null}
    </div>
  );
}

export function ElementChip({ element }: { element: NonNullable<MonsterCard["element"]> }) {
  const name = T.element(ELEMENT_NAME[element]);
  return (
    <span className="bz-element" title={name}>
      <Art path={ELEMENT_ICON[element]} alt="" className="bz-element-img" />
      <span>{name}</span>
    </span>
  );
}

export function TierTag({ tier }: { tier: MonsterCard["tier"] }) {
  const tag = TIER_TAG[tier];
  return <span className="bz-tier">{tag ?? T.normalTier}</span>;
}

/** A section the player has not opened yet: it says what is inside and what opens it, and its content is ???. */
function Sealed({ id }: { id: SectionId }) {
  return (
    <section className="bz-box is-sealed" aria-label={T[id]} data-section={id} data-open="0">
      <h4>
        <Art path="icon/ui_lock.webp" alt="" className="icon icon-22" />
        <span>{T[id]}</span>
      </h4>
      <p className="bz-sealed-what">{T.sealed(T.sealedWhat[id], SECTION_LEVEL[id])}</p>
      <p className="bz-unknown" aria-label="ยังไม่รู้">
        {T.unknown}
      </p>
    </section>
  );
}

function Basics({ card }: { card: MonsterCard }) {
  return (
    <section className="bz-box" aria-label={T.basics} data-section="basics" data-open="1">
      <h4>{T.basics}</h4>
      <div className="bz-row">
        {card.element ? <ElementChip element={card.element} /> : null}
        <strong className="bz-hp">{T.hp(card.hp ?? 0)}</strong>
      </div>
      <p className="bz-label">{T.traits}</p>
      {card.traits && card.traits.length > 0 ? (
        <ul className="bz-list">
          {card.traits.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      ) : (
        <p className="bz-none">-</p>
      )}
    </section>
  );
}

function Moves({ card }: { card: MonsterCard }) {
  const skills = card.skills ?? [];
  const ultimates = card.ultimates ?? [];
  return (
    <section className="bz-box" aria-label={T.moves} data-section="moves" data-open="1">
      <h4>{T.moves}</h4>
      <p className="bz-label">{T.skills}</p>
      {skills.length === 0 ? (
        <p className="bz-none">{T.noSkills}</p>
      ) : (
        <ul className="bz-list">
          {skills.map((s) => (
            <li key={s.id}>
              <strong>{s.name}</strong>
              {s.note ? <small>{s.note}</small> : null}
            </li>
          ))}
        </ul>
      )}
      <p className="bz-label">{T.ultimates}</p>
      {ultimates.length === 0 ? (
        <p className="bz-none">{T.noUltimates}</p>
      ) : (
        <ul className="bz-list bz-ultimates">
          {ultimates.map((u) => (
            <li key={u.id}>
              <strong>{u.name}</strong>
              <small className="bz-trigger">{T.trigger(u.trigger)}</small>
              <span className={`bz-interrupt ${u.interruptible ? "is-yes" : "is-no"}`} data-interruptible={u.interruptible ? "1" : "0"}>
                <b>{u.interruptible ? T.canInterrupt : T.cannotInterrupt}</b>
                <small>{u.interruptible ? T.interruptHow : T.interruptNever}</small>
              </span>
              <small>
                {T.hits(u.hits)}
                {u.mult === null ? ` · ${T.multNone}` : ` · ${T.multEach(u.mult)}`}
              </small>
              {u.note ? <small>{u.note}</small> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Secrets({ card }: { card: MonsterCard }) {
  return (
    <section className="bz-box" aria-label={T.secrets} data-section="secrets" data-open="1">
      <h4>{T.secrets}</h4>
      <p className="bz-label">{T.weakness}</p>
      <p className="bz-weakness">{card.hiddenWeakness}</p>
    </section>
  );
}

function Drops({ card }: { card: MonsterCard }) {
  const drops = card.drops ?? [];
  return (
    <section className="bz-box" aria-label={T.drops} data-section="drops" data-open="1">
      <h4>{T.drops}</h4>
      {drops.length === 0 ? (
        <p className="bz-none">{T.dropsNone}</p>
      ) : (
        <ul className="bz-drops">
          {drops.map((d) => (
            <li key={d.item} className="bz-drop">
              {itemArt(d.item) ? <Art path={itemArt(d.item) ?? ""} alt="" className="icon icon-32" /> : <i className="icon icon-32" />}
              <span className="bz-drop-name">{itemNameOf(data, d.item)}</span>
              <span className="bz-drop-note">{T.dropsNote(d.qty, d.chance)}</span>
            </li>
          ))}
        </ul>
      )}
      {card.coins ? (
        <p className="bz-coins">
          <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-22" />
          <span>{T.coins(card.coins.min, card.coins.max)}</span>
        </p>
      ) : null}
    </section>
  );
}

/** Whether the card has the fields a section shows (the engine drops the fields of a level not reached). */
const OPEN: Readonly<Record<SectionId, (c: MonsterCard) => boolean>> = {
  basics: (c) => c.hp !== undefined,
  moves: (c) => c.skills !== undefined,
  secrets: (c) => c.hiddenWeakness !== undefined,
  drops: (c) => c.drops !== undefined,
};

const BODY: Readonly<Record<SectionId, (p: { card: MonsterCard }) => JSX.Element>> = {
  basics: Basics,
  moves: Moves,
  secrets: Secrets,
  drops: Drops,
};

/** The four sections in the order they open: open ones with their content, the rest sealed. `only` limits which are drawn. */
export function CardSections({ card, only }: { card: MonsterCard; only?: readonly SectionId[] }) {
  return (
    <>
      {SECTION_ORDER.filter((id) => !only || only.includes(id)).map((id) => {
        const Body = BODY[id];
        return OPEN[id](card) ? <Body key={id} card={card} /> : <Sealed key={id} id={id} />;
      })}
    </>
  );
}
