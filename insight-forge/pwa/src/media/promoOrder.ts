/**
 * promo.kit order building for the PWA: option tables, the form's shape, the
 * params it sends and the number of pieces they make. Pure (no React, no DOM)
 * so tests can run it against the worker's validator. The values, limits and
 * rules mirror worker/src/jobtypes/promo.
 */

export type Option = [value: string, label: string, hint?: string];

export const PLATFORMS: Option[] = [["mobile", "มือถือ"], ["pc", "พีซี"], ["console", "คอนโซล"], ["web", "เว็บ"]];
export const LANGUAGES: Option[] = [
  ["th", "ไทย"], ["en", "อังกฤษ"], ["zh-Hans", "จีน (ตัวย่อ)"], ["zh-Hant", "จีน (ตัวเต็ม)"], ["ja", "ญี่ปุ่น"], ["ko", "เกาหลี"],
  ["vi", "เวียดนาม"], ["id", "อินโดนีเซีย"], ["ms", "มลายู"], ["es", "สเปน"], ["pt-BR", "โปรตุเกส (บราซิล)"],
];
/** In canonical order: orders list deliverables this way whatever order they were ticked in. */
export const DELIVERABLES: Option[] = [
  ["store_listing", "หน้าร้านค้า", "ชื่อ คำอธิบาย คีย์เวิร์ด และคำบรรยายภาพหน้าจอ ตามจำนวนตัวอักษรของแต่ละร้าน"],
  ["press_kit", "ชุดสื่อมวลชน", "ข้อมูลสรุปเกม คำอธิบายสั้นและยาว และข่าวประชาสัมพันธ์วันเปิดตัว"],
  ["social_calendar", "ปฏิทินโซเชียล", "โพสต์รายวันพร้อมแคปชัน แฮชแท็ก และไอเดียภาพ ตั้งแต่ก่อนเปิดตัวถึงวันเปิดตัว"],
  ["video_scripts", "สคริปต์วิดีโอสั้น", "วิดีโอแนวตั้ง มีประโยคเปิดใน 2 วินาทีแรก ช็อต ข้อความบนจอ และบทพูด"],
  ["ad_copy", "ข้อความโฆษณา", "พาดหัวและข้อความสำหรับ Meta, Google และ TikTok หลายมุมไว้ทดสอบ"],
  ["trailer_script", "สคริปต์เทรลเลอร์", "ลำดับช็อต 60-90 วินาที พร้อมเวลา บทพากย์ และจังหวะดนตรี (ภาษาแรกภาษาเดียว)"],
  ["community", "ชุดดูแลคอมมูนิตี้", "กติกากลุ่ม ประกาศเปิดตัว คำถามที่พบบ่อย และแม่แบบโพสต์กิจกรรม"],
  ["creator_outreach", "ติดต่อครีเอเตอร์", "รายชื่อครีเอเตอร์และสื่อจากการค้นเว็บ พร้อมแม่แบบข้อความติดต่อ (ภาษาแรกภาษาเดียว)"],
];
export const STORES: Option[] = [["google_play", "Google Play"], ["app_store", "App Store"], ["steam", "Steam"], ["itch", "itch.io"], ["web", "เว็บไซต์"]];
export const CHANNELS: Option[] = [["facebook", "Facebook"], ["tiktok", "TikTok"], ["instagram", "Instagram"], ["youtube", "YouTube"], ["x", "X"], ["discord", "Discord"], ["line", "LINE"]];
export const REGIONS: Option[] = [
  ["TH", "ไทย"], ["SEA", "เอเชียตะวันออกเฉียงใต้"], ["global", "ทั่วโลก"], ["JP", "ญี่ปุ่น"], ["KR", "เกาหลีใต้"], ["CN", "จีน"], ["US", "สหรัฐฯ"], ["EU", "ยุโรป"],
];
export const CALENDAR_DAYS = [7, 14, 30];

export const MAX_FEATURES = 12;
export const MAX_FEATURE_CHARS = 200;
export const MAX_LINKS = 5;
export const MAX_LINK_CHARS = 500;
export const MAX_PATHS = 3;
export const MAX_PATH_CHARS = 200;
export const MAX_PITCH = 3000;
export const MAX_LANGUAGES = 4;
export const MAX_REGIONS = 3;

/** The order form as the owner fills it in. Multi-line fields hold one entry per line. */
export interface PromoForm {
  name: string;
  pitch: string;
  genre: string;
  features: string;
  audience: string;
  platforms: string[];
  businessModel: string;
  release: string;
  links: string;
  tone: string;
  contextPaths: string;
  /** In ticked order: the first is the main language. */
  languages: string[];
  deliverables: string[];
  /** null follows the platforms; a list is the owner's own choice. */
  stores: string[] | null;
  channels: string[];
  calendarDays: number;
  videoCount: number;
  regions: string[];
  research: boolean;
  depth: "standard" | "deep";
  saveToRepo: boolean;
}

