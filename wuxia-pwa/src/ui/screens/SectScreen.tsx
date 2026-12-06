import { useEffect, useMemo, useRef, useState } from "react";
import { canDo, findCity, findSectProfile, type GameState, playerView, type ExamView, type ExchangeView, type SectView } from "../../engine";
import { ElementChip, KnowledgeBar } from "../bestiary/parts";
import { ActBanner } from "../components/ActBanner";
import { Art } from "../components/Art";
import { heroSceneArt } from "../layout/sceneArt";
import { itemInfo, NoteBox, playerSkill, useNote, VerdictButton, Why } from "../components/Parts";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { PetWarning } from "../components/PetWarning";
import { ScreenHeader } from "../components/ScreenHeader";
import { slotNote } from "../store/slots";
import { data } from "../store/instance";
import { TRAINING_UI } from "../text/training";
import { gameActions, useGame } from "../store/useGame";
import { ACT_CAPTION, EXAM_UI as E, gearSpecialLine, SECT_UI as T } from "../text/phase4";
import { CHECK_STAT_NAME, reasonSentence, SECT_RANK_NAME, TOURNAMENT_RESULT_NAME } from "../text/thai";
import { sectView } from "../../engine";
import { Crest, RobeSwatch } from "../components/Crest";
import { DepartureEntry, DepartureSheet } from "../components/DepartureSheet";
import { SectPieceStrip, SignatureSection } from "../components/SectGear";
import { LADDER_UI } from "../text/arena";
import { GEAR_UI, LEAVE_UI } from "../text/sectgear";
import { WORLD_UI as W } from "../text/world";
import { memberFace, sectCardsFor, type SectCard, type SectFace } from "../world/worldView";
import "../styles/world.css";
import "../styles/phase4.css";

const realmName = (order: number) => data.realms.find((r) => r.order === order)?.name ?? "";
const skillOf = playerSkill;

export type SectFocus = "sect_exam" | "sect_train" | "sect_exchange";

// ---------------------------------------------------------------------------
// Before the exam: the three stages, the standing of the player against each, the pass rule

function ExamStageCard({ no, title, children, state }: { no: number; title: string; children: React.ReactNode; state: "pass" | "chance" | "fight" }) {
  return (
    <section className={`exam-stage is-${state}`} aria-label={title} data-stage={no}>
      <h4>
        <span className="exam-no" aria-hidden="true">
          {no}
        </span>
        {title}
      </h4>
      {children}
    </section>
  );
}

/** The sect as the exam page and the hub heads it: crest, name, kind, robe, and the price it asks, in words. */
function SectStrip({ face, part }: { face: SectFace; part: string }) {
  return (
    <div className="sect-strip" data-part={part} data-sect={face.id}>
      <Crest face={face} size={48} />
      <div className="sect-strip-text">
        <strong className="sect-strip-name">{face.name}</strong>
        <small className={`sect-kind${face.nine ? " is-nine" : ""}`} data-part="sect-kind">
          {face.kindLabel}
        </small>
        <span className="sect-robe">
          <RobeSwatch colors={face.colors} />
          <small>{W.robe(face.robe)}</small>
        </span>
      </div>
    </div>
  );
}

/** One sect of the city as a card: what it is, what it asks, and where the player stands against its exam. */
function SectChoiceCard({ card, onPick }: { card: SectCard; onPick: (sect: string) => void }) {
  const { face, exam } = card;
  return (
    <li>
      <section className="sect-card" data-sect={face.id} data-nine={face.nine ? "1" : "0"} aria-label={face.name}>
        <SectStrip face={face} part="card-head" />
        {/* ON-04: the hidden sect keeps its own pieces from anyone who is not its disciple yet. */}
        {face.opaque ? null : <SectPieceStrip sect={face.id} />}
        <p className="sect-card-strong" data-part="strong">
          {W.strong(face.stat, face.style)}
        </p>
        {face.opaque ? (
          <p className="bt-note sect-hint" data-part="hint">
            <strong>{W.hintHead}</strong> {face.intro}
          </p>
        ) : (
          <p className="bt-note">{face.intro}</p>
        )}
        {face.price ? (
          <p className="price-note" data-part="price" data-price={face.price.kind}>
            <strong>{W.priceHead}</strong> {face.price.text}
          </p>
        ) : (
          <p className="bt-note" data-part="price">
            {W.noPrice}
          </p>
        )}
        {exam.qi && exam.wit ? (
          <p className="exam-now" data-part="need">
            {W.need(exam.qi.have, exam.qi.need, exam.wit.chance)}
          </p>
        ) : null}
        <Why verdict={exam.verdict} />
        <button type="button" className="btn btn-primary sect-card-go" data-act="pick-sect" data-sect={face.id} onClick={() => onPick(face.id)}>
          {W.seeExam}
        </button>
      </section>
    </li>
  );
}

