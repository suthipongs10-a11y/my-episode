interface BarProps {
  tone: "hp" | "qi" | "foe";
  /** 0 to 100. */
  percent: number;
  text: string;
  label: string;
}

// A bar that runs down, never jumps: the fill and a paler trail behind it are
// scaled, not resized, so it moves on the compositor and the trail lags a beat.
export function Bar({ tone, percent, text, label }: BarProps) {
  const ratio = Math.min(1, Math.max(0, percent / 100));
  return (
    <div
      className={`bar bar-${tone}`}
      role="meter"
      aria-label={label}
      aria-valuenow={Math.round(percent)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={text}
    >
      <div className="bar-trail" style={{ transform: `scaleX(${ratio})` }} />
      <div className="bar-fill" style={{ transform: `scaleX(${ratio})` }} />
      <span className="bar-text">{text}</span>
    </div>
  );
}
