import { playerView } from "../../engine";
import { Art } from "../components/Art";
import { GAME_TITLE } from "../gameTitle";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { EntryPanel } from "../online/EntryPanel";
import { ONLINE_TEXT } from "../text/online";
import { SAVE_PROBLEM_TEXT } from "../text/thai";

export function TitleScreen() {
  const slot = useGame((s) => s.slot);
  const account = useGame((s) => s.account);
  const entry = useGame((s) => s.online);
  const canOnline = useGame((s) => s.canOnline);
  const failed = entry.status === "unavailable";
  const connecting = entry.status === "connecting";
  // Nothing saved here and no account on this device: the first visit, which asks which way to play.
  const firstVisit = canOnline && slot.status === "empty" && account === null;

  const continueNote = (() => {
    if (slot.status !== "ready") return null;
    const view = playerView(slot.state, data);
    return `วันที่ ${view.time.day} · ${view.location?.name ?? ""}`;
  })();

  return (
    <main className="title-screen">
      <div className="title-art">
        <Art path="bg/bg_title.webp" alt="" />
      </div>
      <h1 className="game-title">{GAME_TITLE}</h1>

      {slot.status === "unreadable" ? (
        <p className="title-notice" role="alert">
          <strong>เซฟเดิมโหลดไม่ได้</strong>
          <span>{SAVE_PROBLEM_TEXT[slot.problem]}</span>
          <span>เซฟเดิมจะยังอยู่จนกว่าเจ้าจะเริ่มเกมใหม่</span>
        </p>
      ) : null}

      {failed ? (
        <div className="title-buttons">
          <EntryPanel />
        </div>
      ) : connecting ? (
        <p className="title-loading" role="status">
          {ONLINE_TEXT.connecting}
        </p>
      ) : firstVisit ? (
        <div className="title-buttons" data-part="first-choice">
          <button type="button" className="btn btn-primary btn-big" data-part="choose-online" onClick={() => void gameActions().enterOnline()}>
            <span>{ONLINE_TEXT.onlineButton}</span>
            <small>{ONLINE_TEXT.onlineHint}</small>
          </button>
          <button type="button" className="btn btn-big" data-part="choose-local" onClick={() => gameActions().playLocal()}>
            <span>{ONLINE_TEXT.localButton}</span>
            <small>{ONLINE_TEXT.localHint}</small>
          </button>
        </div>
      ) : (
      <div className="title-buttons">
        {account !== null && canOnline ? (
          <button type="button" className="btn btn-primary btn-big" data-part="return-online" onClick={() => void gameActions().enterOnline()}>
            <span>{ONLINE_TEXT.returnOnline}</span>
            <small>{ONLINE_TEXT.returnOnlineNote(account.name)}</small>
          </button>
        ) : null}
        {slot.status === "ready" ? (
          <button type="button" className="btn btn-primary btn-big" onClick={() => gameActions().continueGame()}>
            <span>เล่นต่อ</span>
            <small>{continueNote}</small>
          </button>
        ) : null}
        {slot.status !== "loading" ? (
          <button
            type="button"
            className={`btn btn-big${slot.status === "ready" || account !== null ? "" : " btn-primary"}`}
            onClick={() => gameActions().go("newGame")}
          >
            <span>เริ่มเกมใหม่</span>
          </button>
        ) : (
          <p className="title-loading">กำลังเปิดตำรา…</p>
        )}
      </div>
      )}

      <small className="build-id">{__BUILD_ID__}</small>
    </main>
  );
}
