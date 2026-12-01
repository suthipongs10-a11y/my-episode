import { useMemo, useState } from "react";
import { type CoreStats, sectView, type SectView, type Verdict } from "../../engine";

type CoreStat = keyof CoreStats;
import type { Action } from "../../engine";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import type { Narration } from "../store/gameStore";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import {
  CHECK_STAT_NAME,
  CORE_STAT_NAME,
  itemNameOf,
  knowledgeName,
  monsterNameOf,
  reasonSentence,
  reasonShort,
  SECT_RANK_NAME,
  SECT_TEXT as T,
  TIME_SLOT_NAME,
  TOURNAMENT_RESULT_NAME,
} from "../text/thai";

// P4-02: interim screens of the sect yard: the hall (exam, rank, duty,
// offerings), the training room, the exchange and the tournament. Plain lists
// on the existing styles; every number and verdict comes from sectView(), so
// nothing here is a rule. P4-04 replaces them.

const skillName = (id: string) => data.skills.find((s) => s.id === id)?.name ?? id;
const realmName = (order: number) => data.realms.find((r) => r.order === order)?.name ?? "";

function useSect(initial: string) {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? sectView(game, data) : null), [game]);
  const [note, setNote] = useState<Narration>({ tone: "info", lines: [initial] });
  /** Does `action` when its verdict allows, else says why; the narration of the result is shown here. */
  const act = (verdict: Verdict, action: Action) => {
    const store = gameActions();
    if (!verdict.ok) store.refuse(verdict.reason);
    else store.perform(action);
    const n = gameActions().narration;
    if (n) setNote(n);
  };
  return { game, view, note, act };
}

function NoteBox({ note }: { note: Narration }) {
  return (
    <Panel className={`narration narration-${note.tone} market-note`} label="ผลล่าสุด" live>
      {note.lines.map((line, i) => (
        <p key={`${i}-${line}`}>{line}</p>
      ))}
    </Panel>
  );
}

function Go({ verdict, label, onClick, tag }: { verdict: Verdict; label: string; onClick: () => void; tag?: string }) {
  return (
    <button
      type="button"
      className={`btn btn-primary trade-button${verdict.ok ? "" : " is-blocked"}`}
      aria-disabled={!verdict.ok}
      data-sect={tag}
      onClick={onClick}
    >
      {label}
      {!verdict.ok ? <small> {reasonShort(verdict.reason, { data })}</small> : null}
    </button>
  );
}

function Why({ verdict }: { verdict: Verdict }) {
  return verdict.ok ? null : <p className="trade-why">{reasonSentence(verdict.reason, { data })}</p>;
}

function Head({ title, view }: { title: string; view: SectView }) {
  return (
    <>
      <ScreenHeader title={title} backLabel="กลับ" onBack={() => gameActions().go("play")} />
      <p className="bag-hint">
        {T.rank(SECT_RANK_NAME[view.rank])} · {T.points(view.contribution, view.earned)}
      </p>
    </>
  );
}

// ---------------------------------------------------------------------------

