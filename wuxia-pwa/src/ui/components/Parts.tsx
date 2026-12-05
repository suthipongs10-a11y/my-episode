// Small parts the phase-4 screens share: the purse, the last-result box, a button that
// tells why it cannot be pressed, and the line that names the engine's verdict.
import { useState } from "react";
import { type PlayerSkill, type Verdict, worldWords } from "../../engine";
import type { Narration } from "../store/gameStore";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { reasonSentence, reasonShort } from "../text/thai";
import { Art } from "./Art";
import { Panel } from "./Panel";

export function Purse({ coins }: { coins: number }) {
  return (
    <span className="market-purse" role="status" aria-label={`อีแปะของเจ้า ${coins}`}>
      <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-28" />
      <strong>{coins}</strong>
    </span>
  );
}

export function NoteBox({ note }: { note: Narration }) {
  return (
    <Panel className={`narration narration-${note.tone} market-note`} label="ผลล่าสุด" live>
      {note.lines.map((line, i) => (
        <p key={`${i}-${line}`}>{line}</p>
      ))}
    </Panel>
  );
}

/** The last narration of the store, kept in the screen so it shows what the screen's own buttons just did. */
export function useNote(initial: string | null): { note: Narration | null; say: () => void } {
  const [note, setNote] = useState<Narration | null>(initial ? { tone: "info", lines: [initial] } : null);
  const say = () => {
    const n = gameActions().narration;
    if (n) setNote(n);
  };
  return { note, say };
}

/** Does `go` when the engine's verdict allows it; otherwise the store tells why, and nothing changes. */
export function guarded(verdict: Verdict, go: () => void): void {
  if (verdict.ok) go();
  else gameActions().refuse(verdict.reason);
}

export function Why({ verdict }: { verdict: Verdict }) {
  // ON-02: a sentence that names the player's own city or sect says the right one.
  const game = useGame((s) => s.game);
  if (verdict.ok) return null;
  return <p className="trade-why">{reasonSentence(verdict.reason, { data, world: game ? worldWords(game, data) : null })}</p>;
}

/** A primary button the engine may refuse: it stays pressable and says why, in short, inside itself. */
export function VerdictButton({
  verdict,
  label,
  onPress,
  tag,
  className,
  note,
}: {
  verdict: Verdict;
  label: string;
  onPress: () => void;
  tag?: string;
  className?: string;
  /** Shown under the label when the action is allowed (the time it takes). */
  note?: string | null;
}) {
  return (
    <button
      type="button"
      className={`btn btn-primary trade-button verdict-btn${verdict.ok ? "" : " is-blocked"}${className ? ` ${className}` : ""}`}
      aria-disabled={!verdict.ok}
      data-act={tag}
      onClick={onPress}
    >
      <span>{label}</span>
      {!verdict.ok ? <small>{reasonShort(verdict.reason, { data })}</small> : note ? <small>{note}</small> : null}
    </button>
  );
}

/** The picture and the one-line description of an item, from the data. */
export function itemInfo(id: string): { art: string; desc: string; name: string } {
  const item = data.items.find((i) => i.id === id);
  return { art: item?.art ?? "", desc: item && "desc" in item ? item.desc : "", name: item?.name ?? "" };
}

/** A skill of the player's, from the data (a monster's move is never one). */
export function playerSkill(id: string): PlayerSkill | undefined {
  return data.skills.find((s): s is PlayerSkill => s.id === id && s.owner === "player");
}