function ExamPage({ view, note, act }: { view: SectView; note: ReturnType<typeof useNote>["note"]; act: (sect: string) => void }) {
  const game = useGame((s) => s.game);
  const cards = useMemo(() => (game ? sectCardsFor(game, view, data) : []), [game, view]);
  // While an exam is on it is the exam of its sect; with one sect in the city there is nothing to choose.
  const [picked, setPicked] = useState<string | null>(view.exam.inProgress ? view.exam.sect : cards.length === 1 ? (cards[0]?.face.id ?? null) : null);
  const chosen = cards.find((c) => c.face.id === picked) ?? null;
  const sparArt = game ? heroSceneArt("sect_spar", playerView(game, data)) : null;

  if (!chosen) {
    return (
      <div className="info-screen sect-screen exam-page sect-choice" data-part="sect-choice">
        <ScreenHeader title={W.chooseTitle} backLabel="กลับ" onBack={() => gameActions().go("play")} />
        <figure className="sect-scene">
          {cards[0] ? <Art path={cards[0].face.gate} alt="" /> : null}
        </figure>
        <Panel className="exam-intro" label={W.chooseTitle}>
          <p>{game ? W.chooseIntro(cityName(game)) : E.intro}</p>
        </Panel>
        {note ? <NoteBox note={note} /> : null}
        <ul className="sect-cards">
          {cards.map((c) => (
            <SectChoiceCard key={c.face.id} card={c} onPick={setPicked} />
          ))}
        </ul>
      </div>
    );
  }
  return (
    <ExamStages
      e={chosen.exam}
      face={chosen.face}
      many={cards.length > 1 && !view.exam.inProgress}
      note={note}
      sparArt={sparArt}
      onChange={() => setPicked(null)}
      act={act}
    />
  );
}

function cityName(game: GameState): string {
  return findCity(data, game.city)?.name ?? "";
}

