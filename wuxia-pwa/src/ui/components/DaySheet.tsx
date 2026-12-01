import { useGame, gameActions } from "../store/useGame";
import { DAY_SHEET_TEXT } from "../text/thai";
import { Art } from "./Art";

// The full-screen card between two days. One big button: touching anywhere
// goes on at once, and nothing makes the player wait.
export function DaySheet() {
  const sheet = useGame((s) => s.daySheet);
  if (!sheet) return null;
  const T = DAY_SHEET_TEXT;
  return (
    <button type="button" className="day-sheet" onClick={() => gameActions().dismissDaySheet()} autoFocus>
      <Art path="icon/time_dawn.webp" alt="" className="day-sheet-icon" />
      <span className="day-sheet-heading">{T.heading(sheet.day)}</span>
      <span className="day-sheet-sub">{T.sub}</span>
      <span className="day-sheet-summary">
        <span className="day-sheet-summary-title">{T.summaryTitle}</span>
        {sheet.coinsChange === null || sheet.qiGained === null ? (
          <span className="day-sheet-line">{T.unknown}</span>
        ) : (
          <>
            <span className="day-sheet-line" data-kind="coins">
              <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-28" />
              <span>{T.coins(sheet.coinsChange)}</span>
            </span>
            <span className="day-sheet-line" data-kind="qi">
              <Art path="icon/stat_qi.webp" alt="" className="icon icon-28" />
              <span>{T.qi(sheet.qiGained)}</span>
            </span>
          </>
        )}
      </span>
      <span className="day-sheet-tap">{T.tap}</span>
    </button>
  );
}
