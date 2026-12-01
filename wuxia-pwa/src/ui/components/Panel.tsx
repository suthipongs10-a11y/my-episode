import type { ReactNode } from "react";

interface PanelProps {
  children: ReactNode;
  className?: string;
  /** Names the panel for screen readers when it has no heading. */
  label?: string;
  live?: boolean;
}

// A wooden frame around a sheet of paper. Every block of reading text sits in one.
export function Panel({ children, className, label, live }: PanelProps) {
  return (
    <section
      className={`panel${className ? ` ${className}` : ""}`}
      aria-label={label}
      aria-live={live ? "polite" : undefined}
    >
      {children}
    </section>
  );
}
