// The doors to the central market, the auction house and the mailbox, on the
// city market's page. In the single-player game there is no market: the page
// says why instead of showing doors that do nothing.
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { useGame, gameActions } from "../store/useGame";
import { MARKET_UI as U } from "../text/market";
import { hallArt, stallsArt } from "./art";
import { MailboxButton } from "./Mailbox";
import "../styles/market.css";

function Door({ art, title, note, part, onPress }: { art: string | null; title: string; note: string; part: string; onPress: () => void }) {
  return (
    <button type="button" className="mk-door" data-part={part} aria-label={`${title} ${note}`} onClick={onPress}>
      {art ? <Art path={art} alt="" className="mk-door-art" /> : null}
      <span className="mk-door-text">
        <strong>{title}</strong>
        <small>{note}</small>
      </span>
    </button>
  );
}

export function MarketEntrances() {
  const online = useGame((s) => s.mode === "online" && s.game !== null);
  const hero = useGame((s) => (s.game?.origin.protagonist === "p_female" ? "f" : "m"));
  if (!online) {
    return (
      <Panel className="mk-panel" label={U.localTitle}>
        <h3>{U.localTitle}</h3>
        <p data-part="local-note">{U.localBody}</p>
      </Panel>
    );
  }
  return (
    <section className="mk-doors" aria-label={U.entranceTitle} data-part="entrances">
      <Door art={stallsArt(hero)} title={U.centralName} note={U.centralNote} part="to-central" onPress={() => gameActions().go("central")} />
      <Door art={hallArt(hero)} title={U.hallName} note={U.hallNote} part="to-auction" onPress={() => gameActions().go("auction")} />
      <MailboxButton />
    </section>
  );
}
