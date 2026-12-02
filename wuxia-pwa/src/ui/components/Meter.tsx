interface MeterProps {
  label: string;
  value: number;
  max: number;
  tone: "hp" | "qi" | "cultivation" | "cold";
  /** Text inside the bar. Defaults to "label value/max". */
  text?: string;
  /** A thin bar for the top bar. */
  thin?: boolean;
  /** Drawn full whatever the numbers (the last step has no target). */
  full?: boolean;
}

// A bar with its numbers written on it, so it reads without a legend.
export function Meter({ label, value, max, tone, text, thin, full }: MeterProps) {
  const ratio = full ? 1 : max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div
      className={`meter meter-${tone}${thin ? " meter-thin" : ""}`}
      role="meter"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
      data-ratio={ratio}
    >
      <div className="meter-fill" style={{ width: `${ratio * 100}%` }} />
      <span className="meter-text">{text ?? `${label} ${value}/${max}`}</span>
    </div>
  );
}
