import type { Job, JobOutputs, JobStatus, Settings, SettingsResponse, Summary } from "./types";

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "";

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

const THAI_ERRORS: Record<string, string> = {
  unauthorized: "ยังไม่ได้เข้าสู่ระบบ หรือเซสชันหมดอายุ ลองโหลดหน้านี้ใหม่",
  not_configured: "เซิร์ฟเวอร์ยังตั้งค่าไม่ครบ ตรวจการตั้งค่า Cloudflare Access ของ Worker",
  conflict: "สถานะของงานเปลี่ยนไปแล้ว ลองรีเฟรชแล้วทำใหม่",
  forbidden: "ไม่มีสิทธิ์ทำรายการนี้",
  invalid: "ข้อมูลที่กรอกไม่ถูกต้อง",
  not_found: "ไม่พบรายการนี้",
};

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      credentials: "include",
      headers: method === "GET" ? {} : { "content-type": "application/json", "x-forge-request": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network", "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่");
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // Access login pages and proxies answer with HTML.
  }
  if (!res.ok || data === null) {
    const code = (data as { error?: string } | null)?.error ?? (res.status === 401 || data === null ? "unauthorized" : "internal");
    throw new ApiError(res.status, code, THAI_ERRORS[code] ?? "เกิดข้อผิดพลาดที่เซิร์ฟเวอร์ ลองใหม่อีกครั้ง");
  }
  return data as T;
}

export const api = {
  summary: () => call<Summary>("GET", "/summary"),
  jobs: (status?: JobStatus) => call<{ jobs: Job[] }>("GET", `/jobs${status ? `?status=${status}` : ""}`).then((r) => r.jobs),
  job: (id: string) => call<{ job: Job }>("GET", `/jobs/${encodeURIComponent(id)}`).then((r) => r.job),
  outputs: (id: string) => call<{ outputs: JobOutputs | null }>("GET", `/jobs/${encodeURIComponent(id)}/outputs`).then((r) => r.outputs),
  approve: (id: string, capUsd: number) => call<{ job: Job }>("POST", `/jobs/${encodeURIComponent(id)}/approve`, { cap_usd: capUsd }).then((r) => r.job),
  reject: (id: string) => call<{ job: Job }>("POST", `/jobs/${encodeURIComponent(id)}/reject`).then((r) => r.job),
  cancel: (id: string) => call<{ job: Job }>("POST", `/jobs/${encodeURIComponent(id)}/cancel`).then((r) => r.job),
  settings: () => call<SettingsResponse>("GET", "/settings"),
  saveSettings: (patch: Partial<{ monthly_budget_usd: number; allowed_repos: string[]; kill_switch: boolean; cap_multiplier: number }>) =>
    call<{ settings: Settings }>("PUT", "/settings", patch).then((r) => r.settings),
};
