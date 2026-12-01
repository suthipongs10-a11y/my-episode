import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { gameActions, useGame } from "../store/useGame";

// Stands in for the shop and the storage until P1-03 builds them. The panel id
// chooses which screen it will be; for now every one says the same thing.
export function PanelScreen() {
  const panel = useGame((s) => s.panel);
  return (
    <div className="info-screen">
      <ScreenHeader title={panel?.title ?? "หน้านี้"} backLabel="กลับ" onBack={() => gameActions().go("play")} />
      <Panel className="under-construction">
        <h3>กำลังก่อสร้าง</h3>
        <p>หน้านี้ยังสร้างไม่เสร็จ เจ้าไว้กลับมาใหม่ในไม่ช้า</p>
      </Panel>
    </div>
  );
}
