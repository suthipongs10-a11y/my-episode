import { findSectProfile, type ExchangeView, type SectView, type SignatureView } from "../../engine";
import { data } from "../store/instance";
import { useGame } from "../store/useGame";
import { GEAR_UI as G, bonusLine } from "../text/sectgear";
import { CORE_STAT_NAME, SECT_RANK_NAME } from "../text/thai";
import { artOrHome, sectPieces } from "../world/worldView";
import { Art } from "./Art";
import { Panel } from "./Panel";

/** Weapon, robe and token of a sect as three small pictures, so the sects of a city look different before anyone joins. */
export function SectPieceStrip({ sect }: { sect: string }) {
  const pieces = sectPieces(data, sect);
  if (pieces.length === 0) return null;
  return (
    <div className="gear-trio" data-part="card-gear" aria-label={G.cardTitle}>
      <small className="gear-trio-head">{G.cardTitle}</small>
      <ul>
        {pieces.map((p) => (
          <li key={p.kind} data-piece={p.kind}>
            <Art path={p.art} alt="" className="icon icon-48" />
            <small>
              <b>{G.cardItem[p.kind]}</b> {p.name}
            </small>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Piece = "attack" | "guard" | "weapon" | "robe" | "token";

interface Row {
  piece: Piece;
  id: string;
  name: string;
  art: string;
  desc: string;
  state: string;
  tone: "ok" | "wait" | "lock";
}

type Rank = ExchangeView["rank"];

const costOf = (exchange: ExchangeView[], id: string, fallback: { cost: number; rank: Rank }): { cost: number; rank: Rank } => {
  const e = exchange.find((x) => x.offer === id);
  return e ? { cost: e.cost, rank: e.rank } : fallback;
};

function rowsOf(sig: SignatureView, exchange: ExchangeView[], bag: Readonly<Record<string, number>>): Row[] {
  const profile = findSectProfile(data, sig.sect);
  const offers = profile?.signature.offers;
  const skill = (piece: "attack" | "guard"): Row => {
    const v = sig[piece];
    const s = data.skills.find((x) => x.id === v.skill);
    const o = costOf(exchange, v.skill, offers ? offers[piece] : { cost: v.cost, rank: v.rank });
    return {
      piece,
      id: v.skill,
      name: s?.name ?? v.skill,
      art: artOrHome(v.art, v.fallbackArt),
      desc: s && "desc" in s ? s.desc : "",
      state: v.sealed ? G.skillSealed : v.known ? G.skillKnown : G.skillNot(o.cost, SECT_RANK_NAME[o.rank]),
      tone: v.sealed ? "lock" : v.known ? "ok" : "wait",
    };
  };
  const gear = (piece: "weapon" | "robe"): Row => {
    const v = sig[piece];
    const it = data.items.find((x) => x.id === v.item);
    const o = costOf(exchange, v.item, offers ? offers[piece] : { cost: 0, rank: "outer" });
    const have = (bag[v.item] ?? 0) > 0;
    return {
      piece,
      id: v.item,
      name: it?.name ?? v.item,
      art: artOrHome(v.art, v.fallbackArt),
      desc: it && "desc" in it ? it.desc : "",
      state: v.worn ? G.worn : have ? G.owned : G.itemNot(o.cost, SECT_RANK_NAME[o.rank]),
      tone: v.worn ? "ok" : have ? "ok" : "wait",
    };
  };
  const t = sig.token;
  const tok = data.items.find((x) => x.id === t.item);
  const token: Row = {
    piece: "token",
    id: t.item,
    name: tok?.name ?? t.item,
    art: artOrHome(t.art, t.fallbackArt),
    desc: tok && "desc" in tok ? tok.desc : "",
    state: t.worn ? G.tokenWorn : G.tokenNot,
    tone: t.worn ? "ok" : "wait",
  };
  return [skill("attack"), skill("guard"), gear("weapon"), gear("robe"), token];
}

/** The sect page's "ของประจำสำนัก": the five pieces with pictures, what they do, what the player has, and the set. */
export function SignatureSection({ view, onExchange }: { view: SectView; onExchange: () => void }) {
  const game = useGame((s) => s.game);
  const sig = view.signature;
  if (!sig || !game) return null;
  const rows = rowsOf(sig, view.exchange, game.bag);
  const worn = [sig.weapon.worn, sig.robe.worn, sig.token.worn].filter(Boolean).length;
  const profile = findSectProfile(data, sig.sect);
  const room = sig.room;
  const roomStat = (CORE_STAT_NAME as Record<string, string>)[room.stat] ?? room.stat;
  return (
    <div className="gear-section" data-part="signature" data-sect={sig.sect}>
      <p className="bt-note">{G.intro(profile?.name ?? "")}</p>
      <ul className="gear-list">
        {rows.map((r) => (
          <li key={r.piece} className={`gear-row is-${r.tone}`} data-piece={r.piece} data-id={r.id}>
            <Art path={r.art} alt="" className="icon icon-48" />
            <div className="gear-text">
              <small className="gear-kind">{G.kind[r.piece]}</small>
              <strong>{r.name}</strong>
              {r.desc ? <span className="gear-desc">{r.desc}</span> : null}
              <span className={`gear-state is-${r.tone}`} data-part={`state-${r.piece}`}>
                {r.state}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <Panel className={`gear-set${sig.setWorn ? " is-on" : ""}`} label={G.setTitle}>
        <h4>{G.setTitle}</h4>
        <p data-part="set-line">{G.setLine(bonusLine(sig.setBonus))}</p>
        <p className={`gear-set-state${sig.setWorn ? " is-on" : ""}`} data-part="set-state">
          {sig.setWorn ? G.setOn : G.setOff(worn)}
        </p>
        <p className="bt-note">{G.room(roomStat, room.bonus)}</p>
      </Panel>
      <button type="button" className="btn btn-small gear-go" data-act="to-exchange" onClick={onExchange}>
        {G.toExchange}
      </button>
    </div>
  );
}
