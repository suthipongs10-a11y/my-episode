import { PageTitle } from "../ui";

const TOOLS = [
  { href: "#/images", title: "ภาพ 2 มิติ", sub: "ภาพประกอบ ฉาก ไอคอนไอเทม ภาพตัวละคร ด้วย Gemini ใส่ภาพอ้างอิงให้ตัวละครหน้าเหมือนเดิมได้", tag: "Gemini" },
  { href: "#/voices", title: "เสียงพากย์", sub: "บทพูดภาษาไทยทีละบรรทัด เลือกเสียงให้แต่ละตัวละคร ได้ไฟล์เสียงครบทุกบรรทัด", tag: "Cartesia" },
  { href: "#/props", title: "โมเดล 3 มิติ", sub: "อาวุธ ของใช้ ต้นไม้ อาคาร จากข้อความหรือรูป เปลี่ยนพื้นผิวได้ ได้ไฟล์ GLB", tag: "Meshy" },
  { href: "#/sprites", title: "สไปรต์ตัวละคร", sub: "อัปโหลดรูปตัวละคร เลือกท่า ได้สไปรต์ 8 ทิศแบบเกม", tag: "Meshy" },
];

const PROMOTION = [
  { href: "#/promo", title: "ชุดโปรโมทเกม", sub: "ค้นคู่แข่งและคีย์เวิร์ด แล้วเขียนหน้าร้านค้า ชุดสื่อ ปฏิทินโซเชียล สคริปต์วิดีโอหลายภาษา พร้อมแผนเปิดตัว", tag: "Claude + ค้นเว็บ" },
];

const ANALYSIS = [
  { href: "#/seo", title: "วิเคราะห์ SEO", sub: "ไล่ตรวจเว็บทุกหน้าแบบละเอียด (On-page และเทคนิค) แล้วทำรายงานการแก้ไขเรียงตามความสำคัญ พร้อมแผน Backlink และ Off-page", tag: "Claude + ค้นเว็บ" },
  { href: "#/trends", title: "รายงานเทรนด์", sub: "ค้นเทรนด์เกมและแอปตอนนี้และอนาคต ตลาดไหนมีช่องว่างที่พอทำได้ สรุปเป็นรายงานพร้อมคะแนนโอกาส", tag: "Claude + ค้นเว็บ" },
];

function Tools({ list }: { list: typeof TOOLS }) {
  return (
    <div className="media-hub">
      {list.map((t) => (
        <a key={t.href} className="card media-tool" href={t.href}>
          <h2>{t.title} <span className="chip">{t.tag}</span></h2>
          <p className="hint">{t.sub}</p>
        </a>
      ))}
    </div>
  );
}

/** The hub for the tools: promotion (promo kit), analysis (SEO, trends) and media (pictures, voice, 3D, sprites). */
export function Media() {
  return (
    <>
      <PageTitle title="เครื่องมือ" sub="ทุกงานต้องอนุมัติก่อน และมีเพดานเงินของแต่ละบริการ" />
      <h2 className="hub-section">โปรโมทเกม</h2>
      <Tools list={PROMOTION} />
      <h2 className="hub-section">วิเคราะห์และรายงาน</h2>
      <Tools list={ANALYSIS} />
      <h2 className="hub-section">สร้างสื่อ</h2>
      <Tools list={TOOLS} />
    </>
  );
}
