import { useState } from "react";
import { PROTAGONISTS, type Protagonist } from "../../engine";
import { Art } from "../components/Art";
import { ScreenHeader } from "../components/ScreenHeader";
import { gameActions, useGame } from "../store/useGame";
import { PROTAGONIST_NAME } from "../text/thai";

export function NewGameScreen() {
  const slot = useGame((s) => s.slot);
  const [choice, setChoice] = useState<Protagonist | null>(null);
  const [asking, setAsking] = useState(false);
  const hasSave = slot.status === "ready" || slot.status === "unreadable";

  const begin = (overwrite: boolean) => {
    if (choice === null) return;
    void gameActions().startNew(choice, overwrite);
  };

  return (
    <main className="new-game">
      <ScreenHeader title="เลือกผู้เดินทาง" backLabel="กลับ" onBack={() => gameActions().go("title")} />
      <div className="choice-grid" role="radiogroup" aria-label="ผู้เดินทาง">
        {PROTAGONISTS.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={choice === id}
            className={`choice-card${choice === id ? " is-chosen" : ""}`}
            onClick={() => {
              setChoice(id);
              setAsking(false);
            }}
          >
            <Art path={`char/${id}.webp`} alt="" />
            <span>{PROTAGONIST_NAME[id]}</span>
          </button>
        ))}
      </div>

      {asking ? (
        <div className="confirm" role="alertdialog" aria-label="ยืนยันเริ่มเกมใหม่">
          <p>เซฟเดิมจะถูกเขียนทับและกู้คืนไม่ได้ เจ้าแน่ใจหรือ</p>
          <button type="button" className="btn btn-primary btn-big" onClick={() => begin(true)}>
            เขียนทับ แล้วเริ่มใหม่
          </button>
          <button type="button" className="btn btn-big" onClick={() => setAsking(false)}>
            ยังก่อน
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-primary btn-big"
          aria-disabled={choice === null}
          onClick={() => {
            if (choice === null) return;
            if (hasSave) setAsking(true);
            else begin(false);
          }}
        >
          {choice === null ? "เลือกผู้เดินทางก่อน" : "ก้าวสู่เส้นทางยุทธภพ"}
        </button>
      )}
    </main>
  );
}
