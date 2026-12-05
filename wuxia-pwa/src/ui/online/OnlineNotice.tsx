import { ONLINE_TEXT } from "../text/online";
import { gameActions, useGame } from "../store/useGame";
import "../styles/online.css";

/**
 * Shown over any screen when an online action got no answer. The action was not
 * recorded; nothing is sent again until the player taps to retry.
 */
export function OnlineNotice() {
  const issue = useGame((s) => s.netIssue);
  const busy = useGame((s) => s.busy);
  // An answer that is slow in coming says so (the pill fades in after a moment), on every screen, the fight too.
  if (!issue && busy) {
    return (
      <div className="online-wait" role="status">
        {ONLINE_TEXT.stillWaiting}
      </div>
    );
  }
  if (!issue) return null;
  const store = gameActions();
  const text = issue.kind === "network" ? ONLINE_TEXT.netDown : issue.kind === "server" ? ONLINE_TEXT.serverDown : ONLINE_TEXT.authDown;
  return (
    <div className="online-notice" role="alert" data-issue={issue.kind}>
      <p>{text}</p>
      <div className="online-notice-buttons">
        {issue.kind === "auth" ? (
          <button type="button" className="btn btn-primary" onClick={() => store.leaveOnline()}>
            {ONLINE_TEXT.backToTitle}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-primary" onClick={() => store.retryAction()}>
              {ONLINE_TEXT.retry}
            </button>
            <button type="button" className="btn" onClick={() => store.dismissIssue()}>
              {ONLINE_TEXT.dismiss}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
