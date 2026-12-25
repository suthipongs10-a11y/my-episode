import { PageTitle } from "../ui";

const TOOLS = [
  { href: "#/images", title: "ภาพ 2 มิติ", sub: "ภาพประกอบ ฉาก ไอคอนไอเทม ภาพตัวละคร ด้วย Gemini ใส่ภาพอ้างอิงให้ตัวละครหน้าเหมือนเดิมได้", tag: "Gemini" },
  { href: "#/voices", title: "เสียงพากย์", sub: "บทพูดภาษาไทยทีละบรรทัด เลือกเสียงให้แต่ละตัวละคร ได้ไฟล์เสียงครบทุกบรรทัด", tag: "Cartesia" },
  { href: "#/props", title: "โมเดล 3 มิติ", sub: "อาวุธ ของใช้ ต้นไม้ อาคาร จากข้อความหรือรูป เปลี่ยนพื้นผิวได้ ได้ไฟล์ GLB", tag: "Meshy" },
  { href: "#/sprites", title: "สไปรต์ตัวละคร", sub: "อัปโหลดรูปตัวละคร เลือกท่า ได้สไปรต์ 8 ทิศแบบเกม", tag: "Meshy" },
];

/** The hub for the media tools: pictures, voice, 3D models and sprites. */
export function Media() {
  return (
    <>
      <PageTitle title="สร้างสื่อ" sub="ทุกงานต้องอนุมัติก่อน และมีเพดานเงินของแต่ละบริการ" />
      <div className="media-hub">
        {TOOLS.map((t) => (
          <a key={t.href} className="card media-tool" href={t.href}>
            <h2>{t.title} <span className="chip">{t.tag}</span></h2>
            <p className="hint">{t.sub}</p>
          </a>
        ))}
      </div>
    </>
  );
}
