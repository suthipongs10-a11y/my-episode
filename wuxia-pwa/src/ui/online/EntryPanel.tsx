import { ONLINE_TEXT } from "../text/online";
import { gameActions, useGame } from "../store/useGame";
import "../styles/online.css";

const PROBLEM_TEXT = {
  not_open: ONLINE_TEXT.notOpen,
  unreachable: ONLINE_TEXT.unreachable,
  server: ONLINE_TEXT.server,
  bad_token: ONLINE_TEXT.badToken,
} as const;

/**
 * What the player sees when the online world cannot be entered: why, in plain
 * words, with a way to try again and a way to play on without it. Shows nothing
 * unless the last try failed.
 */
export function EntryPanel({ withLocal = true }: { withLocal?: boolean }) {
  const entry = useGame((s) => s.online);
  if (entry.status !== "unavailable") return null;
  const store = gameActions();
  const badToken = entry.problem === "bad_token";
  return (
    <div className="online-entry" role="alert" data-problem={entry.problem}>
      <p>{PROBLEM_TEXT[entry.problem]}</p>
      {badToken ? (
        <button type="button" className="btn btn-primary btn-big" onClick={() => void store.newAccount()}>
          {ONLINE_TEXT.newAccount}
        </button>
      ) : (
        <button type="button" className="btn btn-primary btn-big" onClick={() => void store.enterOnline()}>
          {ONLINE_TEXT.retry}
        </button>
      )}
      {withLocal ? (
        <button type="button" className="btn btn-big" onClick={() => store.playLocal()}>
          {ONLINE_TEXT.playLocal}
        </button>
      ) : null}
    </div>
  );
}