export const DEFAULT_FORM: PromoForm = {
  name: "",
  pitch: "",
  genre: "",
  features: "",
  audience: "",
  platforms: ["mobile"],
  businessModel: "",
  release: "",
  links: "",
  tone: "",
  contextPaths: "",
  languages: ["th", "en"],
  deliverables: ["store_listing", "press_kit", "social_calendar", "video_scripts"],
  stores: null,
  channels: ["facebook", "tiktok", "youtube"],
  calendarDays: 30,
  videoCount: 5,
  regions: ["TH", "global"],
  research: true,
  depth: "standard",
  saveToRepo: false,
};

/** The non-empty lines of a multi-line field, trimmed. */
export const lines = (s: string): string[] => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** The known values of a drafted list, without repeats; null when the draft names none. */
export function known(v: unknown, options: Option[], max = options.length): string[] | null {
  if (!Array.isArray(v)) return null;
  const list = [...new Set(v.filter((x): x is string => typeof x === "string" && options.some(([o]) => o === x)))].slice(0, max);
  return list.length ? list : null;
}

export const label = (options: Option[], value: string): string => options.find(([v]) => v === value)?.[1] ?? value;

/** The stores a listing is written for when none are chosen, from the platforms. */
export function defaultStores(platforms: string[]): string[] {
  return [
    ...(platforms.includes("mobile") ? ["google_play", "app_store"] : []),
    ...(platforms.includes("pc") ? ["steam"] : []),
    ...(platforms.includes("web") ? ["web"] : []),
  ];
}

/** A plain relative repo path, by the same rule as the server's. */
export function isRepoPath(p: string): boolean {
  if (p.length === 0 || p.length > MAX_PATH_CHARS || p.startsWith("/") || p.includes("\\")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return false;
  return p.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

const chosenDeliverables = (form: PromoForm): string[] => DELIVERABLES.map(([v]) => v).filter((v) => form.deliverables.includes(v));

/**
 * The order's params. Optional game fields are left out when empty, and each
 * option is sent only with a deliverable that uses it: the server rejects
 * empty strings in lists and unknown fields.
 */
export function buildPromoParams(form: PromoForm): Record<string, unknown> {
  const chosen = chosenDeliverables(form);
  const has = (d: string) => chosen.includes(d);
  const features = lines(form.features);
  const links = lines(form.links);
  const paths = [...new Set(lines(form.contextPaths))];
  const text = (key: string, v: string) => (v.trim() ? { [key]: v.trim() } : {});
  return {
    game: {
      name: form.name.trim(),
      pitch: form.pitch.trim(),
      platforms: form.platforms,
      ...text("genre", form.genre),
      ...(features.length ? { features } : {}),
      ...text("audience", form.audience),
      ...text("business_model", form.businessModel),
      ...text("release", form.release),
      ...(links.length ? { links } : {}),
      ...text("tone", form.tone),
    },
    ...(paths.length ? { context_paths: paths } : {}),
    languages: form.languages,
    deliverables: chosen,
    ...(has("store_listing") && form.stores ? { stores: form.stores } : {}),
    ...(has("social_calendar") || has("community") ? { channels: form.channels } : {}),
    ...(has("social_calendar") ? { calendar_days: form.calendarDays } : {}),
    ...(has("video_scripts") ? { video_count: form.videoCount } : {}),
    ...(has("creator_outreach") ? { regions: form.regions } : {}),
    research: form.research,
    depth: form.depth,
    ...(form.saveToRepo ? { save_to_repo: true } : {}),
  };
}

/** The pieces the job makes, by stage. A hint only: the server's estimate is what is charged against. */
export function promoItemCounts(form: PromoForm): { research: number; writing: number; plan: number } {
  const chosen = chosenDeliverables(form);
  const languages = form.languages.length;
  const regions = chosen.includes("creator_outreach") ? form.regions.length : 0;
  // Competitors, then keywords per language; creators per region are searched even with research off.
  const keywords = chosen.includes("store_listing") || chosen.includes("ad_copy") ? languages : 0;
  return {
    research: (form.research ? 1 + keywords : 0) + regions,
    writing: chosen.reduce((n, d) => n + (d === "trailer_script" ? 1 : d === "creator_outreach" ? regions : languages), 0),
    plan: 1,
  };
}

export function promoItemCount(form: PromoForm): number {
  const c = promoItemCounts(form);
  return c.research + c.writing + c.plan;
}
