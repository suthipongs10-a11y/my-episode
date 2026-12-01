import type { EventChoiceView } from "../../engine";
import { Art } from "../components/Art";
import { data } from "../store/instance";
import { CHANCE_BAND_NAME, CHECK_STAT_NAME, EVENT_UI as T, itemNameOf, lackShort, specialLine } from "../text/thai";
import { bandOf } from "./bands";
import { costLine } from "./tale";

/** What the player has now that a price may be taken from, read from the engine's views by the screen. */
export interface Purse {
  hp: number;
  maxHp: number;
  /** Time slots left today. */
  slotsLeft: number;
}

interface Props {
  choice: EventChoiceView;
  /** The event the choice belongs to; the data says why a special one is open. */
  eventId: string;
  purse: Purse;
  state?: "chosen" | "fading";
  onPress: (choice: EventChoiceView) => void;
}

/** Which part of a cost the player is short of, from the engine's verdict. */
function lackOf(choice: EventChoiceView, part: EventChoiceView["cost"][number]) {
  const v = choice.verdict;
  if (v.ok || v.reason.code !== "cannot_pay") return null;
  return (
    v.reason.lacking.find((l) => l.kind === part.kind && (l.kind !== "item" || (part.kind === "item" && l.item === part.item))) ?? null
  );
}

/** One choice of an event: its words, and on one line what it asks (a check, a price) or why it cannot be taken. */
export function ChoiceButton({ choice, eventId, purse, state, onPress }: Props) {
  const blocked = !choice.verdict.ok;
  const check = choice.check;
  const band = check ? bandOf(check.chance) : null;
  const lacking = !choice.verdict.ok && choice.verdict.reason.code === "cannot_pay" ? choice.verdict.reason.lacking : [];
  const why = lacking.map((l) => lackShort(l, { data })).join(" · ");
  const requires = choice.special ? data.events.find((e) => e.id === eventId)?.choices[choice.index]?.requires : undefined;
  return (
    <button
      type="button"
      className={`ev-choice ev-kind-${choice.kind}${blocked ? " is-blocked" : ""}${choice.special ? " is-special" : ""}${state ? ` is-${state}` : ""}`}
      aria-disabled={blocked}
      data-choice={choice.index}
      data-kind={choice.kind}
      data-special={choice.special ? "1" : undefined}
      onClick={() => onPress(choice)}
    >
      {choice.special ? (
        <span className="ev-special" data-part="special">
          <Art path="icon/ui_special_choice.webp" alt="" className="ev-seal" />
          <span className="ev-special-tag">{T.special}</span>
          <span className="ev-special-line">{specialLine(requires, { data })}</span>
        </span>
      ) : null}
      <span className="ev-choice-label">{choice.label}</span>
      {check && band ? (
        <span className="ev-meta ev-meta-check">
          <Art path={check.stat === "fame" ? "icon/res_fame.webp" : `icon/stat_${check.stat}.webp`} alt="" className="icon icon-22" />
          <span className="ev-stat">{T.checkOf(CHECK_STAT_NAME[check.stat], check.value)}</span>
          <span className={`ev-chance band-${band}`}>
            <strong data-chance={check.chance}>{T.odds(check.chance)}</strong>
            <em>{CHANCE_BAND_NAME[band]}</em>
          </span>
        </span>
      ) : null}
      {choice.kind === "cost" ? (
        <span className="ev-meta ev-meta-cost">
          <span className="ev-tag">{T.costTag}</span>
          {choice.cost.map((p, i) => {
            const line = costLine(p, data);
            const lack = lackOf(choice, p);
            const amount = p.kind === "item" ? p.qty : p.kind === "time" ? T.slots(p.amount) : p.amount;
            // The blood a price is taken from is always told; the other prices only when they cannot be met.
            const own = p.kind === "hp" ? T.hpOwn(purse.hp, purse.maxHp) : lack ? (p.kind === "time" ? T.timeLeft(purse.slotsLeft) : T.have(lack.have)) : null;
            return (
              <span key={i} className={`ev-cost${lack ? " is-lack" : ""}`} data-cost={p.kind}>
                {line.icon ? <Art path={line.icon} alt="" className="icon icon-22" /> : null}
                <span>
                  {p.kind === "item" ? itemNameOf(data, p.item) : line.label} {amount}
                </span>
                {own ? <small>{own}</small> : null}
              </span>
            );
          })}
        </span>
      ) : null}
      {blocked ? <span className="ev-why">{why || ""}</span> : null}
    </button>
  );
}
