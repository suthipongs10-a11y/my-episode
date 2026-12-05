// The hall of boards (ON-03): the realm's rankings. A board picker, a city/empire
// switch where the board has both, a paged list, and the viewer's own row pinned.
import { useState } from "react";
import { arenaOf } from "../../engine";
import type { BoardEntryView, BoardView } from "../../platform/arenaApi";
import * as names from "../arena/names";
import { BoardRow, LoadNote, useLoad } from "../arena/parts";
import { ProfileSheet } from "../arena/ProfileSheet";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { arenaApi, data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { ARENA_COMMON as C, HALL_UI as H } from "../text/arena";

type Scope = "city" | "empire";

/** The boards of the hall, in the data's order. The sect ladder has its own screen. */
export const hallBoards = () => arenaOf(data).boards.filter((b) => b.measure.kind !== "ladder");

/** The viewer's place on the board, pinned under the list. */
export function PinnedRow({ view }: { view: BoardView }) {
  const me = view.me;
  if (!me) return null;
  return (
    <div className="arena-pinned" data-part="pinned" data-rank={me.rank ?? undefined}>
      <strong>{H.yourRow}</strong>
      <span>{me.rank === null ? H.notOn : H.mine(me.rank, me.score)}</span>
    </div>
  );
}

export function BoardList({ view, onOpen }: { view: BoardView; onOpen: (e: BoardEntryView) => void }) {
  if (view.entries.length === 0) {
    return (
      <p className="arena-note" data-part="empty">
        {H.empty}
      </p>
    );
  }
  return (
    <ol className="arena-list" aria-label={view.name} data-part="board">
      {view.entries.map((e) => (
        <BoardRow key={e.rank} entry={e} score onOpen={onOpen} />
      ))}
    </ol>
  );
}

export function BoardsScreen() {
  const mode = useGame((s) => s.mode);
  const boards = hallBoards();
  const [boardId, setBoardId] = useState<string>(boards[0]?.id ?? "");
  const def = boards.find((b) => b.id === boardId) ?? boards[0];
  const both = def !== undefined && def.scopes.includes("city") && def.scopes.includes("empire");
  const [scopeChoice, setScopeChoice] = useState<Scope>("city");
  const scope: Scope = def === undefined ? "empire" : both ? scopeChoice : def.scopes.includes("city") ? "city" : "empire";
  const [page, setPage] = useState(0);
  const [card, setCard] = useState<string | null>(null);
  const online = mode === "online";
  const key = `${boardId}|${scope}|${page}`;
  // The server reads no scope as the viewer's own city for a board that has one, and as the empire for one that has not.
  const { load, reload } = useLoad(online && def ? key : "off", () => arenaApi.board(boardId, { ...(scope === "empire" ? { scope: "empire" } : {}), page }));
  const view = load.state === "ready" ? load.value.board : null;

  const pick = (id: string) => {
    setBoardId(id);
    setPage(0);
  };

  return (
    <div className="info-screen arena-screen boards-screen" data-part="boards-screen">
      <ScreenHeader title={H.title} backLabel={C.back} onBack={() => gameActions().go("map")} />
      {!online ? (
        <Panel className="arena-panel" label={H.title}>
          <p data-part="offline">{C.offline}</p>
        </Panel>
      ) : (
        <>
          <div className="arena-boards" role="group" aria-label={H.boardsLabel} data-part="board-picker">
            {boards.map((b) => (
              <button key={b.id} type="button" className={`arena-board-pick${b.id === def?.id ? " is-on" : ""}`} aria-pressed={b.id === def?.id} data-board={b.id} onClick={() => pick(b.id)}>
                {b.name}
              </button>
            ))}
          </div>
          {both ? (
            <div className="arena-tabs is-two" role="tablist" aria-label={H.scopeLabel} data-part="scope">
              {(["city", "empire"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={scope === s}
                  className={`arena-tab${scope === s ? " is-on" : ""}`}
                  data-scope={s}
                  onClick={() => {
                    setScopeChoice(s);
                    setPage(0);
                  }}
                >
                  {s === "city" ? H.city : H.empire}
                </button>
              ))}
            </div>
          ) : null}
          {view ? (
            <>
              <h3 className="arena-board-title">
                {view.name}
                {view.scope === "city" && view.where ? ` · ${names.cityName(data, view.where)}` : ""}
              </h3>
              <BoardList view={view} onOpen={(e) => e.publicId && setCard(e.publicId)} />
              <div className="arena-pager">
                <button type="button" className="btn btn-small" disabled={page === 0} aria-disabled={page === 0} onClick={() => setPage(page - 1)}>
                  {H.prev}
                </button>
                <span>{H.page(page + 1)}</span>
                <button type="button" className="btn btn-small" disabled={view.entries.length < view.pageSize} aria-disabled={view.entries.length < view.pageSize} onClick={() => setPage(page + 1)}>
                  {H.next}
                </button>
              </div>
              <PinnedRow view={view} />
            </>
          ) : (
            <LoadNote load={load} reload={reload} />
          )}
        </>
      )}
      {card ? <ProfileSheet publicId={card} onClose={() => setCard(null)} /> : null}
    </div>
  );
}
