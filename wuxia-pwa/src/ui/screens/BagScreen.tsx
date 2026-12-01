import { useMemo } from "react";
import { bagView } from "../../engine";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { EQUIP_SLOT_NAME, ITEM_KIND_NAME } from "../text/thai";

// Read-only in this phase: wearing, taking off and selling are P1-03.
export function BagScreen() {
  const game = useGame((s) => s.game);
  const bag = useMemo(() => (game ? bagView(game, data) : null), [game]);
  if (!bag) return null;

  return (
    <div className="info-screen">
      <ScreenHeader title="สัมภาระ" backLabel="กลับ" onBack={() => gameActions().go("play")} />
      <p className="bag-count">
        ถืออยู่ <strong>{bag.used}</strong> จาก {bag.capacity} ชนิด
      </p>

      {bag.entries.length === 0 ? (
        <Panel>
          <p className="empty-note">สัมภาระของเจ้าว่างเปล่า</p>
        </Panel>
      ) : (
        <ul className="bag-list">
          {bag.entries.map((entry) => (
            <li key={entry.id}>
              <Panel className="bag-item">
                {entry.item ? <Art path={entry.item.art} alt="" className="icon icon-48" /> : <i className="icon icon-48" />}
                <div className="bag-text">
                  <div className="bag-line">
                    <strong>{entry.item?.name ?? "ของที่ไม่รู้จัก"}</strong>
                    <span className="bag-qty">× {entry.qty}</span>
                  </div>
                  <div className="bag-tags">
                    {entry.item ? <span className="tag">{ITEM_KIND_NAME[entry.item.kind]}</span> : null}
                    {entry.worn ? <span className="tag tag-worn">สวมอยู่ · {EQUIP_SLOT_NAME[entry.worn]}</span> : null}
                  </div>
                  {entry.item && "desc" in entry.item ? <p className="bag-desc">{entry.item.desc}</p> : null}
                </div>
              </Panel>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
