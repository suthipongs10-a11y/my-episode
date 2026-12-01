import { type PlaceAction } from "../../engine";
import { data } from "../store/instance";
import { reasonShort, SLOT_USE_TEXT } from "../text/thai";

interface ActionButtonProps {
  action: PlaceAction;
  onPress: (action: PlaceAction) => void;
}

// One button of the place. What it says on the right comes from the engine's
// verdict: why it cannot be done now, or that it takes time.
export function ActionButton({ action, onPress }: ActionButtonProps) {
  const { status } = action;
  const blocked = !status.ok;
  let note = "";
  if (!status.ok) note = reasonShort(status.reason, { data });
  else if (action.kind === "panel") note = "เปิดดู ›";
  else if (action.kind === "screen") note = action.slots > 0 ? `${SLOT_USE_TEXT(action.slots)} ›` : "เปิดดู ›";
  else if (action.slots > 0) note = SLOT_USE_TEXT(action.slots);
  return (
    <button
      type="button"
      className={`btn action-button${blocked ? " is-blocked" : ""}`}
      // Not `disabled`: a dimmed button can still be pressed to be told why.
      aria-disabled={blocked}
      onClick={() => onPress(action)}
    >
      <span className="action-label">{action.label}</span>
      {note ? <span className="action-note">{note}</span> : null}
    </button>
  );
}
