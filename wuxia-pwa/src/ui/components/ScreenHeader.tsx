interface ScreenHeaderProps {
  title: string;
  /** Text of the back button. Omit for none. */
  backLabel?: string;
  onBack?: () => void;
}

export function ScreenHeader({ title, backLabel, onBack }: ScreenHeaderProps) {
  return (
    <div className="screen-header">
      <h2>{title}</h2>
      {onBack ? (
        <button type="button" className="btn btn-small" onClick={onBack}>
          {backLabel ?? "กลับ"}
        </button>
      ) : null}
    </div>
  );
}
