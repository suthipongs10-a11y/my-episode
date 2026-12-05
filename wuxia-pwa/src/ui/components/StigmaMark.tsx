import { useMemo, useState } from "react";
import { findSectProfile, stigmaView, type GameState, type StigmaView } from "../../engine";
import { data } from "../store/instance";
import { gameActions } from "../store/useGame";
import { STIGMA_UI as S } from "../text/sectgear";
import { Panel } from "./Panel";
import { Sheet } from "./Sheet";

/** What the stigma costs the player now, one sentence each, read from the view (the engine's numbers, not ours). */
export function stigmaCosts(v: StigmaView): string[] {
  const names = v.hunters.map((id) => findSectProfile(data, id)?.name ?? "").filter((n) => n !== "");
  return [
    ...(v.markupPercent > 0 ? [S.market(v.markupPercent)] : []),
    S.nine,
    ...(names.length > 0 ? [S.hunters(names.join(" และ"))] : []),
    ...(v.outlaw ? [S.outlaw] : []),
  ];
}

function redeemLine(v: StigmaView): string {
  if (v.redeemDay !== null) return S.redeem(v.redeemDay);
  return v.floor > 0 ? S.floor(v.floor) : S.noRedeem;
}

/** The red seal: the word "บาป" on a stamp, so the mark never rests on colour alone. */
export function Seal({ n }: { n: number }) {
  return (
    <span className="stigma-seal" aria-hidden="true">
      <b>บาป</b>
      <i>{n}</i>
    </span>
  );
}

/** The mark on the character page, with its level and what it costs; nothing at all without a stigma. */
export function StigmaPanel({ game }: { game: GameState }) {
  const v = useMemo(() => stigmaView(game, data), [game]);
  if (v.stigma <= 0) return null;
  return (
    <Panel className="stigma-panel" label={S.title}>
      <div className="stigma-head" data-part="stigma">
        <Seal n={v.stigma} />
        <div>
          <h3 data-part="stigma-level">{S.level(v.stigma)}</h3>
          <small>{S.betrayals(v.betrayals)}</small>
        </div>
      </div>
      <p className="bt-note">{S.intro}</p>
      <h4>{S.costsTitle}</h4>
      <ul className="stigma-costs" data-part="stigma-costs">
        {stigmaCosts(v).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="bt-note" data-part="stigma-redeem">
        {redeemLine(v)}
      </p>
    </Panel>
  );
}

/** A small badge in the header area; it opens a sheet of the same costs. Nothing without a stigma. */
export function StigmaBadge({ game }: { game: GameState }) {
  const [open, setOpen] = useState(false);
  const v = useMemo(() => stigmaView(game, data), [game]);
  if (v.stigma <= 0) return null;
  return (
    <>
      <button type="button" className="status-chip is-stigma" data-part="stigma-badge" aria-label={S.badgeLabel(v.stigma)} onClick={() => setOpen(true)}>
        <span className="stigma-badge-text">{S.badge(v.stigma)}</span>
      </button>
      {open ? (
        <Sheet label={S.title} onClose={() => setOpen(false)}>
          <div className="stigma-sheet" data-part="stigma-sheet">
            <div className="stigma-head">
              <Seal n={v.stigma} />
              <h3 className="sheet-title">{S.level(v.stigma)}</h3>
            </div>
            <p className="sheet-body">{S.intro}</p>
            <ul className="stigma-costs">
              {stigmaCosts(v).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="sheet-body">{redeemLine(v)}</p>
            <div className="sheet-buttons">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setOpen(false);
                  gameActions().go("character");
                }}
              >
                {S.toCharacter}
              </button>
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                {S.close}
              </button>
            </div>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
