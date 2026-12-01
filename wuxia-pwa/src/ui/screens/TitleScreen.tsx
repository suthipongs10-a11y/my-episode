import { playerView } from "../../engine";
import { Art } from "../components/Art";
import { GAME_TITLE } from "../gameTitle";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { SAVE_PROBLEM_TEXT } from "../text/thai";

export function TitleScreen() {
  const slot = useGame((s) => s.slot);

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

      <div className="title-buttons">
        {slot.status === "ready" ? (
          <button type="button" className="btn btn-primary btn-big" onClick={() => gameActions().continueGame()}>
            <span>เล่นต่อ</span>
            <small>{continueNote}</small>
          </button>
        ) : null}
        {slot.status !== "loading" ? (
          <button
            type="button"
            className={`btn btn-big${slot.status === "ready" ? "" : " btn-primary"}`}
            onClick={() => gameActions().go("newGame")}
          >
            <span>เริ่มเกมใหม่</span>
          </button>
        ) : (
          <p className="title-loading">กำลังเปิดตำรา…</p>
        )}
      </div>

      <small className="build-id">{__BUILD_ID__}</small>
    </main>
  );
}
