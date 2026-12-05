import type { ReactNode } from "react";

interface ScreenHeaderProps {
  title: string;
  /** ON-02: a small picture before the title (a sect's crest). */
  icon?: ReactNode;
  /** Text of the back button. Omit for none. */
  backLabel?: string;
  onBack?: () => void;
}

export function ScreenHeader({ title, icon, backLabel, onBack }: ScreenHeaderProps) {
  return (
    <div className="screen-header">
      <h2>
        {icon}
        {title}
      </h2>
      {onBack ? (
        <button type="button" className="btn btn-small" onClick={onBack}>
          {backLabel ?? "กลับ"}
        </button>
      ) : null}
    </div>
  );
}
