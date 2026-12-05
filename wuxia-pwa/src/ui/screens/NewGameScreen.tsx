import { useState } from "react";
import { PROTAGONISTS, type Protagonist } from "../../engine";
import { Art } from "../components/Art";
import { ScreenHeader } from "../components/ScreenHeader";
import { gameActions, useGame } from "../store/useGame";
import { ONLINE_TEXT } from "../text/online";
import { PROTAGONIST_NAME } from "../text/thai";

const NAME_MAX = 16;
const PROBLEM_TEXT = {
  bad_name: ONLINE_TEXT.badName,
  not_open: ONLINE_TEXT.notOpen,
  unreachable: ONLINE_TEXT.unreachable,
  server: ONLINE_TEXT.server,
  bad_token: ONLINE_TEXT.badToken,
} as const;

/** The name as it will be sent: trimmed, and only worth sending when it has 1 to 16 characters. */
const cleanName = (raw: string): string => raw.trim();
const nameFits = (name: string): boolean => Array.from(name).length >= 1 && Array.from(name).length <= NAME_MAX;

export function NewGameScreen() {
  const slot = useGame((s) => s.slot);
  const [choice, setChoice] = useState<Protagonist | null>(null);
  const [asking, setAsking] = useState(false);
  const hasSave = slot.status === "ready" || slot.status === "unreadable";
  // An open account with no life yet: the same screen asks for a name and starts the life on the server.
  const online = useGame((s) => s.online.status === "need_life");
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<keyof typeof PROBLEM_TEXT | null>(null);
  const trimmed = cleanName(name);

  const begin = (overwrite: boolean) => {
    if (choice === null) return;
    void gameActions().startNew(choice, overwrite);
  };

  const beginOnline = async () => {
    if (choice === null || !nameFits(trimmed) || sending) return;
    setSending(true);
    setProblem(null);
    const result = await gameActions().startOnline(choice, trimmed);
    // On success the store moves to the game and this screen goes away.
    if (result !== "started") {
      setSending(false);
      setProblem(result);
    }
  };

  return (
    <main className="new-game">
      <ScreenHeader
        title="เลือกผู้เดินทาง"
        backLabel="กลับ"
        onBack={() => (online ? gameActions().leaveOnline() : gameActions().go("title"))}
      />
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

      {online ? (
        <div className="online-name">
          <label htmlFor="online-name-input">{ONLINE_TEXT.nameLabel}</label>
          <input
            id="online-name-input"
            type="text"
            value={name}
            maxLength={NAME_MAX}
            autoComplete="off"
            enterKeyHint="done"
            placeholder={ONLINE_TEXT.namePlaceholder}
            onChange={(e) => {
              setName(e.target.value);
              setProblem(null);
            }}
          />
          <small>{ONLINE_TEXT.nameHint}</small>
          <small>{ONLINE_TEXT.beginOnlineNote}</small>
          {problem ? (
            <p className="online-problem" role="alert">
              {PROBLEM_TEXT[problem]}
            </p>
          ) : null}
          {sending ? <small role="status">{ONLINE_TEXT.starting}</small> : null}
          <button
            type="button"
            className="btn btn-primary btn-big"
            aria-disabled={choice === null || !nameFits(trimmed) || sending}
            onClick={() => void beginOnline()}
          >
            {choice === null ? "เลือกผู้เดินทางก่อน" : !nameFits(trimmed) ? ONLINE_TEXT.nameFirst : ONLINE_TEXT.begin}
          </button>
        </div>
      ) : asking ? (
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
