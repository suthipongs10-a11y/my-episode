import { useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { MODEL_LABEL, usd } from "../format";
import { usePolling } from "../hooks";
import { Loading, Notice, PageTitle } from "../ui";

const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const price = (n: number | null) => (n === null ? "–" : `$${n}`);

export function Settings() {
  const { data, error, loading, reload } = usePolling(api.settings, 60_000);
  const [budget, setBudget] = useState("");
  const [multiplier, setMultiplier] = useState("");
  const [newRepo, setNewRepo] = useState("");
  const [confirmKill, setConfirmKill] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const s = data?.settings;
  useEffect(() => {
    if (s) {
      setBudget((s.monthly_budget_micro / 1_000_000).toString());
      setMultiplier(s.cap_multiplier.toString());
    }
  }, [s?.monthly_budget_micro, s?.cap_multiplier]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !data) return <Loading />;
  if (!data || !s) return <Notice tone="bad">{error}</Notice>;

  const save = async (patch: Parameters<typeof api.saveSettings>[0], ok: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await api.saveSettings(patch);
      setMessage({ tone: "ok", text: ok });
      reload();
    } catch (e) {
      setMessage({ tone: "bad", text: e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง" });
    } finally {
      setBusy(false);
      setConfirmKill(false);
    }
  };

  const budgetNum = Number(budget);
  const multNum = Number(multiplier);
  const hardCapUsd = data.monthly_hard_cap_micro / 1_000_000;
  const budgetValid = budget.trim() !== "" && Number.isFinite(budgetNum) && budgetNum >= 0 && budgetNum <= hardCapUsd;
  const multValid = Number.isFinite(multNum) && multNum >= 1 && multNum <= 10;
  const repoValid = REPO_RE.test(newRepo.trim());
  const { pricing, pricing_age_days: age } = data;

  return (
    <>
      <PageTitle title="ตั้งค่า" />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <section className={`card ${s.kill_switch ? "card-danger" : ""}`}>
        <h2>สวิตช์หยุดทั้งหมด</h2>
        <p className="hint">
          {s.kill_switch ? "เปิดอยู่: ระบบปฏิเสธการเรียก Claude API ของทุกงาน" : "ปิดอยู่: งานที่อนุมัติแล้วเรียก Claude API ได้ตามเพดานของแต่ละงาน"}
        </p>
        <div className="actions">
          {s.kill_switch ? (
            <button className="btn" disabled={busy} onClick={() => save({ kill_switch: false }, "ปิดสวิตช์หยุดแล้ว งานเรียก API ได้ตามปกติ")}>ปิดสวิตช์ ให้งานรันต่อได้</button>
          ) : confirmKill ? (
            <>
              <button className="btn" onClick={() => setConfirmKill(false)}>ย้อนกลับ</button>
              <button className="btn btn-danger" disabled={busy} onClick={() => save({ kill_switch: true }, "หยุดการเรียก API ทุกงานแล้ว")}>ยืนยันหยุดทุกงาน</button>
            </>
          ) : (
            <button className="btn btn-danger" onClick={() => setConfirmKill(true)}>หยุดการเรียก API ทุกงาน</button>
          )}
        </div>
      </section>

      <section className="card">
        <h2>งบและเพดาน</h2>
        <label className="field">
          <span>งบรายเดือน (USD)</span>
          <input type="number" inputMode="decimal" min="0" max={hardCapUsd} step="1" value={budget} onChange={(e) => setBudget(e.target.value)} aria-invalid={!budgetValid} />
        </label>
        {!budgetValid && <p className="field-error">กรอกงบตั้งแต่ 0 ถึง {usd(data.monthly_hard_cap_micro)}</p>}
        <p className="hint">
          เพดานแข็งรายเดือน {usd(data.monthly_hard_cap_micro)} ล็อกไว้ตอน deploy แก้จากแอปนี้ไม่ได้ เมื่อยอดใช้ของเดือนถึงเพดาน ระบบหยุดเรียก Claude API ทุกงาน
          งบที่ตั้งตรงนี้ลดเพดานลงได้ แต่เพิ่มเกินนี้ไม่ได้
        </p>
        <label className="field">
          <span>ค่าเริ่มต้นของเพดานต่องาน (เท่าของราคาประเมินสูงสุด)</span>
          <input type="number" inputMode="decimal" min="1" max="10" step="0.1" value={multiplier} onChange={(e) => setMultiplier(e.target.value)} aria-invalid={!multValid} />
        </label>
        {!multValid && <p className="field-error">กรอกค่าระหว่าง 1 ถึง 10</p>}
        <div className="actions">
          <button className="btn btn-primary" disabled={busy || !budgetValid || !multValid}
            onClick={() => save({ monthly_budget_usd: budgetNum, cap_multiplier: multNum }, "บันทึกงบและเพดานแล้ว")}>
            บันทึก
          </button>
        </div>
      </section>

      <section className="card">
        <h2>repo ที่อนุญาต</h2>
        {s.allowed_repos.length === 0 ? (
          <p className="hint">ยังไม่มี repo ที่อนุญาต Claude จะเสนองานไม่ได้จนกว่าจะเพิ่มอย่างน้อยหนึ่ง repo</p>
        ) : (
          <ul className="list">
            {s.allowed_repos.map((r) => (
              <li key={r} className="repo-row">
                <code>{r}</code>
                <button className="btn btn-small" disabled={busy}
                  onClick={() => save({ allowed_repos: s.allowed_repos.filter((x) => x !== r) }, `นำ ${r} ออกแล้ว`)}>
                  นำออก
                </button>
              </li>
            ))}
          </ul>
        )}
        <label className="field">
          <span>เพิ่ม repo (owner/name)</span>
          <input type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="owner/wuxia-game" value={newRepo} onChange={(e) => setNewRepo(e.target.value)} />
        </label>
        <div className="actions">
          <button className="btn" disabled={busy || !repoValid}
            onClick={() => save({ allowed_repos: [...s.allowed_repos, newRepo.trim()] }, `เพิ่ม ${newRepo.trim()} แล้ว`).then(() => setNewRepo(""))}>
            เพิ่ม repo
          </button>
        </div>
      </section>

      <section className="card">
        <h2>ตารางราคา</h2>
        {age === null ? (
          <Notice tone="warn">ยังไม่ได้กรอกราคา แก้ไฟล์ config/pricing.json จากหน้าราคาของ Claude แล้ว deploy ใหม่</Notice>
        ) : age > 30 ? (
          <Notice tone="warn">อัปเดตล่าสุด {pricing.updated_at} ({age} วันที่แล้ว) ควรตรวจกับหน้าราคาของ Claude</Notice>
        ) : (
          <p className="hint">อัปเดตล่าสุด {pricing.updated_at}</p>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>โมเดล</th><th>ขาเข้า</th><th>ขาออก</th><th>เขียนแคช</th><th>อ่านแคช</th></tr>
            </thead>
            <tbody>
              {Object.entries(pricing.models).map(([key, m]) => (
                <tr key={key}>
                  <th scope="row">{MODEL_LABEL[key] ?? key}</th>
                  <td>{price(m.input_per_mtok)}</td><td>{price(m.output_per_mtok)}</td>
                  <td>{price(m.cache_write_per_mtok)}</td><td>{price(m.cache_read_per_mtok)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint">
          ราคาต่อล้านโทเคน (USD) · ตัวคูณ Batch API: {pricing.batch_discount_multiplier ?? "–"} · แก้ได้ที่ไฟล์ config/pricing.json
        </p>
      </section>
    </>
  );
}
