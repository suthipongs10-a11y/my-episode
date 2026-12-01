import { useMemo, useState } from "react";
import { bagView } from "../../engine";
import { Art } from "../components/Art";
import { ItemSheet } from "../components/ItemSheet";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import type { Narration } from "../store/gameStore";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { BAG_TEXT as T, EQUIP_SLOT_NAME, ITEM_KIND_NAME } from "../text/thai";

// The bag, also what the house's storage button opens. Touching a thing opens
// its detail; equipment is worn and taken off from there.
export function BagScreen() {
  const game = useGame((s) => s.game);
  const bag = useMemo(() => (game ? bagView(game, data) : null), [game]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState<Narration | null>(null);
  if (!game || !bag) return null;
  const open = bag.entries.find((e) => e.id === openId) ?? null;

  return (
    <div className="info-screen">
      <ScreenHeader title={T.title} backLabel="กลับ" onBack={() => gameActions().go("play")} />
      <p className="bag-count">
        ถืออยู่ <strong>{bag.used}</strong> จาก {bag.capacity} ชนิด
      </p>

      {note ? (
        <Panel className={`narration narration-${note.tone} bag-note`} label="ผลล่าสุด" live>
          {note.lines.map((line, i) => (
            <p key={`${i}-${line}`}>{line}</p>
          ))}
        </Panel>
      ) : null}

      {bag.entries.length === 0 ? (
        <Panel>
          <p className="empty-note">สัมภาระของเจ้าว่างเปล่า</p>
        </Panel>
      ) : (
        <>
          <p className="bag-hint">{T.tapHint}</p>
          <ul className="bag-list">
            {bag.entries.map((entry) => (
              <li key={entry.id}>
                <button type="button" className="panel bag-item bag-tap" onClick={() => setOpenId(entry.id)}>
                  {entry.item ? <Art path={entry.item.art} alt="" className="icon icon-48" /> : <i className="icon icon-48" />}
                  <span className="bag-text">
                    <span className="bag-line">
                      <strong>{entry.item?.name ?? "ของที่ไม่รู้จัก"}</strong>
                      <span className="bag-qty">× {entry.qty}</span>
                    </span>
                    <span className="bag-tags">
                      {entry.item ? <span className="tag">{ITEM_KIND_NAME[entry.item.kind]}</span> : null}
                      {entry.worn ? <span className="tag tag-worn">สวมอยู่ · {EQUIP_SLOT_NAME[entry.worn]}</span> : null}
                    </span>
                    {entry.item && "desc" in entry.item ? <span className="bag-desc">{entry.item.desc}</span> : null}
                  </span>
                  <span className="bag-chevron" aria-hidden="true">
                    ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {open ? (
        <ItemSheet
          key={open.id}
          entry={open}
          game={game}
          onClose={() => setOpenId(null)}
          onDone={() => setNote(gameActions().narration)}
        />
      ) : null}
    </div>
  );
}
