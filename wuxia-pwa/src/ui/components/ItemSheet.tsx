import { useState } from "react";
import { type BagEntry, buyable, canDo, EQUIP_SLOTS, type EquipSlot, type GameState, playerView, sellPrice, type step } from "../../engine";
import { data } from "../store/instance";
import { gameActions } from "../store/useGame";
import { BAG_TEXT as T, BAG_USE_TEXT as USE, EQUIP_SLOT_NAME, ITEM_KIND_NAME } from "../text/thai";
import { Art } from "./Art";
import { DiffTable, diffAfter } from "./Diff";
import { GEAR_TEXT, gearSpecialLine } from "../text/phase4";
import { ItemUses } from "./ItemUses";
import { Sheet } from "./Sheet";

interface ItemSheetProps {
  entry: BagEntry;
  game: GameState;
  onClose: () => void;
  /** Called after an action ran, so the bag can say what happened. */
  onDone: () => void;
}

// The detail of one thing in the bag, as a sheet. Equipment can be worn or taken
// off here. Wearing something over what is already in the slot shows the change
// in the numbers first and asks again.
export function ItemSheet({ entry, game, onClose, onDone }: ItemSheetProps) {
  const [confirming, setConfirming] = useState(false);
  const item = entry.item;
  if (!item) return null;

  const slot: EquipSlot | null = (EQUIP_SLOTS as readonly string[]).includes(item.kind) ? (item.kind as EquipSlot) : null;
  const view = playerView(game, data);
  const occupant = slot !== null && entry.worn === null ? view.equipment[slot] : null;
  // P4-01: a story item has a price but no shop buys it.
  const market = buyable(item) ? sellPrice(item) : null;

  const run = (action: Parameters<typeof step>[2]) => {
    if (gameActions().perform(action)) {
      onDone();
      onClose();
    } else {
      onDone();
    }
  };

  // A pill that heals, restores qi or cures can be taken here; the engine says whether it would do anything.
  // P4-02: so can a miscellaneous item with a use (a spirit stone, a skill manual).
  const usable = item.kind === "pill" || (item.kind === "misc" && item.use !== undefined);
  const take = usable ? canDo(game, data, { type: "use_item", item: item.id }) : null;
  const canTake = take !== null && (take.ok || take.reason.code === "no_effect");

  const wearRows = slot !== null && entry.worn === null ? diffAfter(game, { type: "equip", item: item.id }) : null;
  const offRows = slot !== null && entry.worn !== null ? diffAfter(game, { type: "unequip", slot }) : null;

  if (confirming && occupant && wearRows) {
    return (
      <Sheet label={T.wearInstead(occupant.name)} onClose={() => setConfirming(false)}>
        <h3 className="sheet-title">{T.wearInstead(occupant.name)}</h3>
        <p className="sheet-body">
          {item.name} · {T.slotLabel(EQUIP_SLOT_NAME[slot as EquipSlot])}
        </p>
        <DiffTable rows={wearRows} title={T.ifWornInstead(occupant.name)} />
        {gearSpecialLine(slot !== null && "special" in item ? item.special : undefined) ? (
          <p className="sheet-body craft-special">
            <strong>{GEAR_TEXT.special}</strong> {gearSpecialLine("special" in item ? item.special : undefined)}
          </p>
        ) : null}
        <div className="sheet-buttons">
          <button type="button" className="btn btn-primary" onClick={() => run({ type: "equip", item: item.id })}>
            {T.confirmWear}
          </button>
          <button type="button" className="btn" onClick={() => setConfirming(false)}>
            {T.cancel}
          </button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet label={item.name} onClose={onClose}>
      <div className="item-head">
        <Art path={item.art} alt="" className="item-art" />
        <div className="item-title">
          <h3>{item.name}</h3>
          <div className="bag-tags">
            <span className="tag">{ITEM_KIND_NAME[item.kind]}</span>
            {entry.worn ? <span className="tag tag-worn">{T.wornIn(EQUIP_SLOT_NAME[entry.worn])}</span> : null}
          </div>
          <small>{T.held(entry.qty)}</small>
        </div>
      </div>
      {"desc" in item ? <p className="sheet-body">{item.desc}</p> : null}
      <ItemUses game={game} item={item} price={market} />

      {wearRows ? <DiffTable rows={wearRows} title={T.ifWorn} /> : null}
      {offRows ? <DiffTable rows={offRows} title={T.ifTakenOff} /> : null}

      <div className="sheet-buttons">
        {canTake ? (
          <button
            type="button"
            className="btn btn-primary"
            aria-disabled={take !== null && !take.ok}
            onClick={() => run({ type: "use_item", item: item.id })}
          >
            <span>{USE.use}</span>
            {take !== null && !take.ok ? <small>{USE.noEffect}</small> : null}
          </button>
        ) : null}
        {slot !== null && entry.worn === null ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => (occupant ? setConfirming(true) : run({ type: "equip", item: item.id }))}
          >
            {occupant ? T.wearInstead(occupant.name) : T.wear}
          </button>
        ) : null}
        {slot !== null && entry.worn !== null ? (
          <button type="button" className="btn btn-primary" onClick={() => run({ type: "unequip", slot })}>
            {T.takeOff}
          </button>
        ) : null}
        <button type="button" className="btn" onClick={onClose}>
          {T.close}
        </button>
      </div>
    </Sheet>
  );
}
