// The sect's ladder (ON-03): tiers as tabs, the ranked disciples, the viewer's own
// place, and a challenge button only where the server says one may be made.
import { useState } from "react";
import type { BoardEntryView, BoardView } from "../../platform/arenaApi";
import * as names from "../arena/names";
import { ProfileSheet } from "../arena/ProfileSheet";
import { BoardRow, LoadNote, useLoad } from "../arena/parts";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { arenaApi, data } from "../store/instance";
import { arenaActions, useArena } from "../store/useArena";
import { gameActions, useGame } from "../store/useGame";
import { ARENA_COMMON as C, LADDER_UI as L, untilText } from "../text/arena";

/** The quota line and when it starts again. Drawn from the server's numbers only. */
export function QuotaNote({ view, now }: { view: BoardView; now: number }) {
  const q = view.me?.quota ?? null;
  if (!q) return null;
  const left = Math.max(0, q.daily - q.used);
  return (
    <Panel className="arena-quota" label={L.quota(left, q.daily)}>
      <p data-part="quota" data-left={left}>
        {left > 0 ? L.quota(left, q.daily) : L.quotaOut(q.daily)}
      </p>
      <small data-part="quota-resets">{L.resets(untilText(q.resetsAt, now))}</small>
    </Panel>
  );
}

/** The ladder drawn from a view; the screen below fetches it. */
export function LadderView({
  view,
  tier,
  onTier,
  onOpen,
  onChallenge,
  locked,
  now,
}: {
  view: BoardView;
  tier: string;
  onTier: (stage: string) => void;
  onOpen: (e: BoardEntryView) => void;
  onChallenge: (e: BoardEntryView) => void;
  locked: boolean;
  now: number;
}) {
  const tiers = names.tierList(data);
  const mine = view.me?.rank ?? null;
  return (
    <>
      <div className="arena-tabs" role="tablist" aria-label={L.tiersLabel} data-part="tiers">
        {tiers.map((t) => (
          <button key={t.stage} type="button" role="tab" aria-selected={t.stage === tier} className={`arena-tab${t.stage === tier ? " is-on" : ""}`} data-tier={t.stage} onClick={() => onTier(t.stage)}>
            {t.name}
          </button>
        ))}
      </div>
      <QuotaNote view={view} now={now} />
      <p className="arena-hint">{mine !== null ? L.mineHere(mine) : L.notOnIt}</p>
      {view.entries.length === 0 ? (
        <p className="arena-note" data-part="empty">
          {L.empty}
        </p>
      ) : (
        <ol className="arena-list" aria-label={L.listLabel} data-part="ladder">
          {view.entries.map((e) => (
            <BoardRow key={e.rank} entry={e} score={false} onOpen={onOpen} onChallenge={onChallenge} locked={locked} />
          ))}
        </ol>
      )}
      <p className="arena-hint">{L.reach}</p>
    </>
  );
}

export function LadderScreen() {
  const game = useGame((s) => s.game);
  const mode = useGame((s) => s.mode);
  const waiting = useArena((s) => s.waiting);
  const [tier, setTier] = useState<string | null>(null);
  const [scope, setScope] = useState<string | undefined>(undefined);
  const [card, setCard] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const disciple = game !== null && game.sect.rank !== "none";
  const online = mode === "online";
  const key = `${scope ?? ""}|${tier ?? ""}`;
  const { load, reload } = useLoad(online && disciple ? key : "off", () => arenaApi.board("disciples", { ...(scope ? { scope } : {}), ...(tier ? { tier } : {}) }));
  const back = () => gameActions().go("panel");

  const challenge = async (e: BoardEntryView) => {
    setCard(null);
    setNotice(null);
    const text = await arenaActions().challenge({ rank: e.rank });
    if (text !== null) {
      setNotice(text);
      reload();
    }
  };

  const view = load.state === "ready" ? load.value.board : null;
  const shownTier = tier ?? view?.tier ?? "";

  return (
    <div className="info-screen arena-screen ladder-screen" data-part="ladder-screen">
      <ScreenHeader title={view ? `${L.title} · ${names.sectName(data, view.where)}` : L.title} backLabel={C.back} onBack={back} />
      {!online ? (
        <Panel className="arena-panel" label={L.title}>
          <p data-part="offline">{C.offline}</p>
        </Panel>
      ) : !disciple ? (
        <Panel className="arena-panel" label={L.title}>
          <p data-part="no-sect">{L.noSect}</p>
        </Panel>
      ) : (
        <>
          {notice ? (
            <p className="arena-note is-error" role="alert" data-part="notice">
              {notice}
            </p>
          ) : null}
          {view ? (
            <LadderView
              view={view}
              tier={shownTier}
              onTier={(s) => {
                setScope(view.where ?? undefined);
                setTier(s);
              }}
              onOpen={(e) => e.publicId && setCard(e.publicId)}
              onChallenge={(e) => void challenge(e)}
              locked={waiting}
              now={now}
            />
          ) : (
            <LoadNote load={load} reload={reload} />
          )}
        </>
      )}
      {card ? (
        <ProfileSheet
          publicId={card}
          onClose={() => setCard(null)}
          onChallenge={(() => {
            const e = view?.entries.find((x) => x.publicId === card);
            return e?.challenge ? () => void challenge(e) : undefined;
          })()}
          onHunt={disciple && !view?.entries.some((x) => x.you && x.publicId === card) ? (p) => void huntFrom(p.publicId, setCard, setNotice) : undefined}
        />
      ) : null}
    </div>
  );
}

async function huntFrom(publicId: string, setCard: (v: string | null) => void, setNotice: (v: string | null) => void): Promise<void> {
  setCard(null);
  setNotice(await arenaActions().challenge({ publicId }));
}
