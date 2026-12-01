import { useMemo, useState } from "react";
import { playerView } from "../../engine";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { ConfirmSheet } from "../components/Sheet";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { TESTER_P4 as TP4 } from "../text/phase4";
import {
  TESTER_BREAKTHROUGH_TEXT as TB,
  TESTER_EVENT_TEXT as TE,
  TESTER_FIGHT_TEXT as TF,
  TESTER_PEOPLE_TEXT as TP,
  TESTER_TEXT as T,
} from "../text/thai";

const COIN_STEPS = [100, 500, 1000, 5000] as const;
const FAIL_STEPS = [0, 1, 2, 3, 5] as const;
/** Every foundation quality of the data. */
const QUALITIES = data.realms.flatMap((r) => r.qualities ?? []);
/** Items worth a shortcut when checking the phase. Codes are shown on purpose: this panel is for testers. */
const QUICK_ITEMS = ["it_hunter_notes", "it_tomb_token", "w_iron_sword", "a_leather_armor", "acc_jade_pendant"] as const;

/**
 * Phase 4: each bundle is a few of the engine's own tester actions in a row, to reach one of the new
 * screens quickly. There is no tester action for a beast's bond or hunger; skipping days is how hunger comes.
 */
type Step = Parameters<ReturnType<typeof gameActions>["perform"]>[0];
const give = (item: string, qty: number): Step => ({ type: "tester_give_item", item, qty });
const P4_BUNDLES: { id: string; steps: Step[] }[] = [
  {
    id: "brew",
    steps: [
      { type: "tester_add_coins", amount: 1000 },
      give("mat_spirit_herb", 8),
      give("mat_snake_gall", 4),
      give("mat_iron_fang", 4),
      give("mat_beast_core_low", 4),
      give("mat_beast_core_mid", 4),
      give("mat_jade_antler", 2),
      give("mat_flame_fur", 2),
    ],
  },
  {
    id: "craft",
    steps: [
      { type: "tester_add_coins", amount: 1000 },
      give("mat_alpha_fang", 1),
      give("mat_iron_fang", 6),
      give("mat_black_carapace", 2),
      give("mat_mist_silk", 1),
      give("mat_flame_fur", 4),
      give("mat_beast_core_mid", 2),
      give("mat_snake_gall", 2),
      give("mat_spirit_herb", 2),
    ],
  },
  { id: "sect", steps: [{ type: "tester_set_realm", realm: 4 }, { type: "tester_add_coins", amount: 500 }, give("mat_beast_core_low", 10), give("mat_beast_core_mid", 6), give("pill_heal", 4), give("pill_qi", 4)] },
  { id: "foundation", steps: [{ type: "tester_set_realm", realm: 6 }, give("pill_foundation", 1), give("pill_foundation_mid", 1)] },
  { id: "pet", steps: [{ type: "tester_trigger_event", event: "t13_fire_chick_night" }] },
  { id: "food", steps: [give("it_pet_food", 12), give("mat_beast_core_low", 4), give("mat_flame_fur", 2), give("mat_spirit_herb", 2)] },
  { id: "hunger", steps: [{ type: "tester_next_day" }, { type: "tester_next_day" }, { type: "tester_next_day" }, { type: "tester_next_day" }] },
];

/** Relationship values on both sides of every level's edge (-20/-19, 9/10, 29/30, 59/60) and the ends. */
const RELATION_PRESETS = [-100, -21, -20, -19, 0, 9, 10, 29, 30, 59, 60, 100] as const;

/** Every story flag the game's own data names: the ones events set, clear or ask for. */
function knownFlags(): string[] {
  const found = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node === null || typeof node !== "object") return;
    for (const [k, v] of Object.entries(node)) {
      if ((k === "setFlag" || k === "clearFlag") && typeof v === "string") found.add(v);
      else if ((k === "flags" || k === "flagsNot") && Array.isArray(v)) v.forEach((f) => typeof f === "string" && found.add(f));
      else walk(v);
    }
  };
  walk(data.events);
  walk(data.realms);
  return [...found].sort();
}
const KNOWN_FLAGS = knownFlags();

