import { useEffect } from "react";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { monsterNameOf, NEWS_TEXT as T } from "../text/thai";
import "../styles/bestiary.css";

const SHOW_MS = 4500;

// A short strip under the status bar when knowledge of an opponent goes up
// outside a fight (news bought, hunter's notes read). It goes by itself, or on
// a touch. The store sets it; nothing here decides what was learned.
export function KnowledgeToast() {
  const toast = useGame((s) => s.toast);
  const seq = toast?.seq ?? 0;
  useEffect(() => {
    if (seq === 0) return undefined;
    const t = setTimeout(() => gameActions().dismissToast(), SHOW_MS);
    return () => clearTimeout(t);
  }, [seq]);
  if (!toast) return null;
  const last = toast.items[toast.items.length - 1];
  if (!last) return null;
  return (
    <div className="toast-layer" role="status">
      <button type="button" className="toast" onClick={() => gameActions().dismissToast()}>
        {T.toast(monsterNameOf(data, last.monster), last.level)}
      </button>
    </div>
  );
}
