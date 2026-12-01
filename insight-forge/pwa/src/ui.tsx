import type { ReactNode } from "react";
import { STATUS_LABEL } from "./format";
import type { Job, JobStatus } from "./types";

const TONE: Record<JobStatus, string> = {
  proposed: "warn", approved: "info", running: "info", succeeded: "ok",
  failed: "bad", budget_stopped: "bad", cancelled: "mute", rejected: "mute", expired: "mute",
};

export function StatusChip({ status }: { status: JobStatus }) {
  return <span className={`chip chip-${TONE[status]}`}>{STATUS_LABEL[status]}</span>;
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "bad" | "ok"; children: ReactNode }) {
  return <div className={`notice notice-${tone}`} role={tone === "bad" ? "alert" : "status"}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Loading() {
  return <p className="empty" aria-live="polite">กำลังโหลด…</p>;
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Progress({ job }: { job: Job }) {
  const p = job.progress;
  if (!p || p.total <= 0) return null;
  const pct = Math.min(100, Math.round((p.done / p.total) * 100));
  return (
    <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="ความคืบหน้า">
      <div className="progress-bar" style={{ width: `${pct}%` }} />
      <span className="progress-text">{p.done}/{p.total}</span>
    </div>
  );
}

export function PageTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <header className="page-title">
      <h1>{title}</h1>
      {sub && <p>{sub}</p>}
    </header>
  );
}
