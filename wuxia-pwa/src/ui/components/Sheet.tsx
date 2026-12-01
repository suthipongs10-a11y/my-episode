import { type ReactNode, useEffect, useRef } from "react";

interface SheetProps {
  /** Names the sheet for screen readers. */
  label: string;
  onClose: () => void;
  children: ReactNode;
}

// A sheet that slides up from the bottom of the column over a dimmed screen.
// Touching the dim part, or pressing Escape, closes it. It sits inside .app, so
// the status bar stays visible above it.
export function Sheet({ label, onClose, children }: SheetProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="sheet-layer">
      <div className="sheet-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={ref}>
        {children}
      </div>
    </div>
  );
}

interface ConfirmSheetProps {
  title: string;
  body?: string;
  yes: string;
  no: string;
  onYes: () => void;
  onNo: () => void;
}

/** Asks one question with two big buttons. The answer is never pre-chosen by a stray tap on the dim part: that means "no". */
export function ConfirmSheet({ title, body, yes, no, onYes, onNo }: ConfirmSheetProps) {
  return (
    <Sheet label={title} onClose={onNo}>
      <h3 className="sheet-title">{title}</h3>
      {body ? <p className="sheet-body">{body}</p> : null}
      <div className="sheet-buttons">
        <button type="button" className="btn btn-primary" onClick={onYes}>
          {yes}
        </button>
        <button type="button" className="btn" onClick={onNo}>
          {no}
        </button>
      </div>
    </Sheet>
  );
}