// Opens only on a page whose address has ?dev=1 (the store refuses the screen
// and the actions otherwise). Everything goes through the engine's tester
// actions; nothing here edits the state.
export function TesterScreen() {
  const game = useGame((s) => s.game);
  const dev = useGame((s) => s.dev);
  const view = useMemo(() => (game ? playerView(game, data) : null), [game]);
  const [code, setCode] = useState("");
  const [qty, setQty] = useState("1");
  const [result, setResult] = useState<string[]>([]);
  const [erasing, setErasing] = useState(false);
  const [skillId, setSkillId] = useState("");
  const [foeId, setFoeId] = useState("");
  const [eventId, setEventId] = useState("");
  const [flag, setFlag] = useState("");
  const [npcId, setNpcId] = useState("");
  const [relation, setRelation] = useState("0");
  if (!dev || !game || !view) return null;

  const run = (action: Parameters<ReturnType<typeof gameActions>["perform"]>[0]) => {
    gameActions().perform(action);
    setResult(gameActions().narration?.lines ?? []);
  };

  const known = data.items.find((i) => i.id === code.trim());
  const qtyNumber = Number.parseInt(qty, 10);
  const qtyOk = Number.isInteger(qtyNumber) && qtyNumber > 0;
  const flagOk = flag !== "";
  const relationNumber = Number.parseInt(relation, 10);
  const relationOk = npcId !== "" && Number.isInteger(relationNumber);

  return (
    <div className="info-screen tester">
      <ScreenHeader title={T.title} backLabel={T.back} onBack={() => gameActions().go("play")} />
      <p className="bag-hint">{T.intro}</p>

      <Panel className="tester-section tester-result" label={T.lastResult} live>
        {result.length === 0 ? <p className="tester-note">{T.nothingYet}</p> : result.map((l, i) => <p key={`${i}-${l}`}>{l}</p>)}
      </Panel>

      <Panel className="tester-section">
        <h3>{T.coinsTitle}</h3>
        <div className="tester-grid four">
          {COIN_STEPS.map((n) => (
            <button key={n} type="button" className="btn btn-small" onClick={() => run({ type: "tester_add_coins", amount: n })}>
              {T.coinsAdd(n)}
            </button>
          ))}
        </div>
      </Panel>

      <Panel className="tester-section">
        <h3>{T.realmTitle}</h3>
        <p className="tester-note">{T.realmNow(game.realm, view.realm?.name ?? "")}</p>
        <div className="tester-grid four">
          {data.realms.map((realm) => (
            <button
              key={realm.order}
              type="button"
              className={`btn btn-small${game.realm === realm.order ? " btn-primary" : ""}`}
              aria-label={`${T.realmTitle} ${realm.order} ${realm.name}`}
              aria-pressed={game.realm === realm.order}
              onClick={() => run({ type: "tester_set_realm", realm: realm.order })}
            >
              {realm.order}
            </button>
          ))}
        </div>
      </Panel>

      <Panel className="tester-section">
        <h3>{TB.failsTitle}</h3>
        <p className="tester-note">{TB.failsNow(game.breakthroughFails)}</p>
        <div className="tester-grid four">
          {FAIL_STEPS.map((n) => (
            <button
              key={n}
              type="button"
              className={`btn btn-small${game.breakthroughFails === n ? " btn-primary" : ""}`}
              aria-pressed={game.breakthroughFails === n}
              onClick={() => run({ type: "tester_set_breakthrough_fails", count: n })}
            >
              {n}
            </button>
          ))}
        </div>
      </Panel>

      <Panel className="tester-section">
        <h3>{TB.foundationTitle}</h3>
        <p className="tester-note">
          {TB.foundationNow(QUALITIES.find((q) => q.id === game.foundation)?.name ?? TB.foundationNone)}
        </p>
        <div className="tester-grid four">
          <button
            type="button"
            className={`btn btn-small${game.foundation === null ? " btn-primary" : ""}`}
            aria-pressed={game.foundation === null}
            onClick={() => run({ type: "tester_set_foundation", quality: null })}
          >
            {TB.foundationNone}
          </button>
          {QUALITIES.map((q) => (
            <button
              key={q.id}
              type="button"
              className={`btn btn-small${game.foundation === q.id ? " btn-primary" : ""}`}
              aria-pressed={game.foundation === q.id}
              onClick={() => run({ type: "tester_set_foundation", quality: q.id })}
            >
              {q.name}
            </button>
          ))}
        </div>
      </Panel>

      <Panel className="tester-section">
        <h3>{T.itemTitle}</h3>
        <label className="field">
          <span>{T.itemCode}</span>
          <input
            className="input"
            value={code}
            list="tester-items"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        <datalist id="tester-items">
          {data.items.map((i) => (
            <option key={i.id} value={i.id} label={i.name} />
          ))}
        </datalist>
        <label className="field">
          <span>{T.itemQty}</span>
          <input
            className="input"
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ""))}
          />
        </label>
        <p className="tester-note">{code.trim() === "" ? "" : known ? T.itemKnown(known.name) : T.itemUnknown}</p>
        <button
          type="button"
          className={`btn btn-primary${known && qtyOk ? "" : " is-blocked"}`}
          aria-disabled={!(known && qtyOk)}
          onClick={() => known && qtyOk && run({ type: "tester_give_item", item: known.id, qty: qtyNumber })}
        >
          {T.itemGive}
        </button>
        <p className="tester-note">{T.itemQuick}</p>
        <div className="tester-chips">
          {QUICK_ITEMS.map((id) => (
            <button key={id} type="button" className="btn btn-small chip" onClick={() => setCode(id)}>
              {id}
            </button>
          ))}
        </div>
      </Panel>

      <Panel className="tester-section" label={TP4.title}>
        <h3>{TP4.title}</h3>
        <p className="tester-note">{TP4.note}</p>
        <div className="tester-chips">
          {P4_BUNDLES.map((b) => (
            <button
              key={b.id}
              type="button"
              className="btn btn-small chip"
              data-bundle={b.id}
              onClick={() => {
                for (const step of b.steps) if (!gameActions().perform(step)) break;
                setResult(gameActions().narration?.lines ?? []);
              }}
            >
              {TP4.bundle[b.id as keyof typeof TP4.bundle]}
            </button>
          ))}
        </div>
      </Panel>

      <Panel className="tester-section">
        <h3>{TF.teachTitle}</h3>
        <select className="input" aria-label={TF.teachTitle} value={skillId} onChange={(e) => setSkillId(e.target.value)}>
          <option value="">{TF.teachPick}</option>
          {data.skills.flatMap((sk) =>
            sk.owner === "player" ? [<option key={sk.id} value={sk.id}>{`${sk.name}${game.skills.includes(sk.id) ? ` · ${TF.learned}` : ""}`}</option>] : [],
          )}
        </select>
        <button
          type="button"
          className={`btn btn-primary${skillId === "" ? " is-blocked" : ""}`}
          aria-disabled={skillId === ""}
          onClick={() => skillId !== "" && run({ type: "tester_learn_skill", skill: skillId })}
        >
          {TF.teach}
        </button>
      </Panel>

      <Panel className="tester-section">
        <h3>{TF.fightTitle}</h3>
        <select className="input" aria-label={TF.fightTitle} value={foeId} onChange={(e) => setFoeId(e.target.value)}>
          <option value="">{TF.fightPick}</option>
          {data.monsters.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`btn btn-primary${foeId === "" ? " is-blocked" : ""}`}
          aria-disabled={foeId === ""}
          onClick={() => foeId !== "" && run({ type: "tester_start_fight", monster: foeId })}
        >
          {TF.fight}
        </button>
      </Panel>

      <Panel className="tester-section">
        <h3>{TE.eventTitle}</h3>
        {data.events.length === 0 ? <p className="tester-note">{TE.eventNone}</p> : null}
        <select className="input" aria-label={TE.eventTitle} value={eventId} onChange={(e) => setEventId(e.target.value)}>
          <option value="">{TE.eventPick}</option>
          {data.events.map((ev) => (
            <option key={ev.id} value={ev.id}>{`${ev.title} · ${ev.id}`}</option>
          ))}
        </select>
        <button
          type="button"
          className={`btn btn-primary${eventId === "" ? " is-blocked" : ""}`}
          aria-disabled={eventId === ""}
          onClick={() => {
            if (eventId === "") return;
            run({ type: "tester_trigger_event", event: eventId });
            if (gameActions().game?.pendingEvent) gameActions().go("play");
          }}
        >
          {TE.trigger}
        </button>
      </Panel>

      <Panel className="tester-section">
        <h3>{TE.flagTitle}</h3>
        <p className="tester-note">{TE.flagNow(game.flags.join(" "))}</p>
        <select className="input" aria-label={TE.flagTitle} value={flag} onChange={(e) => setFlag(e.target.value)}>
          <option value="">{TP.flagPick}</option>
          <optgroup label={TP.flagSetGroup}>
            {game.flags.map((f) => (
              <option key={`on-${f}`} value={f}>
                {f}
              </option>
            ))}
          </optgroup>
          <optgroup label={TP.flagKnownGroup}>
            {KNOWN_FLAGS.filter((f) => !game.flags.includes(f)).map((f) => (
              <option key={`known-${f}`} value={f}>
                {f}
              </option>
            ))}
          </optgroup>
        </select>
        <div className="tester-grid">
          <button
            type="button"
            className={`btn btn-small${flagOk ? "" : " is-blocked"}`}
            aria-disabled={!flagOk}
            onClick={() => flagOk && run({ type: "tester_set_flag", flag })}
          >
            {TE.flagSet}
          </button>
          <button
            type="button"
            className={`btn btn-small${flagOk ? "" : " is-blocked"}`}
            aria-disabled={!flagOk}
            onClick={() => flagOk && run({ type: "tester_clear_flag", flag })}
          >
            {TE.flagClear}
          </button>
        </div>
      </Panel>

      <Panel className="tester-section">
        <h3>{TE.relationTitle}</h3>
        <select className="input" aria-label={TE.relationTitle} value={npcId} onChange={(e) => setNpcId(e.target.value)}>
          <option value="">{TE.relationPick}</option>
          {data.npcs.map((n) => (
            <option key={n.id} value={n.id}>{`${n.name} · ${game.relations[n.id] ?? 0}`}</option>
          ))}
        </select>
        <p className="tester-note">{TP.relationSteps}</p>
        <div className="tester-chips">
          {RELATION_PRESETS.map((v) => (
            <button
              key={v}
              type="button"
              className={`btn btn-small chip${relationNumber === v ? " btn-primary" : ""}`}
              data-relation-preset={v}
              onClick={() => setRelation(String(v))}
            >
              {v}
            </button>
          ))}
        </div>
        <label className="field">
          <span>{TE.relationValue}</span>
          <input
            className="input"
            inputMode="numeric"
            value={relation}
            onChange={(e) => setRelation(e.target.value.replace(/[^0-9-]/g, ""))}
          />
        </label>
        <button
          type="button"
          className={`btn btn-primary${relationOk ? "" : " is-blocked"}`}
          aria-disabled={!relationOk}
          onClick={() => relationOk && run({ type: "tester_set_relation", npc: npcId, value: relationNumber })}
        >
          {TE.relationSet}
        </button>
      </Panel>

      <Panel className="tester-section">
        <h3>{T.dayTitle}</h3>
        <button type="button" className="btn" onClick={() => run({ type: "tester_next_day" })}>
          {T.nextDay}
        </button>
      </Panel>

      <Panel className="tester-section">
        <h3>{T.eraseTitle}</h3>
        <button type="button" className="btn" onClick={() => setErasing(true)}>
          {T.erase}
        </button>
      </Panel>

      {erasing ? (
        <ConfirmSheet
          title={T.eraseConfirm}
          body={T.eraseBody}
          yes={T.eraseYes}
          no={T.eraseNo}
          onYes={() => {
            setErasing(false);
            void gameActions().eraseSave();
          }}
          onNo={() => setErasing(false)}
        />
      ) : null}
    </div>
  );
}
