import type { EventChoiceView } from "../../engine";
import { Art } from "../components/Art";
import { data } from "../store/instance";
import { CHANCE_BAND_NAME, CHECK_STAT_NAME, EVENT_UI as T, itemNameOf, reasonShort } from "../text/thai";
import { bandOf } from "./bands";
import { costLine } from "./tale";

interface Props {
  choice: EventChoiceView;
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
export function ChoiceButton({ choice, state, onPress }: Props) {
  const blocked = !choice.verdict.ok;
  const check = choice.check;
  const band = check ? bandOf(check.chance) : null;
  const lacking = !choice.verdict.ok && choice.verdict.reason.code === "cannot_pay" ? choice.verdict.reason.lacking : [];
  const lackNames = choice.cost
    .filter((p) => lackOf(choice, p) !== null)
    .map((p) => costLine(p, data).label)
    .join(" ");
  return (
    <button
      type="button"
      className={`ev-choice ev-kind-${choice.kind}${blocked ? " is-blocked" : ""}${state ? ` is-${state}` : ""}`}
      aria-disabled={blocked}
      data-choice={choice.index}
      data-kind={choice.kind}
      onClick={() => onPress(choice)}
    >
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
            return (
              <span key={i} className={`ev-cost${lack ? " is-lack" : ""}`} data-cost={p.kind}>
                {line.icon ? <Art path={line.icon} alt="" className="icon icon-22" /> : null}
                <span>
                  {p.kind === "item" ? itemNameOf(data, p.item) : line.label} {amount}
                </span>
                {lack ? <small>{T.have(lack.have)}</small> : null}
              </span>
            );
          })}
        </span>
      ) : null}
      {blocked ? (
        <span className="ev-why">
          {lacking.length > 0 ? T.lacking(lackNames) : !choice.verdict.ok ? reasonShort(choice.verdict.reason, { data }) : ""}
        </span>
      ) : null}
    </button>
  );
}