function ExamStages({
  e,
  face,
  many,
  note,
  sparArt,
  onChange,
  act,
}: {
  e: ExamView;
  face: SectFace;
  many: boolean;
  note: ReturnType<typeof useNote>["note"];
  sparArt: string | null;
  onChange: () => void;
  act: (sect: string) => void;
}) {
  const game = useGame((s) => s.game);
  const reward = skillOf(e.reward.skill);
  const goNote = game ? slotNote(game, data, { type: "sect_exam", sect: e.sect }) : null;
  return (
    <div className="info-screen sect-screen exam-page" data-sect={face.id}>
      <ScreenHeader title={E.title} backLabel="กลับ" onBack={() => (many ? onChange() : gameActions().go("play"))} />
      {sparArt ? (
        <ActBanner art={sparArt} caption={ACT_CAPTION.sectSpar} part="spar-art" />
      ) : (
        <figure className="sect-scene">
          <Art path={face.gate} alt="" />
        </figure>
      )}
      <Panel className="exam-intro" label={E.title}>
        <SectStrip face={face} part="exam-sect" />
        <p>{E.intro}</p>
        {face.price ? (
          <p className="price-note" data-part="price" data-price={face.price.kind}>
            <strong>{W.priceHead}</strong> {face.price.text}
          </p>
        ) : null}
        {many ? (
          <button type="button" className="btn btn-small" data-act="change-sect" onClick={onChange}>
            {W.change}
          </button>
        ) : null}
      </Panel>
      {note ? <NoteBox note={note} /> : null}
      <PetWarning />

      {e.opaque ? (
        <Panel className="exam-rule" label={E.ruleTitle}>
          <h3>{E.ruleTitle}</h3>
          <p className="bt-note" data-part="opaque">
            {W.opaqueExam}
          </p>
        </Panel>
      ) : (
        <Panel className="exam-rule" label={E.ruleTitle}>
          <h3>{E.ruleTitle}</h3>
          <p className="exam-rule-line" data-part="rule">
            {E.rule(e.passNeed, 3)}
          </p>
          <p className="bt-note">{E.slots(e.slots)}</p>
        </Panel>
      )}

      {/* ON-02C: an opaque exam (the hidden sect) gives no stage numbers. */}
      {e.qi ? (
        <ExamStageCard no={1} title={E.stage.qi} state="pass">
          <p>{E.qi(e.qi.need)}</p>
          <p className={`exam-now${e.qi.passes ? " is-ok" : " is-lack"}`} data-part="qi">
            {E.qiState(e.qi.have, e.qi.need, e.qi.passes)}
          </p>
        </ExamStageCard>
      ) : null}

      {e.wit ? (
        <ExamStageCard no={2} title={E.stage.wit} state="chance">
          <p>{E.wit(CHECK_STAT_NAME[e.wit.stat])}</p>
          <p className="exam-now" data-part="wit">
            {E.witState(CHECK_STAT_NAME[e.wit.stat], e.wit.value, e.wit.dc, e.wit.chance)}
          </p>
        </ExamStageCard>
      ) : null}

      {e.body ? (
        <ExamStageCard no={3} title={E.stage.body} state="fight">
          <p>{E.body(e.body.rounds)}</p>
          <div className="exam-foe">
            {e.body.card ? <Art path={e.body.card.art} alt="" className={`exam-foe-img${e.body.card.level === 0 ? " is-shadow" : ""}`} /> : null}
            <div>
              <strong>
                {E.foe}: {e.body.card && e.body.card.level > 0 ? e.body.card.name : "???"}
              </strong>
              {e.body.card ? <KnowledgeBar level={e.body.card.level} /> : null}
              {e.body.card?.element ? <ElementChip element={e.body.card.element} /> : null}
            </div>
          </div>
          <p className="bt-note">{E.bodyNote}</p>
          <button type="button" className="btn btn-small" onClick={() => e.body && gameActions().openMonster(e.body.monster)}>
            {E.openBook}
          </button>
        </ExamStageCard>
      ) : null}

      <Panel className="exam-reward" label={E.rewardTitle}>
        <h3>{E.rewardTitle}</h3>
        <p data-part="reward">{E.reward(reward?.name ?? "", e.reward.fame)}</p>
        <p className="bt-note">{E.perfect(e.reward.perfectFame)}</p>
      </Panel>

      {e.retryDay !== null ? (
        <p className="trade-why" data-part="retry">
          {E.retry(e.retryDay)}
        </p>
      ) : null}
      <Why verdict={e.verdict} />
      <div className="exam-go">
        <VerdictButton verdict={e.verdict} label={E.go} tag="exam" note={goNote} onPress={() => act(e.sect)} />
      </div>
      <p className="bt-note exam-only">{E.discipleOnly}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// A disciple's page

function Section({ id, title, open, onToggle, children }: { id: string; title: string; open: boolean; onToggle: (id: string, open: boolean) => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  return (
    <details
      ref={ref}
      className="sect-sec"
      open={open}
      data-section={id}
      onToggle={(ev) => onToggle(id, (ev.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        <span>{title}</span>
        <span className="sect-sec-mark" aria-hidden="true">
          {open ? "−" : "+"}
        </span>
      </summary>
      <div className="sect-sec-body">{children}</div>
    </details>
  );
}

function ExchangeCard({ o, onGo, markup }: { o: ExchangeView; onGo: (o: ExchangeView) => void; markup: number }) {
  const skill = o.kind === "skill" ? skillOf(o.offer) : undefined;
  const info = o.kind === "item" ? itemInfo(o.offer) : null;
  const item = o.kind === "item" ? data.items.find((i) => i.id === o.offer) : undefined;
  const art = skill?.art ?? info?.art ?? "";
  const name = skill?.name ?? info?.name ?? "";
  const desc = skill?.desc ?? info?.desc ?? "";
  const special = item && (item.kind === "weapon" || item.kind === "armor" || item.kind === "accessory") ? gearSpecialLine(item.special) : "";
  const locked = !o.verdict.ok && o.verdict.reason.code === "rank_too_low";
  const lockedRank = !o.verdict.ok && o.verdict.reason.code === "rank_too_low" ? o.verdict.reason.need : o.rank;
  return (
    <div className={`exchange-card${locked ? " is-locked" : ""}${o.known ? " is-known" : ""}`} data-offer={o.offer} data-locked={locked ? "1" : undefined}>
      <div className="trade-head">
        <Art path={art} alt="" className="icon icon-48" />
        <div className="trade-text">
          <strong>
            {name}
            {o.qty > 1 ? ` × ${o.qty}` : ""}
          </strong>
          {desc ? <small>{desc}</small> : null}
          {special ? (
            <small className="craft-special">
              <strong>ผลพิเศษ</strong> {special}
            </small>
          ) : null}
          <small>{T.forRank(SECT_RANK_NAME[o.rank])}</small>
          {o.kind === "item" && o.have > 0 ? <small>{T.haveItem(o.have)}</small> : null}
        </div>
        {locked ? <Art path="icon/ui_lock.webp" alt="" className="icon icon-28" /> : null}
      </div>
      {locked ? <p className="trade-why" data-part="locked">{T.lockedRank(SECT_RANK_NAME[lockedRank])}</p> : !o.verdict.ok && !o.known ? <Why verdict={o.verdict} /> : null}
      <div className="trade-foot">
        <span className="trade-price">
          <Art path="icon/res_contribution.webp" alt="" className="icon icon-22" />
          <strong>{T.cost(o.cost)}</strong>
          {markup > 0 ? (
            <small className="price-mark" data-part="markup">
              {W.marked(markup)}
            </small>
          ) : null}
        </span>
        {o.known ? (
          <span className="tag" data-part="known">
            {T.known}
          </span>
        ) : (
          <VerdictButton verdict={o.verdict} label={T.exchangeGo} tag={`exchange-${o.offer}`} onPress={() => onGo(o)} />
        )}
      </div>
    </div>
  );
}

function DiscipleHub({ view, note, say, focus }: { view: SectView; note: ReturnType<typeof useNote>["note"]; say: () => void; focus: SectFocus }) {
  const game = useGame((s) => s.game);
  const [openSecs, setOpenSecs] = useState<Record<string, boolean>>({
    status: true,
    duty: true,
    offer: false,
    train: focus === "sect_train",
    exchange: focus === "sect_exchange",
    tournament: false,
    gear: true,
    leave: false,
  });
  // ON-03: which way out of the sect is being asked about (a confirmation sheet), if any.
  const [leaving, setLeaving] = useState<"left" | "betrayed" | null>(null);
  const toggle = (id: string, open: boolean) => setOpenSecs((s) => (s[id] === open ? s : { ...s, [id]: open }));
  const trainRef = useRef<HTMLDivElement>(null);
  const exchangeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = focus === "sect_train" ? trainRef.current : focus === "sect_exchange" ? exchangeRef.current : null;
    el?.scrollIntoView?.({ block: "start" });
  }, [focus]);
  if (!game) return null;
  const run = (verdictOk: boolean, reason: Parameters<ReturnType<typeof gameActions>["refuse"]>[0] | null, action: Parameters<ReturnType<typeof gameActions>["perform"]>[0]) => {
    const store = gameActions();
    if (!verdictOk && reason) store.refuse(reason);
    else store.perform(action);
    say();
  };
  const me = playerView(game, data);
  const face = memberFace(game, data);
  const price = face?.price ?? null;
  const priceLine = (kind: string) => (price?.kind === kind ? <p className="price-note" data-part="price" data-price={kind}>{W.priceNote(price.text)}</p> : null);
  const markup = (() => {
    const pr = findSectProfile(data, face?.id ?? "")?.price;
    return pr && "exchangeMarkup" in pr ? pr.exchangeMarkup.percent : 0;
  })();
  const p = view.promotion;
  const d = view.duty;
  const bt = view.breakthrough;
  const btView = bt.view;
  const t = view.tournament;
  const idle = d.idleDays ?? 0;

  return (
    <div className="info-screen sect-screen hub-page" data-focus={focus} data-sect={face?.id} style={face ? ({ "--sect-main": face.colors.main, "--sect-trim": face.colors.trim } as React.CSSProperties) : undefined}>
      <ScreenHeader title={face?.name ?? T.title} icon={face ? <Crest face={face} size={32} /> : undefined} backLabel="กลับ" onBack={() => gameActions().go("play")} />
      {face ? (
        <>
          <figure className="sect-scene" data-part="sect-yard">
            <Art path={face.gate} alt="" />
          </figure>
          <SectStrip face={face} part="hub-sect" />
          {price ? (
            <p className="price-note" data-part="price" data-price={price.kind}>
              <strong>{W.priceHead}</strong> {price.text}
            </p>
          ) : null}
        </>
      ) : null}
      {note ? <NoteBox note={note} /> : null}
      <PetWarning />

      <Panel className="rank-card" label={T.rankTitle}>
        <div className="rank-head">
          <div>
            <small>{T.rankTitle}</small>
            <h3 data-part="rank">{SECT_RANK_NAME[view.rank]}</h3>
          </div>
          <div className="rank-points" aria-label={T.points}>
            <Art path="icon/res_contribution.webp" alt="" className="icon icon-32" />
            <div>
              <strong data-part="points">{T.pointsNow(view.contribution)}</strong>
              <small data-part="earned">{T.earned(view.earned)}</small>
            </div>
          </div>
        </div>
        <p className="bt-note">{T.earnedNote}</p>
      </Panel>

      <Panel className={`burden-card${!d.doneToday && idle > 0 ? " is-warn" : ""}`} label={T.burdenTitle}>
        <h3>{T.burdenTitle}</h3>
        {priceLine("strictDuty")}
        <p data-part="burden">{idle > 0 ? T.burdenIdle(idle, d.neglectDays, d.penalty) : d.doneToday ? T.burdenNone : T.burdenFresh(d.neglectDays, d.penalty)}</p>
        <div className="trade-foot">
          <span className="trade-text">
            <small>{T.dutyLine(d.points, d.slots)}</small>
          </span>
          <VerdictButton
            verdict={d.verdict}
            label={T.dutyGo}
            tag="duty"
            note={slotNote(game, data, { type: "sect_duty" })}
            onPress={() => run(d.verdict.ok, d.verdict.ok ? null : d.verdict.reason, { type: "sect_duty" })}
          />
        </div>
      </Panel>

      <Panel className="ladder-entry" label={LADDER_UI.entry}>
        <button type="button" className="btn btn-big btn-primary" data-act="open-ladder" onClick={() => gameActions().go("ladder")}>
          <span>{LADDER_UI.entry}</span>
          <small>{LADDER_UI.entryNote}</small>
        </button>
      </Panel>

      <Section id="status" title={T.sections.status} open={openSecs.status ?? false} onToggle={toggle}>
        {p ? (
          <div data-part="promotion">
            <h4>{T.promoteTitle(SECT_RANK_NAME[p.to])}</h4>
            <Meter label={T.promoteEarned(p.earned.have, p.earned.need)} tone="cultivation" value={Math.min(p.earned.have, p.earned.need)} max={p.earned.need} text={T.promoteEarned(p.earned.have, p.earned.need)} />
            <p className={`exam-now${p.realm.have >= p.realm.need ? " is-ok" : " is-lack"}`}>{T.promoteRealm(realmName(p.realm.need), p.realm.have >= p.realm.need)}</p>
            <Why verdict={p.verdict} />
            <VerdictButton verdict={p.verdict} label={T.promoteGo(SECT_RANK_NAME[p.to])} tag="promote" onPress={() => run(p.verdict.ok, p.verdict.ok ? null : p.verdict.reason, { type: "sect_promote" })} />
          </div>
        ) : (
          <p>{T.topRank}</p>
        )}
      </Section>

      <Section id="gear" title={GEAR_UI.title} open={openSecs.gear ?? false} onToggle={toggle}>
        <SignatureSection
          view={view}
          onExchange={() => {
            toggle("exchange", true);
            // The section opens on the next paint; scroll once it has its height.
            setTimeout(() => exchangeRef.current?.scrollIntoView?.({ block: "start" }), 0);
          }}
        />
      </Section>

      <Section id="offer" title={T.sections.offer} open={openSecs.offer ?? false} onToggle={toggle}>
        <ActBanner art={heroSceneArt("sect_core", me)} caption={ACT_CAPTION.sectCore} part="core-art" />
        <p className="bt-note">{T.offerNote}</p>
        <ul className="bag-list">
          {view.offerings.map((o) => {
            const info = itemInfo(o.item);
            const all = canDo(game, data, { type: "sect_offer", item: o.item, qty: Math.max(1, o.have) });
            return (
              <li key={o.item}>
                <Panel className="trade-row" label={info.name}>
                  <div className="trade-head">
                    <Art path={info.art} alt="" className="icon icon-48" />
                    <div className="trade-text">
                      <strong>{info.name}</strong>
                      <small data-part={`offer-${o.item}`}>
                        {T.offerLine(o.points)} · {T.offerHave(o.have)}
                      </small>
                    </div>
                  </div>
                  {!o.verdict.ok ? <p className="trade-why">{reasonSentence(o.verdict.reason, { data })}</p> : null}
                  <div className="trade-foot">
                    <VerdictButton verdict={o.verdict} label={T.offerOne} tag={`offer1-${o.item}`} onPress={() => run(o.verdict.ok, o.verdict.ok ? null : o.verdict.reason, { type: "sect_offer", item: o.item, qty: 1 })} />
                    <VerdictButton verdict={all} label={T.offerAll} tag={`offerall-${o.item}`} onPress={() => run(all.ok, all.ok ? null : all.reason, { type: "sect_offer", item: o.item, qty: Math.max(1, o.have) })} />
                  </div>
                </Panel>
              </li>
            );
          })}
        </ul>
      </Section>

      <div ref={trainRef} className="sect-wrap">
        <Section id="train" title={T.sections.train} open={openSecs.train ?? false} onToggle={toggle}>
          <ActBanner art={heroSceneArt("sect_room", me)} caption={ACT_CAPTION.sectRoom} part="room-art" />
          <Panel className="trade-row" label={T.trainTitle}>
            <div className="trade-text">
              <small>{T.trainLine(view.training.cost, view.training.qi, view.training.slots)}</small>
            </div>
            {view.training.hp > 0 ? (
              <p className="price-note" data-part="train-hp" data-price="trainingToll">
                {W.trainHpNote(view.training.hp)}
              </p>
            ) : null}
            <Why verdict={view.training.verdict} />
            <div className="trade-foot">
              <span />
              <VerdictButton verdict={view.training.verdict} label={view.training.hp > 0 ? `${T.trainGo} · ${W.trainHp(view.training.hp)}` : T.trainGo} tag="train" onPress={() => run(view.training.verdict.ok, view.training.verdict.ok ? null : view.training.verdict.reason, { type: "sect_train" })} />
            </div>
          </Panel>
          {/* P4-08: the core stats can be trained here too, with the yard's dummies and sparring partners. */}
          <Panel className="trade-row" label={TRAINING_UI.title}>
            <h4>{TRAINING_UI.title}</h4>
            <div className="trade-foot">
              <span />
              <button type="button" className="btn btn-primary" data-act="open-training" onClick={() => gameActions().go("training")}>
                {TRAINING_UI.open}
              </button>
            </div>
          </Panel>
          <Panel className="trade-row" label={T.btTitle}>
            <h4>{T.btTitle}</h4>
            {btView?.next ? (
              <>
                <div className="bt-compare">
                  <div>
                    <h3>{btView.realm.name}</h3>
                  </div>
                  <span className="bt-arrow" aria-hidden="true">
                    ›
                  </span>
                  <div>
                    <h3>{btView.next.name}</h3>
                  </div>
                </div>
                <p className="bt-note">{T.btLine(bt.cost, bt.percent)}</p>
                {priceLine("breakthroughToll")}
                <p className="exam-now" data-part="bt-chance">
                  {T.btNow(btView.chance.withoutPill)}
                </p>
                <div className="trade-foot">
                  <span />
                  <button type="button" className="btn btn-primary trade-button" data-act="open-bt" onClick={() => gameActions().openBreakthrough("sect")}>
                    {T.btGo}
                  </button>
                </div>
              </>
            ) : (
              <p className="bt-note">{T.btTop}</p>
            )}
          </Panel>
        </Section>
      </div>

      <div ref={exchangeRef} className="sect-wrap">
        <Section id="exchange" title={T.sections.exchange} open={openSecs.exchange ?? false} onToggle={toggle}>
          <ActBanner art={heroSceneArt("sect_exchange", me)} caption={ACT_CAPTION.sectExchange} part="exchange-art" />
          <p className="bt-note">{T.exchangeNote}</p>
          {priceLine("exchangeMarkup")}
          <ul className="bag-list">
            {view.exchange.map((o) => (
              <li key={o.offer}>
                <Panel className="trade-row" label={o.offer}>
                  <ExchangeCard o={o} markup={markup} onGo={(x) => run(x.verdict.ok, x.verdict.ok ? null : x.verdict.reason, { type: "sect_exchange", offer: x.offer })} />
                </Panel>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      <Section id="tournament" title={T.sections.tournament} open={openSecs.tournament ?? false} onToggle={toggle}>
        <p>{T.tournamentLine}</p>
        {t.result !== "none" ? <p data-part="tournament-result">{T.tournamentDone(TOURNAMENT_RESULT_NAME[t.result])}</p> : null}
        {t.status === "between" || t.status === "fighting" ? <p className="trade-why">{T.tournamentWaiting}</p> : null}
        <button type="button" className="btn btn-primary" data-act="open-tournament" onClick={() => gameActions().openPanel({ id: "tournament", title: T.tournamentTitle })}>
          {T.tournamentOpen}
        </button>
      </Section>

      {view.departure ? (
        <Section id="leave" title={LEAVE_UI.title} open={openSecs.leave ?? false} onToggle={toggle}>
          <DepartureEntry view={view.departure} onOpen={setLeaving} />
        </Section>
      ) : null}
      {view.departure && leaving ? (
        (() => {
          const option = view.departure.options.find((o) => o.how === leaving);
          return option ? (
            <DepartureSheet
              sect={view.departure.sect}
              option={option}
              onClose={() => setLeaving(null)}
              onDone={() => {
                setLeaving(null);
                say();
              }}
            />
          ) : null;
        })()
      ) : null}
    </div>
  );
}

/** The sect yard's page (P4-04): one page. Before the exam it is the exam; after, everything a disciple does. */
export function SectScreen({ focus }: { focus: SectFocus }) {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? sectView(game, data) : null), [game]);
  const { note, say } = useNote(null);
  if (!game || !view) return null;
  if (view.rank === "none") {
    // The exam button names the sect it is for: the engine takes the exam of that sect and no other.
    const act = (sect: string) => {
      const store = gameActions();
      const exam = view.examChoices.find((x) => x.sect === sect);
      if (exam && !exam.verdict.ok) {
        store.refuse(exam.verdict.reason);
        say();
      } else store.perform({ type: "sect_exam", sect });
    };
    return <ExamPage view={view} note={note} act={act} />;
  }
  return <DiscipleHub view={view} note={note} say={say} focus={focus} />;
}
