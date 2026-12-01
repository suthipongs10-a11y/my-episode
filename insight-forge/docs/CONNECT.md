# เชื่อม Claude เข้ากับ Forge

เซิร์ฟเวอร์ MCP อยู่ที่ `https://<โดเมนของ Forge>/mcp` ใช้โทเคน `MCP_AUTH_TOKEN` ที่ตั้งไว้เป็นความลับของ Worker

## วิธียืนยันตัวตนที่ใช้ และเหตุผล

SPEC หัวข้อ 4 ให้สองทางเลือก รุ่นนี้ใช้ **ทางเลือก ข. โทเคนลับ** ซึ่ง SPEC ระบุว่าเป็นทางสำรอง

- Claude Code ส่งโทเคนในส่วนหัว `Authorization: Bearer` โทเคนไม่อยู่ใน URL
- แอป Claude ใส่ส่วนหัวเองไม่ได้ จึงใส่โทเคนเป็นส่วนท้ายของ URL: `/mcp/<โทเคน>`
- จำกัด 60 คำขอต่อนาที และโทเคนที่สั้นกว่า 24 ตัวอักษรถูกปฏิเสธ

ทางเลือก ก. (OAuth ผู้ใช้คนเดียว) ยังไม่ได้ทำ ใบงาน F1-02 กำหนดให้อ่านเอกสารปัจจุบันของตัวเชื่อมต่อแบบกำหนดเองของ Claude ก่อนเลือก ซึ่งยังไม่ได้ทำในรอบนี้ ให้ใบงานตรวจรับ F1-06 ตัดสินว่าจะย้ายไป OAuth ก่อนใช้จริงหรือไม่

ความเสี่ยงของทางเลือก ข. ที่ควรรู้: URL ที่มีโทเคนอาจถูกเก็บในประวัติและบันทึกของระบบที่ URL ผ่าน ผู้ที่ได้โทเคนไป **เสนองานและยกเลิกงานได้ แต่อนุมัติงานไม่ได้** เพราะการอนุมัติต้องผ่าน Cloudflare Access ใน PWA เท่านั้น ถ้าสงสัยว่าโทเคนรั่ว ให้ตั้ง `MCP_AUTH_TOKEN` ใหม่แล้วแก้ตัวเชื่อมต่อ

## Claude Code

```bash
claude mcp add --transport http forge https://<โดเมนของ Forge>/mcp --header "Authorization: Bearer <MCP_AUTH_TOKEN>"
```

ทดสอบในเครื่องขณะ `npm run dev` รันอยู่:

```bash
claude mcp add --transport http forge-local http://localhost:8787/mcp --header "Authorization: Bearer dev-only-mcp-token-not-for-production"
```

แล้วสั่งใน Claude Code ว่า "เรียก forge_list_job_types"

## แอป Claude

1. เปิด Settings แล้วไปที่ Connectors
2. เลือกเพิ่มตัวเชื่อมต่อแบบกำหนดเอง
3. ตั้งชื่อ `Forge` และใส่ URL `https://<โดเมนของ Forge>/mcp/<MCP_AUTH_TOKEN>`
4. บันทึก แล้วเปิดใช้ตัวเชื่อมต่อในแชท

ชื่อเมนูในแอปอาจต่างไปตามรุ่น ถ้าไม่พบให้ดูศูนย์ช่วยเหลือของ Claude หัวข้อ custom connectors

## ลองงานแรก

เพิ่ม repo ของเกมในหน้าตั้งค่าของ PWA ก่อน แล้วบอก Claude:

> เสนองาน echo ผ่าน Forge ข้อความ "ทดสอบ" repo `<owner>/<repo>` กิ่ง main เพดาน 0 ดอลลาร์

Claude จะได้รหัสงานและลิงก์หน้าอนุมัติ เปิด PWA กดอนุมัติ รอ Cron หนึ่งรอบ (ไม่เกิน 5 นาที) แล้วบอก Claude ให้เรียก `forge_get_result`
