// ON-08: the pieces of the stable's screen. They draw the engine's views
// (stableView / keptPetView); nothing here decides a rule.
import { useMemo } from "react";
import { type PetGrade, type PetView, keptPetView } from "../../engine";
import { Art } from "../components/Art";
import { Meter } from "../components/Meter";
import { NoteBox, VerdictButton, Why, useNote } from "../components/Parts";
import { Sheet } from "../components/Sheet";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { GRADE_CARE, GRADE_NAME, STABLE_UI as T } from "../text/stable";
import { bondLevelName, itemNameOf, petAbilityLine } from "../text/thai";

/** The grade as a small tag; each grade has its own colour and always its name too. */
export function GradeBadge({ grade }: { grade: PetGrade }) {
  return (
    <span className={`grade-badge grade-${grade}`} data-grade={grade} title={GRADE_CARE[grade]}>
      {GRADE_NAME[grade]}
    </span>
  );
}

/** One beast of the stable. */
export function BeastCard({
  v,
  onFeed,
  onRelease,
  onDetail,
}: {
  v: PetView;
  onFeed: () => void;
  onRelease: () => void;
  onDetail: () => void;
}) {
  const store = gameActions();
  return (
    <li>
      <article className={`panel beast-card grade-edge-${v.grade}${v.following ? " is-following" : ""}`} data-beast={v.key} data-pet={v.id}>
        <div className="beast-head">
          <Art path={v.art} alt={v.pet.name} className="beast-img" />
          <div className="beast-title">
            <strong data-part="beast-name">{v.pet.name}</strong>
            <span className="beast-tags">
              <GradeBadge grade={v.grade} />
              {v.following ? <span className="beast-tag is-follow">{T.following}</span> : null}
              {v.sulking ? <span className="beast-tag is-bad">{T.sulking}</span> : v.hungry ? <span className="beast-tag is-bad">{T.hungry}</span> : null}
            </span>
            <small>
              {v.grown ? T.formGrown : T.formYoung} · {T.bondLine(v.level, v.maxLevel, bondLevelName(v.level))}
            </small>
          </div>
        </div>
        <Meter
          label="ความผูกพัน"
          tone="cultivation"
          value={v.next === null ? 1 : v.bond - v.from}
          max={v.next === null ? 1 : v.next - v.from}
          text={T.bondText(v.bond, v.next)}
        />
        <p className="beast-ability">
          <strong>{v.pet.ability.desc}</strong>
          <small>{petAbilityLine(v.ability)}</small>
        </p>
        {v.pet.care?.onlyLikes ? <p className="bt-note">{T.onlyLikes}</p> : null}
        {v.sulking && v.sulkUntil !== null ? (
          <p className="trade-why" data-part="sulk-why">
            {T.sulkWhy(v.sulkUntil)}
          </p>
        ) : v.hungry ? (
          <p className="trade-why">{T.hungryWhy}</p>
        ) : (
          <p className="bt-note">{T.feedState(v.hungryIn, v.fedToday)}</p>
        )}
        {!v.follow.ok && v.follow.reason.code !== "already_following" ? <Why verdict={v.follow} /> : null}
        <div className="beast-actions">
          {!v.following ? (
            <VerdictButton
              verdict={v.follow}
              label={T.follow}
              tag={`follow-${v.key}`}
              onPress={() => {
                if (v.follow.ok) store.perform({ type: "pet_follow", pet: v.key });
                else store.refuse(v.follow.reason);
              }}
            />
          ) : (
            <button type="button" className="btn trade-button" data-act={`detail-${v.key}`} onClick={onDetail}>
              {T.detail}
            </button>
          )}
          <button type="button" className="btn trade-button" data-act={`feed-${v.key}`} onClick={onFeed}>
            {T.feed}
          </button>
          <VerdictButton
            verdict={v.release}
            label={T.release}
            tag={`release-${v.key}`}
            className="btn-plain"
            onPress={() => {
              if (v.release.ok) onRelease();
              else store.refuse(v.release.reason);
            }}
          />
        </div>
      </article>
    </li>
  );
}

/** Choose what to feed one beast: what it likes first, then what is carried. */
export function FeedSheet({ beastKey, onClose }: { beastKey: number; onClose: () => void }) {
  const game = useGame((s) => s.game);
  const v = useMemo(() => {
    const ps = game?.pets.find((p) => p.key === beastKey);
    return game && ps ? keptPetView(game, data, ps) : null;
  }, [game, beastKey]);
  const { note, say } = useNote(null);
  if (!v) return null;
  const foods = [...v.foods].sort((a, b) => Number(b.have > 0) - Number(a.have > 0) || Number(b.liked) - Number(a.liked));
  const anyHave = foods.some((f) => f.have > 0);
  return (
    <Sheet label={T.feedTitle(v.pet.name)} onClose={onClose}>
      <h3 className="sheet-title">{T.feedTitle(v.pet.name)}</h3>
      <p className="sheet-body">{T.feedNote}</p>
      <p className="exam-now" data-part="feed-quota">
        {v.feedLeft > 0 ? T.feedQuota(v.feedLeft, v.feedLimit) : T.feedFull}
      </p>
      {note ? <NoteBox note={note} /> : null}
      {!anyHave ? <p className="trade-why">{T.feedNoneHave}</p> : null}
      <ul className="bag-list feed-list">
        {foods.map((f) => (
          <li key={f.item} className="feed-row" data-food={f.item}>
            <Art path={data.items.find((i) => i.id === f.item)?.art ?? ""} alt="" className="icon icon-48" />
            <div className="trade-text">
              <strong>{itemNameOf(data, f.item)}</strong>
              {f.liked ? (
                <span className="beast-tag is-follow feed-liked" data-part="liked">
                  ★ {T.feedLiked}
                </span>
              ) : null}
              <small>
                {T.feedPoints(f.points)}
                {f.gain !== f.points ? ` · ${T.feedGain(f.gain)}` : ""} · {T.feedHave(f.have)}
              </small>
              <Why verdict={f.verdict} />
            </div>
            <VerdictButton
              verdict={f.verdict}
              label={T.feedGo}
              tag={`feed-${f.item}`}
              onPress={() => {
                const store = gameActions();
                if (!f.verdict.ok) store.refuse(f.verdict.reason);
                else store.perform(v.following ? { type: "feed_pet", item: f.item } : { type: "feed_pet", item: f.item, pet: v.key });
                // The stable tells the feeding in its own note; the beast's page has no beat to show.
                store.finishPetBeat();
                say();
              }}
            />
          </li>
        ))}
      </ul>
      <div className="sheet-buttons">
        <button type="button" className="btn" onClick={onClose}>
          {T.close}
        </button>
      </div>
    </Sheet>
  );
}
