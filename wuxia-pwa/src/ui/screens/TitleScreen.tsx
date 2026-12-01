import { GAME_TITLE } from "../gameTitle";

export function TitleScreen() {
  return (
    <main className="screen title-screen">
      <h1 className="game-title">{GAME_TITLE}</h1>
      <small className="build-id">{__BUILD_ID__}</small>
    </main>
  );
}