export function SectHallScreen() {
  const { view, note, act } = useSect(T.hint);
  if (!view) return null;
  const e = view.exam;
  const p = view.promotion;
  return (
    <div className="info-screen market">
      <Head title={T.hallTitle} view={view} />
      <NoteBox note={note} />
      {view.rank === "none" ? (
        <Panel className="trade-row">
          <strong>{T.examTitle}</strong>
          <div className="trade-text">
            <small>{T.examRule(e.passNeed, e.slots)}</small>
            <small>{T.examQi(e.qi.have, e.qi.need, e.qi.passes)}</small>
            <small>{T.examWit(CHECK_STAT_NAME[e.wit.stat], e.wit.value, e.wit.dc, e.wit.chance)}</small>
            <small>{T.examBody(monsterNameOf(data, e.body.monster), e.body.rounds)}</small>
            <small>{T.examReward(skillName(e.reward.skill), e.reward.fame, e.reward.perfectFame)}</small>
            {e.retryDay !== null ? <small>{T.examRetry(e.retryDay)}</small> : null}
          </div>
          <Why verdict={e.verdict} />
          <div className="trade-foot">
            <span />
            <Go verdict={e.verdict} label={T.examGo} tag="exam" onClick={() => act(e.verdict, { type: "sect_exam" })} />
          </div>
        </Panel>
      ) : null}
      {p ? (
        <Panel className="trade-row">
          <strong>{T.promoteTitle}</strong>
          <div className="trade-text">
            <small>{T.promoteEarned(p.earned.have, p.earned.need)}</small>
            <small>{T.promoteRealm(realmName(p.realm.need), p.realm.have >= p.realm.need)}</small>
          </div>
          <div className="trade-foot">
            <span />
            <Go verdict={p.verdict} label={T.promoteGo} tag="promote" onClick={() => act(p.verdict, { type: "sect_promote" })} />
          </div>
        </Panel>
      ) : null}
      <Panel className="trade-row">
        <strong>{T.dutyTitle}</strong>
        <div className="trade-text">
          <small>{T.dutyLine(view.duty.points, view.duty.slots)}</small>
          {view.duty.idleDays !== null ? <small>{T.dutyIdle(view.duty.idleDays, view.duty.neglectDays, view.duty.penalty)}</small> : null}
        </div>
        <div className="trade-foot">
          <span />
          <Go verdict={view.duty.verdict} label={T.dutyGo} tag="duty" onClick={() => act(view.duty.verdict, { type: "sect_duty" })} />
        </div>
      </Panel>
      <ul className="bag-list">
        {view.offerings.map((o) => (
          <li key={o.item}>
            <Panel className="trade-row">
              <strong>{T.offerTitle}</strong>
              <div className="trade-text">
                <small>{T.offerLine(itemNameOf(data, o.item), o.points, o.have)}</small>
              </div>
              <div className="trade-foot">
                <Go verdict={o.verdict} label={T.offerOne} tag={`offer-${o.item}`} onClick={() => act(o.verdict, { type: "sect_offer", item: o.item, qty: 1 })} />
                <Go
                  verdict={o.verdict}
                  label={T.offerAll}
                  onClick={() => act(o.verdict, { type: "sect_offer", item: o.item, qty: Math.max(1, o.have) })}
                />
              </div>
            </Panel>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------

const STATS: CoreStat[] = ["body", "qi", "mind", "wit", "luck"];

export function SectTrainScreen() {
  const { view, note, act } = useSect(T.hint);
  const [stat, setStat] = useState<CoreStat>("body");
  if (!view) return null;
  const t = view.training;
  const b = view.breakthrough;
  const bv = b.view;
  const major = bv?.next?.major ?? false;
  const attempt: Action = { type: "sect_breakthrough", pill: null, stat: major ? null : stat, foundation: bv?.foundationChoice ?? null };
  return (
    <div className="info-screen market">
      <Head title={T.trainTitle} view={view} />
      <NoteBox note={note} />
      <Panel className="trade-row">
        <div className="trade-text">
          <small>{T.trainLine(t.cost, t.qi, t.slots)}</small>
        </div>
        <Why verdict={t.verdict} />
        <div className="trade-foot">
          <span />
          <Go verdict={t.verdict} label={T.trainGo} tag="train" onClick={() => act(t.verdict, { type: "sect_train" })} />
        </div>
      </Panel>
      <Panel className="trade-row">
        <strong>{T.btTitle}</strong>
        {bv?.next ? (
          <>
            <div className="trade-text">
              <small>{T.btLine(b.cost, b.percent)}</small>
              <small>{T.btChance(bv.chance.withoutPill)}</small>
            </div>
            {!major ? (
              <>
                <p>{T.btStat}</p>
                <div className="tabs" role="tablist" aria-label={T.btStat}>
                  {STATS.map((s) => (
                    <button key={s} type="button" role="tab" aria-selected={stat === s} className={`tab${stat === s ? " is-active" : ""}`} onClick={() => setStat(s)}>
                      {CORE_STAT_NAME[s]}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            <Why verdict={b.verdict} />
            <div className="trade-foot">
              <span />
              <Go verdict={b.verdict} label={T.btGo} tag="breakthrough" onClick={() => act(b.verdict, attempt)} />
            </div>
          </>
        ) : (
          <p className="empty-note">{T.btNone}</p>
        )}
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function SectExchangeScreen() {
  const { view, note, act } = useSect(T.hint);
  if (!view) return null;
  return (
    <div className="info-screen market">
      <Head title={T.exchangeTitle} view={view} />
      <NoteBox note={note} />
      <ul className="bag-list">
        {view.exchange.map((o) => (
          <li key={o.offer}>
            <Panel className="trade-row">
              <div className="trade-text">
                <strong>
                  {o.kind === "skill" ? skillName(o.offer) : itemNameOf(data, o.offer)}
                  {o.qty > 1 ? ` × ${o.qty}` : ""}
                </strong>
                <small>
                  {T.forRank(SECT_RANK_NAME[o.rank])}
                  {o.known ? ` · ${T.known}` : ""}
                </small>
              </div>
              <Why verdict={o.verdict} />
              <div className="trade-foot">
                <span className="trade-price">
                  <strong>{T.cost(o.cost)}</strong>
                </span>
                <Go verdict={o.verdict} label={T.exchangeGo} tag={`exchange-${o.offer}`} onClick={() => act(o.verdict, { type: "sect_exchange", offer: o.offer })} />
              </div>
            </Panel>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function TournamentScreen() {
  const { view, note, act } = useSect(T.hint);
  if (!view) return null;
  const t = view.tournament;
  const prizeText = (place: "champion" | "runner_up" | "out") => {
    const p = t.prizes[place];
    return T.prize(TOURNAMENT_RESULT_NAME[place], p.items.map((i) => `${itemNameOf(data, i.item)} ${i.qty}`).join(" "), p.fame);
  };
  return (
    <div className="info-screen market">
      <Head title={T.tournamentTitle} view={view} />
      <NoteBox note={note} />
      <Panel className="trade-row">
        <strong>{T.status[t.status]}</strong>
        <div className="trade-text">
          <small>{T.rules(realmName(t.realmMin), SECT_RANK_NAME[t.rank], TIME_SLOT_NAME[t.lastSlot])}</small>
          <small>{T.heal(Math.round(t.heal * 100))}</small>
          <small>{T.you(t.hp, t.maxHp, t.castingQi, t.maxCastingQi)}</small>
          {t.result !== "none" ? <small>{T.result(TOURNAMENT_RESULT_NAME[t.result])}</small> : null}
        </div>
        {t.status === "between" ? (
          <div className="trade-foot">
            <button type="button" className="btn" onClick={() => gameActions().go("loadout")}>
              {T.loadout}
            </button>
            <Go verdict={t.next} label={T.next} tag="next" onClick={() => act(t.next, { type: "tournament_next" })} />
          </div>
        ) : t.status === "open" || t.status === "closed" ? (
          <>
            <Why verdict={t.enter} />
            <div className="trade-foot">
              <span />
              <Go verdict={t.enter} label={T.enter} tag="enter" onClick={() => act(t.enter, { type: "tournament_enter" })} />
            </div>
          </>
        ) : null}
      </Panel>
      <ul className="bag-list">
        {t.rounds.map((r) => (
          <li key={r.round}>
            <Panel className="trade-row">
              <strong>{T.round(r.round, r.card?.name ?? monsterNameOf(data, r.foe))}</strong>
              <div className="trade-text">
                <small>
                  {T.knownLevel(knowledgeName(r.level))}
                  {T.roundState[r.state] ? ` · ${T.roundState[r.state]}` : ""}
                </small>
                {r.card?.traits ? <small>{r.card.traits.join(" ")}</small> : null}
                {r.news ? <small>{T.news(r.news.price)}</small> : null}
              </div>
            </Panel>
          </li>
        ))}
      </ul>
      <Panel className="trade-row">
        <div className="trade-text">
          <small>{prizeText("champion")}</small>
          <small>{prizeText("runner_up")}</small>
          <small>{prizeText("out")}</small>
          <small>{T.winPoints(t.winPoints)}</small>
        </div>
      </Panel>
    </div>
  );
}
