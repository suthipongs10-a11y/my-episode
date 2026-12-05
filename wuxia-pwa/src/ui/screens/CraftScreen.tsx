import { useMemo, useState } from "react";
import { craftView, type CraftOffer, playerView } from "../../engine";
import { ActBanner } from "../components/ActBanner";
import { Art } from "../components/Art";
import { heroSceneArt } from "../layout/sceneArt";
import { DiffTable, diffAfter } from "../components/Diff";
import { NoteBox, Purse, useNote, VerdictButton } from "../components/Parts";
import { Panel } from "../components/Panel";
import { Sheet } from "../components/Sheet";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { ACT_CAPTION, CRAFT_UI as T, GEAR_TEXT, gearSpecialLine } from "../text/phase4";
import { EQUIP_SLOT_NAME, itemNameOf } from "../text/thai";

type StatKey = keyof typeof T.stat;
const FIRST = ["maxHp", "maxCastingQi", "atk", "def", "spd"] as const;
const CORE = ["body", "qi", "mind", "wit", "luck"] as const;

/** The changes wearing the piece would make against the piece in its slot, exactly as the engine's view gives them. */
function changesOf(o: CraftOffer): { key: StatKey; delta: number }[] {
  const out: { key: StatKey; delta: number }[] = [];
  for (const k of FIRST) if (o.change[k] !== 0) out.push({ key: k, delta: o.change[k] });
  for (const k of CORE) {
    const d = o.change.bonus[k] ?? 0;
    if (d !== 0) out.push({ key: k, delta: d });
  }
  return out;
}

function OfferCard({ o, onMake }: { o: CraftOffer; onMake: (o: CraftOffer) => void }) {
  const changes = changesOf(o);
  const special = gearSpecialLine(o.special);
  const wornSpecial = gearSpecialLine(o.wornSpecial);
  const loses = wornSpecial !== "" && wornSpecial !== special;
  return (
    <Panel className="trade-row craft-card" label={o.item.name}>
      <div className="trade-head">
        <Art path={o.item.art} alt="" className="icon icon-48" />
        <div className="trade-text">
          <strong>{o.item.name}</strong>
          <small>
            <span className="tag">{T.slot(EQUIP_SLOT_NAME[o.slot])}</span> {o.item.desc}
          </small>
          {special ? (
            <small className="craft-special" data-part="special">
              <strong>{GEAR_TEXT.special}</strong> {special}
            </small>
          ) : null}
        </div>
      </div>

      <ul className="furnace-ings" aria-label={T.materials} data-part="materials">
        {o.materials.map((m) => (
          <li key={m.item} className={m.have >= m.qty ? "is-ok" : "is-lack"} data-item={m.item}>
            <Art path={data.items.find((i) => i.id === m.item)?.art ?? ""} alt="" className="icon icon-28" />
            <span className="furnace-ing-name">{itemNameOf(data, m.item)}</span>
            <strong>{T.materialLine(m.qty, m.have)}</strong>
          </li>
        ))}
      </ul>

      <div className="craft-compare" data-part="compare">
        <p className="craft-vs">{o.worn === null ? T.vsEmpty : T.vsWorn(itemNameOf(data, o.worn))}</p>
        {changes.length === 0 ? (
          <p className="craft-same">{T.noChange}</p>
        ) : (
          <ul className="craft-changes">
            {changes.map((c) => (
              <li key={c.key} className={c.delta > 0 ? "is-up" : "is-down"} data-stat={c.key} data-delta={c.delta}>
                <span>{T.stat[c.key]}</span>
                <strong>{c.delta > 0 ? `+${c.delta}` : c.delta}</strong>
              </li>
            ))}
          </ul>
        )}
        {loses ? <p className="craft-loses">{GEAR_TEXT.wornLoses(wornSpecial)}</p> : null}
      </div>
      {o.have > 0 ? <p className="recipe-line">{T.owned(o.have)}</p> : null}

      <div className="trade-foot">
        <span className="trade-price">
          <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-22" />
          <strong>{T.labor(o.labor)}</strong>
        </span>
        <VerdictButton verdict={o.verdict} label={T.make} tag={`craft-${o.item.id}`} onPress={() => onMake(o)} />
      </div>
    </Panel>
  );
}

/** The market's craftsman (P4-04): each piece he makes, what it takes and how it compares with what is worn. */
export function CraftScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? craftView(game, data) : null), [game]);
  const { note, say } = useNote(T.hint);
  const [made, setMade] = useState<string | null>(null);
  if (!game || !view) return null;

  const make = (o: CraftOffer) => {
    const store = gameActions();
    if (!o.verdict.ok) store.refuse(o.verdict.reason);
    else if (store.perform({ type: "craft", item: o.item.id })) setMade(o.item.id);
    say();
  };

  const item = made === null ? null : (data.items.find((i) => i.id === made) ?? null);
  const slot = item && (item.kind === "weapon" || item.kind === "armor" || item.kind === "accessory") ? item.kind : null;
  const occupant = slot === null ? null : playerView(game, data).equipment[slot];
  const rows = made === null ? null : diffAfter(game, { type: "equip", item: made });
  const wearNow = () => {
    if (made !== null) gameActions().perform({ type: "equip", item: made });
    setMade(null);
    say();
  };

  return (
    <div className="info-screen market craft-screen">
      <div className="screen-header market-header">
        <h2>{T.title}</h2>
        <Purse coins={game.coins} />
        <button type="button" className="btn btn-small" onClick={() => gameActions().go("play")}>
          กลับ
        </button>
      </div>
      <ActBanner art={heroSceneArt("craft", playerView(game, data))} caption={ACT_CAPTION.craft} part="craft-art" />
      {note ? <NoteBox note={note} /> : null}
      {view.offers.length === 0 ? <p className="empty-note">{T.empty}</p> : null}
      <ul className="bag-list">
        {view.offers.map((o) => (
          <li key={o.item.id}>
            <OfferCard o={o} onMake={make} />
          </li>
        ))}
      </ul>

      {item && rows ? (
        <Sheet label={T.doneTitle(item.name)} onClose={() => setMade(null)}>
          <h3 className="sheet-title">{T.doneTitle(item.name)}</h3>
          <p className="sheet-body">{T.doneAsk}</p>
          <DiffTable rows={rows} title={occupant ? T.wearNowReplace(occupant.name) : T.wearNow} />
          {item.kind === "weapon" || item.kind === "armor" || item.kind === "accessory" ? (
            gearSpecialLine(item.special) ? (
              <p className="sheet-body craft-special" data-part="special">
                <strong>{GEAR_TEXT.special}</strong> {gearSpecialLine(item.special)}
              </p>
            ) : null
          ) : null}
          <div className="sheet-buttons">
            <button type="button" className="btn btn-primary" data-act="wear-now" onClick={wearNow}>
              {occupant ? T.wearNowReplace(occupant.name) : T.wearNow}
            </button>
            <button type="button" className="btn" data-act="keep" onClick={() => setMade(null)}>
              {T.keep}
            </button>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
