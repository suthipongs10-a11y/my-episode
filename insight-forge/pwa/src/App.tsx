import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from "react";
import { api } from "./api";
import { useHashRoute, usePolling } from "./hooks";
import { Home } from "./pages/Home";
import { Jobs } from "./pages/Jobs";
import { Order } from "./pages/Order";
import { Pending } from "./pages/Pending";
import { Results } from "./pages/Results";
import { Settings } from "./pages/Settings";
import { Sprites } from "./pages/Sprites";
import { Media } from "./pages/Media";
import { Images } from "./pages/Images";
import { Voices } from "./pages/Voices";
import { Props } from "./pages/Props";
import { Seo } from "./pages/Seo";
import { Trends } from "./pages/Trends";
import { Promo } from "./pages/Promo";
import { Loading } from "./ui";

// three.js is large: load the studio only when it is opened.
const Studio = lazy(() => import("./pages/Studio").then((m) => ({ default: m.Studio })));

const TABS = [
  { key: "", label: "หน้าแรก", icon: "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" },
  { key: "order", label: "สั่งงาน", icon: "M4 4h12v2H4zm0 4h12v2H4zm0 4h7v2H4zm11.5-1L21 16.5 15.5 22l-2-2 3.5-3.5-3.5-3.5z" },
  { key: "pending", label: "รออนุมัติ", icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm1 4v5l4 2-1 2-5-3V7z" },
  { key: "jobs", label: "งาน", icon: "M4 5h16v3H4zm0 5.5h16v3H4zM4 16h16v3H4z" },
  { key: "media", label: "เครื่องมือ", icon: "M9 2h6v3h3v3h3v6h-3v3h-3v5h-2v-5h-2v5H9v-5H6v-3H3V8h3V5h3zm0 7v2h2V9zm4 0v2h2V9z" },
  { key: "results", label: "ผลลัพธ์", icon: "M6 3h9l4 4v14H6zm2 9v2h8v-2zm0 4v2h6v-2z" },
  { key: "settings", label: "ตั้งค่า", icon: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm9 5v-2l-2.3-.5-.7-1.6 1.3-2-1.4-1.4-2 1.3-1.6-.7L14 3h-4l-.5 2.3-1.6.7-2-1.3-1.4 1.4 1.3 2-.7 1.6L3 11v2l2.3.5.7 1.6-1.3 2 1.4 1.4 2-1.3 1.6.7.3 2.1h4l.5-2.3 1.6-.7 2 1.3 1.4-1.4-1.3-2 .7-1.6z" },
] as const;

/**
 * Catches a render error in one page so it cannot blank the whole app: the
 * menu stays usable, and the page offers a reload. It sits inside the
 * `<main key={page}>`, so moving to another page starts it afresh.
 */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error("Page failed to render", error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="card error-boundary" role="alert">
        <h2>หน้านี้แสดงผลไม่สำเร็จ</h2>
        <p>เกิดข้อผิดพลาดระหว่างแสดงหน้านี้ งานและข้อมูลบนเซิร์ฟเวอร์ไม่ได้รับผลกระทบ ลองโหลดหน้าใหม่ หรือเปิดหน้าอื่นจากเมนูด้านล่าง</p>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>โหลดหน้าใหม่</button>
        </div>
      </section>
    );
  }
}

const MEDIA_PAGES = ["sprites", "studio", "images", "voices", "props", "seo", "trends", "promo"];

export function App() {
  const [page = "", id] = useHashRoute();
  const { data } = usePolling(api.summary, 15_000);
  const pending = data?.counts.proposed ?? 0;

  return (
    <div className="app">
      <main className="page" key={page}>
        <ErrorBoundary>
        {page === "order" ? <Order />
          : page === "pending" ? <Pending focusId={id} />
          : page === "jobs" ? <Jobs />
          : page === "results" ? <Results focusId={id} />
          : page === "settings" ? <Settings />
          : page === "media" ? <Media />
          : page === "sprites" ? <Sprites />
          : page === "images" ? <Images />
          : page === "voices" ? <Voices />
          : page === "props" ? <Props />
          : page === "seo" ? <Seo />
          : page === "trends" ? <Trends />
          : page === "promo" ? <Promo />
          : page === "studio" && id ? <Suspense fallback={<Loading />}><Studio jobId={id} /></Suspense>
          : <Home />}
        </ErrorBoundary>
      </main>
      <nav className="tabs" aria-label="เมนูหลัก">
        {TABS.map((t) => (
          <a key={t.key} href={`#/${t.key}`} className={`tab ${page === t.key || (t.key === "media" && MEDIA_PAGES.includes(page)) ? "tab-on" : ""}`} aria-current={page === t.key ? "page" : undefined}>
            <span className="tab-icon">
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d={t.icon} fill="currentColor" fillRule="evenodd" /></svg>
              {t.key === "pending" && pending > 0 && <span className="badge" aria-label={`${pending} งานรออนุมัติ`}>{pending}</span>}
            </span>
            <span>{t.label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
