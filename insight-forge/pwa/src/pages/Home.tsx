import { useEffect, useState } from "react";
import { api, call } from "../api";
import { usd } from "../format";
import { usePolling } from "../hooks";
import { Empty, Loading, Notice, PageTitle, Progress } from "../ui";

const BILLING_URL = (import.meta.env.VITE_CONSOLE_BILLING_URL as string | undefined) ?? "https://platform.claude.com/settings/billing";

export function Home() {
  const { data, error, loading } = usePolling(api.summary);
  if (loading && !data) return <Loading />;
  if (!data) return <Notice tone="bad">{error}</Notice>;

  const { budget, counts, running, pricing, notify } = data;
  const cap = budget.enforced_cap_micro;
  const pct = cap > 0 ? Math.min(100, Math.round((budget.spent_micro / cap) * 100)) : 0;
  const pricingUnset = pricing.age_days === null;
  const pricingStale = pricing.age_days !== null && pricing.age_days > 30;

  return (
    <>
      <PageTitle title="Insight Forge" sub={data.owner ?? undefined} />
      {error && <Notice tone="warn">{error}</Notice>}
      {budget.kill_switch && <Notice tone="bad">สวิตช์หยุดทั้งหมดเปิดอยู่ ระบบไม่เรียก Claude API จนกว่าจะปิดในหน้าตั้งค่า</Notice>}
      {!notify.configured && <Notice tone="warn">ยังไม่ได้ตั้งอีเมลแจ้งเตือน ระบบจะไม่ส่งอีเมลเมื่อมีงานรออนุมัติหรืองานจบ</Notice>}
      {notify.last_error && (
        <Notice tone="warn">
          อีเมลแจ้งเตือนฉบับล่าสุด ({notify.last_error.kind === "proposed" ? "งานรออนุมัติ" : "งานจบ"}) ส่งไม่สำเร็จ รหัส {notify.last_error.code} ตรวจการตั้งค่า Email Sending ใน Cloudflare
        </Notice>
      )}
      {pricingUnset && <Notice tone="warn">ยังไม่ได้กรอกตารางราคา งานที่เรียกโมเดลจะรันไม่ได้จนกว่าจะกรอก config/pricing.json</Notice>}
      {pricingStale && <Notice tone="warn">ตารางราคาอัปเดตล่าสุด {pricing.age_days} วันที่แล้ว ควรตรวจกับหน้าราคาของ Claude</Notice>}

      <section className="card">
        <h2>งบเดือนนี้</h2>
        <div className="budget-figures">
          <div>
            <span className="figure">{usd(budget.spent_micro)}</span>
            <span className="figure-label">ใช้ไป</span>
          </div>
          <div>
            <span className="figure">{usd(budget.remaining_micro)}</span>
            <span className="figure-label">คงเหลือโดยประมาณ</span>
          </div>
        </div>
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="สัดส่วนงบที่ใช้ไป">
          <div className={`progress-bar ${pct >= 90 ? "progress-bad" : ""}`} style={{ width: `${pct}%` }} />
          <span className="progress-text">{pct}% ของ {usd(cap)}</span>
        </div>
        <p className="hint">
          ระบบหยุดเรียก Claude API เองเมื่อยอดเดือนนี้ถึง {usd(cap)}
          {budget.budget_micro === 0 || cap === budget.hard_cap_micro ? " (เพดานแข็งที่ล็อกไว้)" : ` (เพดานแข็ง ${usd(budget.hard_cap_micro)})`}
        </p>
        <p className="hint">
          ยอดในแอปนี้เป็นค่าประมาณจากสมุดบัญชีของ Forge ยอดเครดิตจริงดูที่{" "}
          <a href={BILLING_URL} target="_blank" rel="noreferrer">หน้า Billing ของ Claude Console</a>
        </p>
      </section>

      <ServiceUsage />

      <a className={`big-link ${counts.proposed > 0 ? "big-link-warn" : ""}`} href="#/pending">
        <span className="big-count">{counts.proposed}</span>
        <span>งานรออนุมัติ</span>
        <span aria-hidden="true">›</span>
      </a>

      <nav className="shortcuts" aria-label="ทางลัด">
        <a className="btn btn-primary" href="#/order">สั่งงาน</a>
        <a className="btn" href="#/jobs">งานทั้งหมด</a>
        <a className="btn" href="#/results">ผลลัพธ์</a>
        <a className="btn" href="#/settings">ตั้งค่า</a>
      </nav>

      <section className="card">
        <h2>กำลังรัน ({running.length})</h2>
        {running.length === 0 ? (
          <Empty>ไม่มีงานที่กำลังรัน</Empty>
        ) : (
          <ul className="list">
            {running.map((j) => (
              <li key={j.id}>
                <a href="#/jobs" className="list-link">
                  <strong>{j.title}</strong>
                  <span className="hint">{j.type} · ใช้ไป {usd(j.spent_micro)} จากเพดาน {usd(j.cap_micro)}</span>
                  <Progress job={j} />
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

interface ServiceRow { service: string; unit: "credits" | "usd_micro"; spent: number; cap: number }

const SERVICE_NAME: Record<string, string> = { meshy: "Meshy (3 มิติ, สไปรต์)", gemini: "Gemini (ภาพ)", cartesia: "Cartesia (เสียง)" };

/** This month's spending on the outside services, each against its own ceiling. */
function ServiceUsage() {
  const [rows, setRows] = useState<ServiceRow[] | null>(null);
  useEffect(() => {
    call<{ services: ServiceRow[] }>("GET", "/services/usage").then((r) => setRows(r.services), () => setRows(null));
  }, []);
  if (!rows) return null;
  const show = (r: ServiceRow, v: number) => (r.unit === "usd_micro" ? usd(v) : `${v.toLocaleString("th-TH")} เครดิต`);
  return (
    <section className="card">
      <h2>บริการภายนอกเดือนนี้</h2>
      <ul className="list">
        {rows.map((r) => {
          const pct = r.cap > 0 ? Math.min(100, Math.round((r.spent / r.cap) * 100)) : 100;
          return (
            <li key={r.service}>
              <strong>{SERVICE_NAME[r.service] ?? r.service}</strong>
              <span className="hint"> {show(r, r.spent)} จากเพดาน {show(r, r.cap)}{r.cap === 0 ? " (ยังไม่ได้ตั้งเพดาน ใช้ไม่ได้)" : ""}</span>
              <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`สัดส่วนที่ใช้ของ ${r.service}`}>
                <div className={`progress-bar ${pct >= 90 ? "progress-bad" : ""}`} style={{ width: `${pct}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="hint">เพดานรายเดือนของแต่ละบริการเปลี่ยนได้เฉพาะตอน deploy (wrangler.toml) ไม่นับรวมในงบ Claude</p>
    </section>
  );
}
