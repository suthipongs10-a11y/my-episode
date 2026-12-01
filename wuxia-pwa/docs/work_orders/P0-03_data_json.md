# P0-03 — แปลงตารางใน GDD เป็นไฟล์ข้อมูล

| รายการ | ค่า |
| --- | --- |
| โมเดล | Haiku 5.5 ถ้าเซสชันนี้ไม่ใช่ Haiku 5.5 ให้แจ้งก่อนเริ่ม |
| ทำหลัง | P0-01 |
| โฟลเดอร์ทำงาน | `wuxia-pwa/` ทุกพาธและคำสั่งในใบงานนี้นับจากโฟลเดอร์นี้ |
| ไฟล์ที่สร้าง | `tests/data_tables.test.ts` และ 8 ไฟล์ใต้ `src/data/` ห้ามแตะไฟล์อื่น |

## เป้าหมาย

เอนจินของเกมนี้ไม่มีตัวเลขของมอนสเตอร์ วิชา หรือของอยู่ในโค้ด ทุกค่าอ่านจากไฟล์ JSON ใต้ `src/data/` ใบงานนี้สร้างไฟล์เหล่านั้น 8 ไฟล์ โดยคัดลอกจากตารางในเอกสารออกแบบเกม (GDD) ซึ่งตัดมาไว้ในใบงานนี้ครบแล้ว มีไฟล์เดียวคือ `npcs.json` ที่รายชื่อมาจากเอกสารแพ็กภาพ ซึ่งคัดมาไว้ในใบงานนี้แล้วเช่นกัน **ไม่ต้องเปิด `docs/GDD.md` หรือไฟล์ใน `art/`**

งานนี้คืองานคัดลอกให้ตรง ไม่ใช่งานออกแบบ ตัวเลขผิดหนึ่งตัวในไฟล์เหล่านี้จะกลายเป็นมอนสเตอร์ที่แข็งหรืออ่อนผิดในทุกการทดสอบสมดุลหลังจากนี้ โดยไม่มีอะไรชี้กลับมาว่าต้นเหตุอยู่ที่นี่ ความถูกต้องจึงสำคัญกว่าความเร็ว

แต่ละไฟล์ในใบงานนี้มีสามส่วน: **ตารางต้นทาง** จาก GDD, **ตัวอย่าง** ของรายการที่ถูกต้อง และ **ตารางจับคู่** สำหรับช่องที่แปลงตรง ๆ ไม่ได้ ตารางจับคู่เขียนค่า JSON ไว้ให้แล้ว คัดลอกไปใช้ได้เลย

## กติกาที่ใช้กับทุกไฟล์

1. **ข้อความภาษาไทยคัดลอกจากตารางตามตัวอักษร** ห้ามแต่งเพิ่ม ย่อ เรียบเรียงใหม่ หรือแก้คำ
2. **รหัส (id) ใช้ตามที่ใบงานให้เท่านั้น** ห้ามตั้งเอง ห้ามแก้ตัวสะกด ถ้าเจอสิ่งที่ต้องมีรหัสแต่ใบงานไม่ได้ให้ ให้หยุดและถาม
3. **ไม่เดาค่า** ฟิลด์ที่ใบงานไม่ได้ให้ค่าไว้ ไม่ต้องใส่ฟิลด์นั้น เช่น ของที่ไม่มีราคาในตาราง ไม่มีฟิลด์ `price`
4. **ชื่อฟิลด์สะกดตามตัวอย่างทุกตัวอักษร และไม่เพิ่มฟิลด์ที่ตัวอย่างไม่มี** ใบงานถัดไปจะตรวจไฟล์เหล่านี้ด้วยสคีมาที่ไม่ยอมรับฟิลด์เกิน
5. **ตัวเลขเป็นตัวเลข ไม่ใช่ข้อความ** `1,300` เขียนเป็น `1300` ส่วน `× 1.6` เขียนเป็น `1.6` และ `30%` เขียนเป็น `0.3`
6. **รูปแบบไฟล์:** UTF-8 ชั้นนอกสุดเป็น array ย่อหน้า 2 ช่อง อักษรไทยเขียนตรง ๆ ไม่ใช้ `\u....` ไม่มีคอมเมนต์ ไม่มีจุลภาคท้ายรายการ จบไฟล์ด้วยการขึ้นบรรทัดใหม่ เรียงรายการตามลำดับในตารางต้นทาง
7. ค่าในตารางจับคู่บางค่า เช่น โอกาสดรอป จำนวนเหรียญ และรหัสของสกิลอสูร เป็นค่าที่ใบงานกำหนดเพิ่มเพราะ GDD ไม่ได้ให้ไว้ ใช้ตามนั้น ไม่ต้องปรับ

## คำแปลค่าคงที่

| ในตาราง | ใน JSON | | ในตาราง | ใน JSON |
| --- | --- | --- | --- | --- |
| ธาตุ ทอง | `"metal"` | | ระดับ ธรรมดา | `"normal"` |
| ธาตุ ไม้ | `"wood"` | | ระดับ จ่าฝูง | `"elite"` |
| ธาตุ ดิน | `"earth"` | | ระดับ ราชันย์ | `"king"` |
| ธาตุ น้ำ | `"water"` | | ระดับ บอสแดน | `"boss"` |
| ธาตุ ไฟ | `"fire"` | | | |
| ธาตุ ไม่มี | `"none"` | | | |

## ขั้นตอนทำงาน

1. สร้าง `tests/data_tables.test.ts` ด้วยเนื้อหาในหัวข้อ "ไฟล์ทดสอบ" ท้ายใบงาน ตามตัวอักษร
2. สร้างไฟล์ข้อมูลทีละไฟล์ตามลำดับหัวข้อ: `items.json` → `skills.json` → `monsters.json` → `recipes.json` → `realms.json` → `locations.json` → `npcs.json` → `pets.json` ลำดับนี้ทำให้ไฟล์ที่ถูกอ้างถึงเกิดก่อนไฟล์ที่อ้าง
3. รัน `npm run check` แล้วแก้**ไฟล์ข้อมูล**จนผ่าน
4. อ่านทวน `monsters.json` เทียบกับตารางค่าพลังทีละแถว ตัวเลขสองตัวที่สลับกันในแถวเดียว เช่น โจมตีกับป้องกัน ผลรวมจับได้ แต่ตัวเลขที่ผิดสองที่แล้วหักล้างกันพอดี ผลรวมจับไม่ได้

**ห้ามแก้ตัวเลขหรือรายชื่อใน `tests/data_tables.test.ts` เพื่อให้ผ่าน** ค่าเหล่านั้นคำนวณจากตารางใน GDD และตรวจกับชุดข้อมูลที่ถูกต้องแล้ว ถ้าทดสอบไม่ผ่าน ข้อมูลผิด ถ้าตรวจแล้วเชื่อว่าไฟล์ทดสอบผิดจริง ให้หยุดและเขียนเหตุผลในรายงาน

---

## ไฟล์ที่ 1: `src/data/items.json` (35 รายการ)

เรียงเป็นสี่กลุ่ม: อาวุธและชุด 8 → ยา 8 → วัตถุดิบ 12 → ของเบ็ดเตล็ด 7

ทุกรายการมี `id`, `kind`, `name` และ `art` โดย `art` คือ `icon/<id>.webp` เสมอ

### กลุ่มที่ 1 — อาวุธและชุด 8 รายการ

ตารางต้นทาง:

| รหัส | ชื่อ | ผล | ราคาหรือที่มา |
| --- | --- | --- | --- |
| `w_wood_sword` | กระบี่ไม้ | โจมตี +3 | 30 อีแปะ |
| `w_iron_sword` | กระบี่เหล็ก | โจมตี +8 | 250 อีแปะ |
| `w_jade_sword` | กระบี่หยกเย็น | โจมตี +15 ธาตุน้ำ | สุสาน ชั้น 2 |
| `a_cloth_robe` | ชุดผ้าหยาบ | ป้องกัน +1 | เริ่มต้น |
| `a_leather_armor` | เกราะหนัง | ป้องกัน +5 | 200 อีแปะ |
| `a_sect_robe` | ชุดศิษย์สำนัก | ป้องกัน +8 ปราณสูงสุด +10 | แต้มผลงาน 60 |
| `acc_jade_pendant` | จี้หยก | จิต +2 | เหตุการณ์ |
| `acc_wolf_fang_charm` | เครื่องรางเขี้ยวจ่าฝูง | ความเร็ว +3 | ทำจากเขี้ยวจ่าฝูง |

ฟิลด์: `id` `kind` `name` `bonus` แล้วตามด้วยฟิลด์เพิ่มของแต่ละรายการ จากนั้น `desc` (ช่อง "ผล" ตามตัวอักษร) และ `art`

| รหัส | `kind` | `bonus` | ฟิลด์เพิ่ม |
| --- | --- | --- | --- |
| `w_wood_sword` | `"weapon"` | `{"atk": 3}` | `"price": 30` |
| `w_iron_sword` | `"weapon"` | `{"atk": 8}` | `"price": 250` |
| `w_jade_sword` | `"weapon"` | `{"atk": 15}` | `"element": "water"`, `"source": "สุสาน ชั้น 2"` |
| `a_cloth_robe` | `"armor"` | `{"def": 1}` | `"source": "เริ่มต้น"` |
| `a_leather_armor` | `"armor"` | `{"def": 5}` | `"price": 200` |
| `a_sect_robe` | `"armor"` | `{"def": 8, "qiMax": 10}` | `"contribution": 60` |
| `acc_jade_pendant` | `"accessory"` | `{"mind": 2}` | `"source": "เหตุการณ์"` |
| `acc_wolf_fang_charm` | `"accessory"` | `{"spd": 3}` | `"source": "ทำจากเขี้ยวจ่าฝูง"` |

ตัวอย่าง:

```json
{
  "id": "w_iron_sword",
  "kind": "weapon",
  "name": "กระบี่เหล็ก",
  "bonus": {"atk": 8},
  "price": 250,
  "desc": "โจมตี +8",
  "art": "icon/w_iron_sword.webp"
}
```

```json
{
  "id": "w_jade_sword",
  "kind": "weapon",
  "name": "กระบี่หยกเย็น",
  "bonus": {"atk": 15},
  "element": "water",
  "source": "สุสาน ชั้น 2",
  "desc": "โจมตี +15 ธาตุน้ำ",
  "art": "icon/w_jade_sword.webp"
}
```

```json
{
  "id": "a_sect_robe",
  "kind": "armor",
  "name": "ชุดศิษย์สำนัก",
  "bonus": {"def": 8, "qiMax": 10},
  "contribution": 60,
  "desc": "ป้องกัน +8 ปราณสูงสุด +10",
  "art": "icon/a_sect_robe.webp"
}
```

### กลุ่มที่ 2 — ยา 8 รายการ

ชื่อและผลมาจากตารางสูตรยา (ตารางเดียวกับไฟล์ที่ 4):

| รหัส | ชื่อ | ผล | วัตถุดิบหลัก | ฝีมือขั้นต่ำ |
| --- | --- | --- | --- | --- |
| `pill_heal` | ยาฟื้นโลหิต | ฟื้นเลือด 120 | สมุนไพรปราณ ดีงู | 1 |
| `pill_qi` | ยาฟื้นปราณ | ฟื้นปราณ 40 | สมุนไพรปราณ × 2 | 1 |
| `pill_antidote` | ยาแก้พิษ | ล้างพิษและไหม้ | ดีงู เขี้ยวเหล็ก | 1 |
| `powder_repel` | ผงไล่อสูร | อสูรธรรมดาไม่เข้าหา 1 ยาม | เขี้ยวเหล็ก × 2 | 2 |
| `pill_boost` | ยาเร่งปราณ | ปราณสะสม +60 | แก่นอสูรชั้นต่ำ สมุนไพรปราณ | 2 |
| `pill_body` | ยาเสริมกาย | กาย +1 ถาวร (สูงสุด 5 เม็ด) | เขากวางหยก แก่นอสูรชั้นกลาง | 3 |
| `pill_breakthrough` | ยาทะลวงขั้น | โอกาสทะลวง +20% | แก่นอสูรชั้นกลาง ขนเพลิง | 3 |
| `pill_foundation` | ยาสร้างฐาน | ใช้ทะลวงสู่ขั้นสร้างฐาน คุณภาพ 3 ระดับ | แก่นอสูรชั้นกลาง × 3 ผลหมอกขาวหรือใจศิลา | 4 |

ฟิลด์: `id` `kind` (เป็น `"pill"` ทุกรายการ รวม `powder_repel`) `name` `effect` `desc` (ช่อง "ผล" ตามตัวอักษร) `art`

| รหัส | `effect` |
| --- | --- |
| `pill_heal` | `{"type": "healHp", "value": 120}` |
| `pill_qi` | `{"type": "restoreQi", "value": 40}` |
| `pill_antidote` | `{"type": "cure", "statuses": ["poison", "burn"]}` |
| `powder_repel` | `{"type": "repel", "tier": "normal", "slots": 1}` |
| `pill_boost` | `{"type": "cultivate", "value": 60, "dailyLimit": 2}` |
| `pill_body` | `{"type": "statUp", "stat": "body", "value": 1, "maxUses": 5}` |
| `pill_breakthrough` | `{"type": "breakthroughBonus", "value": 0.2}` |
| `pill_foundation` | `{"type": "foundation"}` |

ตัวอย่าง:

```json
{
  "id": "pill_boost",
  "kind": "pill",
  "name": "ยาเร่งปราณ",
  "effect": {"type": "cultivate", "value": 60, "dailyLimit": 2},
  "desc": "ปราณสะสม +60",
  "art": "icon/pill_boost.webp"
}
```

### กลุ่มที่ 3 — วัตถุดิบ 12 รายการ

ฟิลด์: `id` `kind` (เป็น `"material"`) `name` `art` ตารางนี้ใช้แปลชื่อวัตถุดิบเป็นรหัสในไฟล์อื่นด้วย

| รหัส | `name` |
| --- | --- |
| `mat_iron_fang` | เขี้ยวเหล็ก |
| `mat_snake_gall` | ดีงู |
| `mat_beast_core_low` | แก่นอสูรชั้นต่ำ |
| `mat_beast_core_mid` | แก่นอสูรชั้นกลาง |
| `mat_spirit_herb` | สมุนไพรปราณ |
| `mat_jade_antler` | เขากวางหยก |
| `mat_flame_fur` | ขนเพลิง |
| `mat_alpha_fang` | เขี้ยวจ่าฝูง |
| `mat_mist_silk` | ไหมหมอก |
| `mat_black_carapace` | เกราะดำ |
| `mat_whitemist_fruit` | ผลหมอกขาว |
| `mat_stone_heart` | ใจศิลา |

ตัวอย่าง:

```json
{
  "id": "mat_iron_fang",
  "kind": "material",
  "name": "เขี้ยวเหล็ก",
  "art": "icon/mat_iron_fang.webp"
}
```

### กลุ่มที่ 4 — ของเบ็ดเตล็ด 7 รายการ

ฟิลด์: `id` `kind` (เป็น `"misc"`) `name` `art` มี `price` เฉพาะรายการที่ตารางให้ไว้

| รหัส | `name` | `price` |
| --- | --- | --- |
| `it_ancient_scroll` | ม้วนกระดาษโบราณ | ไม่มี |
| `it_skill_manual` | คัมภีร์ | ไม่มี |
| `it_tomb_token` | ป้ายเข้าสุสาน | 150 |
| `it_spirit_stone` | หินปราณ | ไม่มี |
| `it_torch` | คบไฟ | ไม่มี |
| `it_hunter_notes` | บันทึกนักล่า | ไม่มี |
| `it_pet_food` | อาหารสัตว์คู่กาย | ไม่มี |

ตัวอย่าง:

```json
{
  "id": "it_tomb_token",
  "kind": "misc",
  "name": "ป้ายเข้าสุสาน",
  "price": 150,
  "art": "icon/it_tomb_token.webp"
}
```

```json
{
  "id": "it_torch",
  "kind": "misc",
  "name": "คบไฟ",
  "art": "icon/it_torch.webp"
}
```

---

## ไฟล์ที่ 2: `src/data/skills.json` (47 รายการ)

เรียงเป็นสองกลุ่ม: วิชาของผู้เล่น 11 → สกิลของอสูร 36 แยกกันด้วยฟิลด์ `owner`

### กลุ่มที่ 1 — วิชาของผู้เล่น 11 รายการ (`"owner": "player"`)

ตารางต้นทาง:

| รหัส | ชื่อ | ธาตุ | ปราณ | ผล | ได้จาก |
| --- | --- | --- | --- | --- | --- |
| `s_basic_strike` | หมัดพื้นฐาน | ไม่มี | 0 | × 1.0 | เริ่มต้น |
| `s_iron_palm` | ฝ่ามือเหล็กกล้า | ทอง | 8 | × 1.6 ลดป้องกันเป้าหมาย 30% 2 ตา | หญิงลึกลับ (วิชาแรก เลือก 1 ใน 3) |
| `s_vine_whip` | แส้เถาวัลย์ | ไม้ | 8 | × 1.3 ลดความเร็ว 2 ตา | วิชาแรก เลือก 1 ใน 3 |
| `s_flame_fist` | หมัดเพลิงผลาญ | ไฟ | 10 | × 1.5 ไหม้ 3 ตา | วิชาแรก เลือก 1 ใน 3 |
| `s_rock_fall` | ศิลาถล่ม | ดิน | 10 | × 1.5 โอกาสมึนงง 20% | แลกที่สำนัก |
| `s_stone_skin` | กายาศิลา | ดิน | 10 | ป้องกัน +50% 3 ตา | แลกที่สำนัก |
| `s_flow_step` | ย่างก้าวสายน้ำ | น้ำ | 6 | โอกาสหลบ +40% 2 ตา | แลกที่สำนัก |
| `s_lion_roar` | สิงห์คำราม | ไม่มี | 12 | × 0.8 ขัดจังหวะ | รางวัลสอบเข้าสำนัก |
| `s_qi_needle` | เข็มปราณ | น้ำ | 12 | × 1.4 ไม่สนป้องกัน ขัดจังหวะ | คัมภีร์จากสุสาน ชั้น 1 |
| `s_tree_breath` | ลมปราณพฤกษา | ไม้ | 14 | ฟื้นเลือด 25% | หมอยาเฒ่า (ความสัมพันธ์ระดับ 3) |
| `s_blazing_sun` | ตะวันเพลิง | ไฟ | 25 | × 2.8 | ม้วนกระดาษโบราณ เมื่อถึงรวมปราณ ชั้น 3 |

| ฟิลด์ | มาจาก |
| --- | --- |
| `id` `name` | ช่อง "รหัส" และ "ชื่อ" |
| `owner` | `"player"` |
| `element` | ช่อง "ธาตุ" แปลตามตารางคำแปล |
| `qiCost` | ช่อง "ปราณ" |
| `mult` `interrupt` `ignoreDef` `effects` | ตารางจับคู่ด้านล่าง |
| `desc` | ช่อง "ผล" ตามตัวอักษร |
| `source` | ช่อง "ได้จาก" ตามตัวอักษร |
| `art` | `icon/<id>.webp` |

`mult` คือตัวคูณความเสียหาย วิชาที่ไม่โจมตีใช้ `null`

| รหัส | `mult` | `interrupt` | `ignoreDef` | `effects` |
| --- | --- | --- | --- | --- |
| `s_basic_strike` | `1.0` | `false` | `false` | `[]` |
| `s_iron_palm` | `1.6` | `false` | `false` | `[{"kind": "mod", "target": "enemy", "stat": "def", "value": -0.3, "turns": 2}]` |
| `s_vine_whip` | `1.3` | `false` | `false` | `[{"kind": "status", "target": "enemy", "status": "slow", "turns": 2}]` |
| `s_flame_fist` | `1.5` | `false` | `false` | `[{"kind": "status", "target": "enemy", "status": "burn", "turns": 3}]` |
| `s_rock_fall` | `1.5` | `false` | `false` | `[{"kind": "status", "target": "enemy", "status": "stun", "chance": 0.2}]` |
| `s_stone_skin` | `null` | `false` | `false` | `[{"kind": "mod", "target": "self", "stat": "def", "value": 0.5, "turns": 3}]` |
| `s_flow_step` | `null` | `false` | `false` | `[{"kind": "mod", "target": "self", "stat": "dodge", "value": 0.4, "turns": 2}]` |
| `s_lion_roar` | `0.8` | `true` | `false` | `[]` |
| `s_qi_needle` | `1.4` | `true` | `true` | `[]` |
| `s_tree_breath` | `null` | `false` | `false` | `[{"kind": "heal", "target": "self", "value": 0.25}]` |
| `s_blazing_sun` | `2.8` | `false` | `false` | `[]` |

ตัวอย่าง:

```json
{
  "id": "s_iron_palm",
  "owner": "player",
  "name": "ฝ่ามือเหล็กกล้า",
  "element": "metal",
  "qiCost": 8,
  "mult": 1.6,
  "interrupt": false,
  "ignoreDef": false,
  "effects": [
    {"kind": "mod", "target": "enemy", "stat": "def", "value": -0.3, "turns": 2}
  ],
  "desc": "× 1.6 ลดป้องกันเป้าหมาย 30% 2 ตา",
  "source": "หญิงลึกลับ (วิชาแรก เลือก 1 ใน 3)",
  "art": "icon/s_iron_palm.webp"
}
```

```json
{
  "id": "s_tree_breath",
  "owner": "player",
  "name": "ลมปราณพฤกษา",
  "element": "wood",
  "qiCost": 14,
  "mult": null,
  "interrupt": false,
  "ignoreDef": false,
  "effects": [{"kind": "heal", "target": "self", "value": 0.25}],
  "desc": "ฟื้นเลือด 25%",
  "source": "หมอยาเฒ่า (ความสัมพันธ์ระดับ 3)",
  "art": "icon/s_tree_breath.webp"
}
```

### กลุ่มที่ 2 — สกิลของอสูร 36 รายการ (`"owner": "monster"`)

GDD ตั้งชื่อสกิลของอสูรเป็นภาษาไทยไว้ในช่อง "สกิล" ของตารางจุดเด่น (อยู่ในไฟล์ที่ 3) สกิลชื่อเดียวกันที่อสูรหลายตัวใช้ นับเป็นรายการเดียว

ฟิลด์มีสี่ตัวเท่านั้น: `id` `owner` `name` `note` โดย `note` คือข้อความในวงเล็บหลังชื่อสกิล ไม่รวมวงเล็บ ถ้าไม่มีวงเล็บใช้ `""` ตัวเลขของสกิลอสูรจะถูกกำหนดในเฟส 2 ตอนนี้ยังไม่ใส่

| `name` | `id` | `note` |
| --- | --- | --- |
| กัดซ้ำ | `bite_double` | `"ตี 2 ครั้ง ครั้งละ × 0.6"` |
| ฉกพิษ | `strike_venom` | `""` |
| พันรัด | `coil_bind` | `"ลดความเร็ว"` |
| พุ่งชน | `charge_ram` | `"× 1.8 ต้องรวมพลัง 1 ตา"` |
| จิกตา | `peck_eyes` | `"ลดความแม่น"` |
| กัดฉีก | `bite_tear` | `""` |
| หอนปลุกใจ | `howl_rally` | `"โจมตี +20%"` |
| ขว้างหิน | `throw_rock` | `""` |
| ฉกของ | `snatch_item` | `""` |
| พ่นใย | `spit_web` | `""` |
| กัดพิษ | `bite_venom` | `""` |
| ขวิด | `gore` | `""` |
| เผ่นหนี | `flee` | `""` |
| ตะปบเพลิง | `claw_flame` | `""` |
| คำรามข่ม | `roar_intimidate` | `"ลดโจมตีผู้เล่น"` |
| ม้วนเกราะ | `curl_armor` | `"ป้องกัน +50%"` |
| กัดดูดเลือด | `bite_drain` | `""` |
| คลื่นเสียง | `sonic_wave` | `"มึนงง 15%"` |
| สัมผัสเย็น | `chill_touch` | `"ลดปราณ"` |
| ร่างหมอก | `mist_form` | `"หลบ +30%"` |
| วางไข่ | `lay_eggs` | `""` |
| ฟาดหาง | `tail_lash` | `""` |
| ฝ่ามือหมอก | `mist_palm` | `""` |
| ลอกวิชา | `mimic_skill` | `""` |
| กระโจนหลบ | `leap_evade` | `""` |
| ทุบศิลา | `stone_smash` | `""` |
| กำแพงหิน | `stone_wall` | `""` |
| กระทืบพื้น | `ground_stomp` | `"มึนงง"` |
| ฟันดาบ | `saber_slash` | `""` |
| ปาผงตา | `blinding_powder` | `""` |
| หมัดเพลิง | `flame_punch` | `""` |
| กินยา | `take_pill` | `""` |
| ฝ่ามือเหล็ก | `iron_palm_strike` | `""` |
| กายาทอง | `golden_body` | `"ป้องกัน +40%"` |
| มีดบิน | `flying_dagger` | `""` |
| ระเบิดควัน | `smoke_bomb` | `"หลบ +40%"` |

ตัวอย่าง:

```json
{
  "id": "howl_rally",
  "owner": "monster",
  "name": "หอนปลุกใจ",
  "note": "โจมตี +20%"
}
```

```json
{
  "id": "bite_tear",
  "owner": "monster",
  "name": "กัดฉีก",
  "note": ""
}
```

---

## ไฟล์ที่ 3: `src/data/monsters.json` (22 รายการ)

ตารางต้นทางที่ 1 — ค่าพลัง:

| รหัส | ชื่อ | ระดับ | ธาตุ | เลือด | โจมตี | ป้องกัน | เร็ว | ถิ่น |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `m01_rat_ironfang` | หนูเขี้ยวเหล็ก | ธรรมดา | ดิน | 40 | 6 | 2 | 14 | ป่าชั้นนอก |
| `m02_snake_mistgreen` | งูเขียวหมอก | ธรรมดา | ไม้ | 55 | 8 | 3 | 11 | ป่าชั้นนอก |
| `m03_boar_stonehide` | หมูป่าหนังหิน | ธรรมดา | ดิน | 70 | 9 | 8 | 6 | ป่าชั้นนอก |
| `m04_crow_shadow` | กาเงา | ธรรมดา | ทอง | 45 | 9 | 2 | 16 | ป่าชั้นนอก กลางคืน |
| `m05_wolf_silverfur` | หมาป่าขนเงิน | ธรรมดา | ทอง | 120 | 16 | 7 | 13 | ป่าชั้นกลาง |
| `m06_ape_cliff` | ลิงผาหิน | ธรรมดา | ดิน | 140 | 15 | 9 | 12 | ป่าชั้นกลาง |
| `m07_spider_mistweb` | แมงมุมใยหมอก | ธรรมดา | น้ำ | 110 | 14 | 6 | 10 | ป่าชั้นกลาง |
| `m08_deer_jadehorn` | กวางเขาหยก | ธรรมดา | ไม้ | 130 | 12 | 8 | 15 | ป่าชั้นกลาง เช้าตรู่ |
| `m09_tiger_flamestripe` | เสือลายเพลิง | ธรรมดา | ไฟ | 260 | 30 | 14 | 14 | ป่าชั้นลึก |
| `m10_centipede_blackarmor` | ตะขาบเกราะดำ | ธรรมดา | ดิน | 300 | 26 | 20 | 9 | ป่าชั้นลึก |
| `m11_bat_bloodwing` | ค้างคาวปีกโลหิต | ธรรมดา | ไฟ | 200 | 28 | 10 | 17 | ป่าชั้นลึก กลางคืน |
| `m12_wraith_mist` | วิญญาณหมอก | ธรรมดา | น้ำ | 220 | 32 | 8 | 12 | ป่าชั้นลึก กลางคืน และสุสาน |
| `e01_alpha_silverwolf` | จ่าฝูงหมาป่าเงิน | จ่าฝูง | ทอง | 420 | 24 | 12 | 14 | ป่าชั้นกลาง |
| `e02_queen_mistspider` | ราชินีแมงมุมหมอก | จ่าฝูง | น้ำ | 480 | 22 | 14 | 9 | ป่าชั้นกลาง |
| `e03_elder_flametiger` | เสือเพลิงเฒ่า | จ่าฝูง | ไฟ | 800 | 42 | 20 | 13 | ป่าชั้นลึก |
| `e04_centipede_thousand` | ตะขาบพันปล้อง | จ่าฝูง | ดิน | 800 | 38 | 30 | 8 | ป่าชั้นลึก และสุสาน ชั้น 2 |
| `k01_ape_whitemist` | วานรหมอกขาว | ราชันย์ | ไม้ | 1,100 | 50 | 26 | 15 | ใจกลางป่าชั้นลึก |
| `b01_guardian_stone` | องครักษ์ศิลา | บอสแดน | ดิน | 1,300 | 50 | 24 | 7 | สุสาน ชั้น 3 |
| `h01_bandit_forest` | โจรป่า | ธรรมดา | ไม่มี | 80 | 10 | 5 | 10 | ทางเข้าป่า เหตุการณ์ |
| `h02_rival_disciple` | ศิษย์สำนักคู่อริ | ธรรมดา | ไฟ | 230 | 26 | 14 | 12 | ป่าชั้นกลางและลึก เหตุการณ์ |
| `h03_senior_arrogant` | ศิษย์พี่ผู้ยโส | จ่าฝูง | ทอง | 520 | 38 | 22 | 14 | รอบชิงประลอง |
| `h04_tomb_raider` | นักล่าสมบัติ | จ่าฝูง | น้ำ | 380 | 34 | 16 | 16 | สุสาน ชั้น 2 |

ตารางต้นทางที่ 2 — จุดเด่นและจุดอ่อน ใช้เฉพาะช่อง "จุดเด่น" และ "จุดอ่อนพิเศษ" ส่วนช่องสกิล ท่าไม้ตาย และดรอป แปลงไว้ให้แล้วในตารางจับคู่:

| ชื่อ | จุดเด่น | จุดอ่อนพิเศษ | สกิล | ท่าไม้ตาย | ดรอปหลัก |
| --- | --- | --- | --- | --- | --- |
| หนูเขี้ยวเหล็ก | เร็ว โจมตีก่อนเสมอ | เลือดน้อย | กัดซ้ำ (ตี 2 ครั้ง ครั้งละ × 0.6) | | เขี้ยวเหล็ก |
| งูเขียวหมอก | พิษ เสียเลือด 5 ต่อตา 3 ตา | ยาแก้พิษล้างได้ทันที | ฉกพิษ, พันรัด (ลดความเร็ว) | | ดีงู |
| หมูป่าหนังหิน | ป้องกันสูง | ช้า หลบการพุ่งชนได้ง่าย (+20%) | พุ่งชน (× 1.8 ต้องรวมพลัง 1 ตา) | | แก่นอสูรชั้นต่ำ |
| กาเงา | หลบเก่ง 30% | ตั้งรับแล้วสวนกลับโดนแน่นอน | จิกตา (ลดความแม่น) | | แก่นอสูรชั้นต่ำ |
| หมาป่าขนเงิน | มาเป็นคู่ ตัวที่สองเข้ามาเมื่อตัวแรกเลือดต่ำกว่า 50% | กลัวไฟ ถือคบไฟแล้วตัวที่สองไม่มา | กัดฉีก, หอนปลุกใจ (โจมตี +20%) | | แก่นอสูรชั้นต่ำ |
| ลิงผาหิน | ขโมยยาจากเข็มขัด 1 ช่อง | ชนะแล้วได้ของคืน | ขว้างหิน, ฉกของ | | แก่นอสูรชั้นต่ำ |
| แมงมุมใยหมอก | ใยพัน ผู้เล่นหลบไม่ได้ 2 ตา | ไหม้แล้วใยขาดทันที | พ่นใย, กัดพิษ | | สมุนไพรปราณ |
| กวางเขาหยก | หนีเมื่อเลือดต่ำกว่า 40% | ลดความเร็วก่อนแล้วหนีไม่ได้ | ขวิด, เผ่นหนี | | เขากวางหยก |
| เสือลายเพลิง | โจมตีแรง ติดไหม้ | หลังใช้ตะปบเพลิง ป้องกันลด 1 ตา | ตะปบเพลิง, คำรามข่ม (ลดโจมตีผู้เล่น) | | ขนเพลิง แก่นอสูรชั้นกลาง |
| ตะขาบเกราะดำ | ป้องกันสูงมาก มีพิษ | เข็มปราณทะลุเกราะ | กัดพิษ, ม้วนเกราะ (ป้องกัน +50%) | | แก่นอสูรชั้นกลาง |
| ค้างคาวปีกโลหิต | ดูดเลือดคืน 50% ของความเสียหาย | ติดไหม้แล้วดูดเลือดไม่ได้ | กัดดูดเลือด, คลื่นเสียง (มึนงง 15%) | | แก่นอสูรชั้นกลาง |
| วิญญาณหมอก | รับความเสียหายจากการโจมตีธรรมดาแค่ 50% | วิชาที่ใช้ปราณทำความเสียหายเต็ม | สัมผัสเย็น (ลดปราณ), ร่างหมอก (หลบ +30%) | | สมุนไพรปราณ |
| จ่าฝูงหมาป่าเงิน | เรียกลูกฝูงมาช่วยตี | ขัดจังหวะการหอนได้ | กัดฉีก, หอนปลุกใจ | **หอนเรียกฝูง** เลือดต่ำกว่า 50% (ตี 3 ครั้ง ครั้งละ × 1.0) | แก่นอสูรชั้นกลาง เขี้ยวจ่าฝูง |
| ราชินีแมงมุมหมอก | วางไข่เพิ่มพิษทุก 3 ตา | ไหม้ล้างใยและไข่ | พ่นใย, กัดพิษ, วางไข่ | **รังใยมรณะ** ตาที่ 6 (พันทั้งตัว เสียเลือด 3 ตา) | สมุนไพรปราณ × 3 ไหมหมอก |
| เสือเพลิงเฒ่า | ทุกการโจมตีติดไหม้ | ธาตุน้ำล้างไหม้และลดโจมตี | ตะปบเพลิง, คำรามข่ม | **เพลิงคำราม** เลือดต่ำกว่า 40% (× 2.5) | ขนเพลิง × 2 แก่นอสูรชั้นกลาง × 2 |
| ตะขาบพันปล้อง | ฟื้นเลือด 3% ต่อตา | พิษของมันย้อนเข้าตัวเมื่อโดนขัดจังหวะ | กัดพิษ, ม้วนเกราะ, ฟาดหาง | **พายุพันขา** ตาที่ 5 และทุก 5 ตา (ตี 4 ครั้ง ครั้งละ × 0.8) | แก่นอสูรชั้นกลาง × 2 เกราะดำ |
| วานรหมอกขาว | ลอกวิชาล่าสุดที่ผู้เล่นใช้ | ใช้วิชาอ่อนล่อให้ลอก แล้วค่อยใช้วิชาแรง | ฝ่ามือหมอก, ลอกวิชา, กระโจนหลบ | **พันหมอกบดบัง** เลือดต่ำกว่า 50% (× 2.2 และผู้เล่นหลบไม่ได้ 2 ตา) | ผลหมอกขาว หรือสิทธิ์เจรจา |
| องครักษ์ศิลา | ช่วงที่ 2 (เลือดต่ำกว่า 50%) เกราะแตก โจมตี +30% ป้องกันเหลือครึ่ง | ธาตุไม้ และจุดผนึกที่หน้าผากเปิดหลังท่าไม้ตาย 1 ตา | ทุบศิลา, กำแพงหิน, กระทืบพื้น (มึนงง) | **ผนึกศิลาถล่ม** ทุก 4 ตา (× 2.4) และ **คำสั่งสุดท้าย** ครั้งเดียวเมื่อเลือดต่ำกว่า 15% (× 3.0) | ใจศิลา คัมภีร์ 1 เล่ม |
| โจรป่า | ขู่กรรโชก หนีเมื่อเสียเปรียบ | ติดสินบนหรือขู่กลับได้ | ฟันดาบ, ปาผงตา | | อีแปะ |
| ศิษย์สำนักคู่อริ | ใช้ยาฟื้นเลือด 1 ครั้ง | ขัดจังหวะตอนกินยา | หมัดเพลิง, กินยา | | อีแปะ ยา 1 เม็ด |
| ศิษย์พี่ผู้ยโส | เปิดด้วยท่าแรงเสมอ | ยโส ถ้าเลือดผู้เล่นต่ำกว่า 30% จะเสียตาเยาะเย้ย 1 ตา | ฝ่ามือเหล็ก, กายาทอง (ป้องกัน +40%) | **กระบี่ร้อยเงา** ตาที่ 4 และทุก 6 ตา (× 2.3) | รางวัลประลอง |
| นักล่าสมบัติ | เร็วมาก วางกับดักก่อนสู้ | เจรจาแบ่งสมบัติแทนการสู้ได้ | มีดบิน, ระเบิดควัน (หลบ +40%) | **ตาข่ายเหล็ก** เลือดต่ำกว่า 50% (ผู้เล่นขยับไม่ได้ 1 ตา แล้วโดน × 2.0) | อีแปะ ป้ายเข้าสุสาน |

| ฟิลด์ | มาจาก |
| --- | --- |
| `id` `name` | ตารางค่าพลัง ช่อง "รหัส" และ "ชื่อ" |
| `tier` `element` | ช่อง "ระดับ" และ "ธาตุ" แปลตามตารางคำแปล |
| `stats` | `hp` = เลือด, `atk` = โจมตี, `def` = ป้องกัน, `spd` = เร็ว |
| `spawn` `habitats` `skills` `drops` `art` | ตารางจับคู่ที่ 1 |
| `traits` | array ที่มีข้อความเดียว คือช่อง "จุดเด่น" ทั้งช่องตามตัวอักษร |
| `hiddenWeakness` | ช่อง "จุดอ่อนพิเศษ" ทั้งช่องตามตัวอักษร |
| `ultimates` | ตารางจับคู่ที่ 2 อสูรที่ไม่อยู่ในตารางนั้นใช้ `[]` |
| `coins` `phase2` | ตารางจับคู่ที่ 3 มีเฉพาะ 4 ตัวที่อยู่ในตารางนั้น ตัวอื่นไม่มีฟิลด์นี้ |

ในฟิลด์ `habitats`: `depth` ของ `forest` คือชั้นของป่า (1 ชั้นนอก 2 ชั้นกลาง 3 ชั้นลึก) และของ `tomb` คือชั้นของสุสาน ส่วน `slots` คือยามที่พบ รายการที่ตารางจับคู่ไม่ได้ใส่ `depth` คือตั้งใจ หมายถึงพบได้ทุกชั้นของที่นั้น ไม่ต้องเติม

### ตารางจับคู่ที่ 1 — ทุกตัว

| รหัส | `spawn` | `habitats` | `skills` | `drops` | `art` |
| --- | --- | --- | --- | --- | --- |
| `m01_rat_ironfang` | `"wild"` | `[{"location": "forest", "depth": 1, "slots": ["any"]}]` | `["bite_double"]` | `[{"item": "mat_iron_fang", "qty": 1, "chance": 0.6}]` | `"monster/m01_rat_ironfang.webp"` |
| `m02_snake_mistgreen` | `"wild"` | `[{"location": "forest", "depth": 1, "slots": ["any"]}]` | `["strike_venom", "coil_bind"]` | `[{"item": "mat_snake_gall", "qty": 1, "chance": 0.6}]` | `"monster/m02_snake_mistgreen.webp"` |
| `m03_boar_stonehide` | `"wild"` | `[{"location": "forest", "depth": 1, "slots": ["any"]}]` | `["charge_ram"]` | `[{"item": "mat_beast_core_low", "qty": 1, "chance": 0.6}]` | `"monster/m03_boar_stonehide.webp"` |
| `m04_crow_shadow` | `"wild"` | `[{"location": "forest", "depth": 1, "slots": ["evening", "night"]}]` | `["peck_eyes"]` | `[{"item": "mat_beast_core_low", "qty": 1, "chance": 0.6}]` | `"monster/m04_crow_shadow.webp"` |
| `m05_wolf_silverfur` | `"wild"` | `[{"location": "forest", "depth": 2, "slots": ["any"]}]` | `["bite_tear", "howl_rally"]` | `[{"item": "mat_beast_core_low", "qty": 1, "chance": 0.6}]` | `"monster/m05_wolf_silverfur.webp"` |
| `m06_ape_cliff` | `"wild"` | `[{"location": "forest", "depth": 2, "slots": ["any"]}]` | `["throw_rock", "snatch_item"]` | `[{"item": "mat_beast_core_low", "qty": 1, "chance": 0.6}]` | `"monster/m06_ape_cliff.webp"` |
| `m07_spider_mistweb` | `"wild"` | `[{"location": "forest", "depth": 2, "slots": ["any"]}]` | `["spit_web", "bite_venom"]` | `[{"item": "mat_spirit_herb", "qty": 1, "chance": 0.6}]` | `"monster/m07_spider_mistweb.webp"` |
| `m08_deer_jadehorn` | `"wild"` | `[{"location": "forest", "depth": 2, "slots": ["dawn"]}]` | `["gore", "flee"]` | `[{"item": "mat_jade_antler", "qty": 1, "chance": 0.6}]` | `"monster/m08_deer_jadehorn.webp"` |
| `m09_tiger_flamestripe` | `"wild"` | `[{"location": "forest", "depth": 3, "slots": ["any"]}]` | `["claw_flame", "roar_intimidate"]` | `[{"item": "mat_flame_fur", "qty": 1, "chance": 0.6}, {"item": "mat_beast_core_mid", "qty": 1, "chance": 0.3}]` | `"monster/m09_tiger_flamestripe.webp"` |
| `m10_centipede_blackarmor` | `"wild"` | `[{"location": "forest", "depth": 3, "slots": ["any"]}]` | `["bite_venom", "curl_armor"]` | `[{"item": "mat_beast_core_mid", "qty": 1, "chance": 0.6}]` | `"monster/m10_centipede_blackarmor.webp"` |
| `m11_bat_bloodwing` | `"wild"` | `[{"location": "forest", "depth": 3, "slots": ["evening", "night"]}]` | `["bite_drain", "sonic_wave"]` | `[{"item": "mat_beast_core_mid", "qty": 1, "chance": 0.6}]` | `"monster/m11_bat_bloodwing.webp"` |
| `m12_wraith_mist` | `"wild"` | `[{"location": "forest", "depth": 3, "slots": ["evening", "night"]}, {"location": "tomb", "slots": ["any"]}]` | `["chill_touch", "mist_form"]` | `[{"item": "mat_spirit_herb", "qty": 1, "chance": 0.6}]` | `"monster/m12_wraith_mist.webp"` |
| `e01_alpha_silverwolf` | `"wild"` | `[{"location": "forest", "depth": 2, "slots": ["any"]}]` | `["bite_tear", "howl_rally"]` | `[{"item": "mat_beast_core_mid", "qty": 1, "chance": 0.8}, {"item": "mat_alpha_fang", "qty": 1, "chance": 0.35}]` | `"monster/e01_alpha_silverwolf.webp"` |
| `e02_queen_mistspider` | `"wild"` | `[{"location": "forest", "depth": 2, "slots": ["any"]}]` | `["spit_web", "bite_venom", "lay_eggs"]` | `[{"item": "mat_spirit_herb", "qty": 3, "chance": 0.8}, {"item": "mat_mist_silk", "qty": 1, "chance": 0.35}]` | `"monster/e02_queen_mistspider.webp"` |
| `e03_elder_flametiger` | `"wild"` | `[{"location": "forest", "depth": 3, "slots": ["any"]}]` | `["claw_flame", "roar_intimidate"]` | `[{"item": "mat_flame_fur", "qty": 2, "chance": 0.8}, {"item": "mat_beast_core_mid", "qty": 2, "chance": 0.8}]` | `"monster/e03_elder_flametiger.webp"` |
| `e04_centipede_thousand` | `"wild"` | `[{"location": "forest", "depth": 3, "slots": ["any"]}, {"location": "tomb", "depth": 2, "slots": ["any"]}]` | `["bite_venom", "curl_armor", "tail_lash"]` | `[{"item": "mat_beast_core_mid", "qty": 2, "chance": 0.8}, {"item": "mat_black_carapace", "qty": 1, "chance": 0.35}]` | `"monster/e04_centipede_thousand.webp"` |
| `k01_ape_whitemist` | `"scripted"` | `[{"location": "forest", "depth": 3, "slots": ["any"]}]` | `["mist_palm", "mimic_skill", "leap_evade"]` | `[{"item": "mat_whitemist_fruit", "qty": 1, "chance": 1}]` | `"monster/k01_ape_whitemist.webp"` |
| `b01_guardian_stone` | `"scripted"` | `[{"location": "tomb", "depth": 3, "slots": ["any"]}]` | `["stone_smash", "stone_wall", "ground_stomp"]` | `[{"item": "mat_stone_heart", "qty": 1, "chance": 1}, {"item": "it_skill_manual", "qty": 1, "chance": 1}]` | `"monster/b01_guardian_stone_p1.webp"` |
| `h01_bandit_forest` | `"scripted"` | `[{"location": "forest", "depth": 1, "slots": ["any"]}]` | `["saber_slash", "blinding_powder"]` | `[]` | `"char/h01_bandit_forest.webp"` |
| `h02_rival_disciple` | `"scripted"` | `[{"location": "forest", "depth": 2, "slots": ["any"]}, {"location": "forest", "depth": 3, "slots": ["any"]}]` | `["flame_punch", "take_pill"]` | `[{"item": "pill_heal", "qty": 1, "chance": 0.5}]` | `"char/h02_rival_disciple.webp"` |
| `h03_senior_arrogant` | `"scripted"` | `[{"location": "sect_yard", "slots": ["any"]}]` | `["iron_palm_strike", "golden_body"]` | `[]` | `"char/h03_senior_arrogant.webp"` |
| `h04_tomb_raider` | `"scripted"` | `[{"location": "tomb", "depth": 2, "slots": ["any"]}]` | `["flying_dagger", "smoke_bomb"]` | `[{"item": "it_tomb_token", "qty": 1, "chance": 1}]` | `"char/h04_tomb_raider.webp"` |

### ตารางจับคู่ที่ 2 — ท่าไม้ตาย (8 ตัว รวม 9 ท่า)

| รหัส | `ultimates` |
| --- | --- |
| `e01_alpha_silverwolf` | `[{"id": "howl_pack", "name": "หอนเรียกฝูง", "trigger": {"type": "hpBelow", "value": 0.5}, "hits": 3, "mult": 1.0, "interruptible": true}]` |
| `e02_queen_mistspider` | `[{"id": "web_nest_deadly", "name": "รังใยมรณะ", "trigger": {"type": "turn", "first": 6}, "hits": 1, "mult": null, "interruptible": true, "note": "พันทั้งตัว เสียเลือด 3 ตา"}]` |
| `e03_elder_flametiger` | `[{"id": "flame_roar", "name": "เพลิงคำราม", "trigger": {"type": "hpBelow", "value": 0.4}, "hits": 1, "mult": 2.5, "interruptible": true}]` |
| `e04_centipede_thousand` | `[{"id": "thousand_leg_storm", "name": "พายุพันขา", "trigger": {"type": "turn", "first": 5, "every": 5}, "hits": 4, "mult": 0.8, "interruptible": true}]` |
| `k01_ape_whitemist` | `[{"id": "mist_shroud", "name": "พันหมอกบดบัง", "trigger": {"type": "hpBelow", "value": 0.5}, "hits": 1, "mult": 2.2, "interruptible": true, "note": "ผู้เล่นหลบไม่ได้ 2 ตา"}]` |
| `b01_guardian_stone` | `[{"id": "seal_stone_collapse", "name": "ผนึกศิลาถล่ม", "trigger": {"type": "turn", "first": 4, "every": 4}, "hits": 1, "mult": 2.4, "interruptible": true}, {"id": "final_command", "name": "คำสั่งสุดท้าย", "trigger": {"type": "hpBelow", "value": 0.15, "once": true}, "hits": 1, "mult": 3.0, "interruptible": true}]` |
| `h03_senior_arrogant` | `[{"id": "hundred_shadow_sword", "name": "กระบี่ร้อยเงา", "trigger": {"type": "turn", "first": 4, "every": 6}, "hits": 1, "mult": 2.3, "interruptible": true}]` |
| `h04_tomb_raider` | `[{"id": "iron_net", "name": "ตาข่ายเหล็ก", "trigger": {"type": "hpBelow", "value": 0.5}, "hits": 1, "mult": 2.0, "interruptible": true, "note": "ผู้เล่นขยับไม่ได้ 1 ตา แล้วจึงโจมตี"}]` |

### ตารางจับคู่ที่ 3 — ฟิลด์เฉพาะตัว

| รหัส | ฟิลด์เพิ่ม |
| --- | --- |
| `b01_guardian_stone` | `"phase2": {"hpBelow": 0.5, "atkMult": 1.3, "defMult": 0.5, "art": "monster/b01_guardian_stone_p2.webp"}` |
| `h01_bandit_forest` | `"coins": {"min": 10, "max": 25}` |
| `h02_rival_disciple` | `"coins": {"min": 30, "max": 60}` |
| `h04_tomb_raider` | `"coins": {"min": 80, "max": 150}` |

### ตัวอย่าง 3 รายการ

จ่าฝูง มีท่าไม้ตายหนึ่งท่า:

```json
{
  "id": "e01_alpha_silverwolf",
  "name": "จ่าฝูงหมาป่าเงิน",
  "tier": "elite",
  "element": "metal",
  "stats": {"hp": 420, "atk": 24, "def": 12, "spd": 14},
  "spawn": "wild",
  "habitats": [{"location": "forest", "depth": 2, "slots": ["any"]}],
  "traits": ["เรียกลูกฝูงมาช่วยตี"],
  "hiddenWeakness": "ขัดจังหวะการหอนได้",
  "skills": ["bite_tear", "howl_rally"],
  "ultimates": [
    {"id": "howl_pack", "name": "หอนเรียกฝูง", "trigger": {"type": "hpBelow", "value": 0.5}, "hits": 3, "mult": 1.0, "interruptible": true}
  ],
  "drops": [
    {"item": "mat_beast_core_mid", "qty": 1, "chance": 0.8},
    {"item": "mat_alpha_fang", "qty": 1, "chance": 0.35}
  ],
  "art": "monster/e01_alpha_silverwolf.webp"
}
```

บอส มีท่าไม้ตายสองท่าและ `phase2`:

```json
{
  "id": "b01_guardian_stone",
  "name": "องครักษ์ศิลา",
  "tier": "boss",
  "element": "earth",
  "stats": {"hp": 1300, "atk": 50, "def": 24, "spd": 7},
  "spawn": "scripted",
  "habitats": [{"location": "tomb", "depth": 3, "slots": ["any"]}],
  "traits": ["ช่วงที่ 2 (เลือดต่ำกว่า 50%) เกราะแตก โจมตี +30% ป้องกันเหลือครึ่ง"],
  "hiddenWeakness": "ธาตุไม้ และจุดผนึกที่หน้าผากเปิดหลังท่าไม้ตาย 1 ตา",
  "skills": ["stone_smash", "stone_wall", "ground_stomp"],
  "ultimates": [
    {"id": "seal_stone_collapse", "name": "ผนึกศิลาถล่ม", "trigger": {"type": "turn", "first": 4, "every": 4}, "hits": 1, "mult": 2.4, "interruptible": true},
    {"id": "final_command", "name": "คำสั่งสุดท้าย", "trigger": {"type": "hpBelow", "value": 0.15, "once": true}, "hits": 1, "mult": 3.0, "interruptible": true}
  ],
  "drops": [
    {"item": "mat_stone_heart", "qty": 1, "chance": 1},
    {"item": "it_skill_manual", "qty": 1, "chance": 1}
  ],
  "phase2": {"hpBelow": 0.5, "atkMult": 1.3, "defMult": 0.5, "art": "monster/b01_guardian_stone_p2.webp"},
  "art": "monster/b01_guardian_stone_p1.webp"
}
```

คู่ต่อสู้ที่เป็นคน ภาพอยู่ใน `char/` และมี `coins`:

```json
{
  "id": "h02_rival_disciple",
  "name": "ศิษย์สำนักคู่อริ",
  "tier": "normal",
  "element": "fire",
  "stats": {"hp": 230, "atk": 26, "def": 14, "spd": 12},
  "spawn": "scripted",
  "habitats": [
    {"location": "forest", "depth": 2, "slots": ["any"]},
    {"location": "forest", "depth": 3, "slots": ["any"]}
  ],
  "traits": ["ใช้ยาฟื้นเลือด 1 ครั้ง"],
  "hiddenWeakness": "ขัดจังหวะตอนกินยา",
  "skills": ["flame_punch", "take_pill"],
  "ultimates": [],
  "drops": [{"item": "pill_heal", "qty": 1, "chance": 0.5}],
  "coins": {"min": 30, "max": 60},
  "art": "char/h02_rival_disciple.webp"
}
```

---

## ไฟล์ที่ 4: `src/data/recipes.json` (8 รายการ)

ตารางต้นทางคือตารางสูตรยาในไฟล์ที่ 1 กลุ่มที่ 2

ฟิลด์: `id` (ช่อง "รหัส") `product` (ค่าเดียวกับ `id`) `ingredients` `minSkill` (ช่อง "ฝีมือขั้นต่ำ")

| รหัส | `ingredients` |
| --- | --- |
| `pill_heal` | `[{"item": "mat_spirit_herb", "qty": 1}, {"item": "mat_snake_gall", "qty": 1}]` |
| `pill_qi` | `[{"item": "mat_spirit_herb", "qty": 2}]` |
| `pill_antidote` | `[{"item": "mat_snake_gall", "qty": 1}, {"item": "mat_iron_fang", "qty": 1}]` |
| `powder_repel` | `[{"item": "mat_iron_fang", "qty": 2}]` |
| `pill_boost` | `[{"item": "mat_beast_core_low", "qty": 1}, {"item": "mat_spirit_herb", "qty": 1}]` |
| `pill_body` | `[{"item": "mat_jade_antler", "qty": 1}, {"item": "mat_beast_core_mid", "qty": 1}]` |
| `pill_breakthrough` | `[{"item": "mat_beast_core_mid", "qty": 1}, {"item": "mat_flame_fur", "qty": 1}]` |
| `pill_foundation` | `[{"item": "mat_beast_core_mid", "qty": 3}, {"anyOf": ["mat_whitemist_fruit", "mat_stone_heart"], "qty": 1}]` |

ตัวอย่าง:

```json
{
  "id": "pill_heal",
  "product": "pill_heal",
  "ingredients": [
    {"item": "mat_spirit_herb", "qty": 1},
    {"item": "mat_snake_gall", "qty": 1}
  ],
  "minSkill": 1
}
```

```json
{
  "id": "pill_foundation",
  "product": "pill_foundation",
  "ingredients": [
    {"item": "mat_beast_core_mid", "qty": 3},
    {"anyOf": ["mat_whitemist_fruit", "mat_stone_heart"], "qty": 1}
  ],
  "minSkill": 4
}
```

---

## ไฟล์ที่ 5: `src/data/realms.json` (7 รายการ)

ตารางต้นทาง:

| ลำดับ | ขั้น | เลือด | โจมตี | ป้องกัน | ปราณที่ต้องสะสม | เงื่อนไขเพิ่ม |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ฝึกกาย ชั้น 1 | 100 | 10 | 5 | เริ่มต้น | |
| 2 | ฝึกกาย ชั้น 2 | 130 | 13 | 7 | 100 | |
| 3 | ฝึกกาย ชั้น 3 | 170 | 17 | 9 | 250 | |
| 4 | รวมปราณ ชั้น 1 | 240 | 24 | 13 | 500 | อ่านม้วนกระดาษโบราณออก (จิต 8 ขึ้นไป) |
| 5 | รวมปราณ ชั้น 2 | 310 | 31 | 17 | 900 | |
| 6 | รวมปราณ ชั้น 3 | 400 | 40 | 22 | 1,500 | |
| 7 | สร้างฐาน | 600 | 60 | 33 | 2,500 | ยาสร้างฐาน 1 เม็ด (จบบทที่ 1) |

| ฟิลด์ | มาจาก |
| --- | --- |
| `order` | ช่อง "ลำดับ" ใช้แทนรหัส ไฟล์นี้ไม่มีฟิลด์ `id` |
| `name` | ช่อง "ขั้น" ตามตัวอักษร |
| `hp` `atk` `def` | ช่อง "เลือด" "โจมตี" "ป้องกัน" |
| `qiRequired` | ช่อง "ปราณที่ต้องสะสม" โดย "เริ่มต้น" เขียนเป็น `0` |
| `stage` `major` `requires` | ตารางจับคู่ด้านล่าง |

| `order` | `stage` | `major` | `requires` |
| --- | --- | --- | --- |
| 1 | `"body_training"` | `false` | `{}` |
| 2 | `"body_training"` | `false` | `{}` |
| 3 | `"body_training"` | `false` | `{}` |
| 4 | `"qi_gathering"` | `true` | `{"hasItem": "it_ancient_scroll", "statMin": {"mind": 8}}` |
| 5 | `"qi_gathering"` | `false` | `{}` |
| 6 | `"qi_gathering"` | `false` | `{}` |
| 7 | `"foundation"` | `true` | `{"hasItem": "pill_foundation"}` |

ลำดับที่ 7 มีฟิลด์ `qualities` เพิ่มหนึ่งฟิลด์ มาจากตารางคุณภาพฐาน:

| คุณภาพฐาน | ที่มา | ผล |
| --- | --- | --- |
| ฐานสามัญ | ยาสร้างฐานระดับต่ำ ซื้อได้ | ค่าพลังตามตาราง |
| ฐานแกร่ง | ยาระดับกลาง ปรุงเองหรือรางวัลประลอง | ค่าพลัง +10% |
| ฐานสมบูรณ์ | ยาระดับสูง ต้องใช้ใจศิลาจากบอสสุสาน | ค่าพลัง +25% เปิดสายวิชาลับในบทที่ 2 |

ตัวอย่าง ลำดับที่ 4 และลำดับที่ 7 (คัดลอก `qualities` ไปใช้ได้เลย):

```json
{
  "order": 4,
  "name": "รวมปราณ ชั้น 1",
  "stage": "qi_gathering",
  "hp": 240,
  "atk": 24,
  "def": 13,
  "qiRequired": 500,
  "major": true,
  "requires": {"hasItem": "it_ancient_scroll", "statMin": {"mind": 8}}
}
```

```json
{
  "order": 7,
  "name": "สร้างฐาน",
  "stage": "foundation",
  "hp": 600,
  "atk": 60,
  "def": 33,
  "qiRequired": 2500,
  "major": true,
  "requires": {"hasItem": "pill_foundation"},
  "qualities": [
    {"id": "common", "name": "ฐานสามัญ", "pillGrade": "low", "statBonus": 0, "source": "ยาสร้างฐานระดับต่ำ ซื้อได้"},
    {"id": "strong", "name": "ฐานแกร่ง", "pillGrade": "mid", "statBonus": 0.1, "source": "ยาระดับกลาง ปรุงเองหรือรางวัลประลอง"},
    {"id": "perfect", "name": "ฐานสมบูรณ์", "pillGrade": "high", "statBonus": 0.25, "source": "ยาระดับสูง ต้องใช้ใจศิลาจากบอสสุสาน", "note": "เปิดสายวิชาลับในบทที่ 2"}
  ]
}
```

---

## ไฟล์ที่ 6: `src/data/locations.json` (8 รายการ)

ตารางต้นทาง:

| รหัส | สถานที่ | การกระทำ | ปลดล็อก |
| --- | --- | --- | --- |
| `village_square` | ลานหมู่บ้าน | รับงานจากผู้เฒ่า คุยกับชาวบ้าน ป้ายประกาศ | เริ่มต้น |
| `home` | เรือนพัก | นั่งฝึก นอน เก็บของ อัปเกรดเรือน | เริ่มต้น |
| `inn` | หอสุรา | ซื้อข่าวอสูร รับภารกิจ ฟังข่าวลือ | เริ่มต้น |
| `market` | ตลาด | ซื้อขายของ อาวุธ วัตถุดิบ | เริ่มต้น |
| `apothecary` | เรือนหมอยา | เรียนสูตร ปรุงยา ขายยา | วันที่ 2 |
| `sect_yard` | ลานสำนักสาขา | สอบเข้า ฝึก แลกวิชา ประลอง | ฝึกกาย ชั้น 3 |
| `forest` | ป่าหมอก (3 ชั้นลึก) | ล่าอสูร เก็บวัตถุดิบ สำรวจ | เริ่มต้น (ชั้นนอก) |
| `tomb` | สุสานโบราณ | ลงสำรวจ 3 ชั้น | รวมปราณ ชั้น 1 และมีป้ายเข้าสุสาน |

| ฟิลด์ | มาจาก |
| --- | --- |
| `id` | ช่อง "รหัส" |
| `name` | ช่อง "สถานที่" ไม่รวมวงเล็บ เช่น `ป่าหมอก` |
| `actions` `unlock` `art` | ตารางจับคู่ด้านล่าง |

`actions` ของ `market` มีรายการเดียวโดยตั้งใจ เพราะทั้งช่องคือการกระทำเดียว คือการซื้อขาย

| รหัส | `actions` | `unlock` | `art` |
| --- | --- | --- | --- |
| `village_square` | `["รับงานจากผู้เฒ่า", "คุยกับชาวบ้าน", "ป้ายประกาศ"]` | `{}` | `"bg/bg_village_square.webp"` |
| `home` | `["นั่งฝึก", "นอน", "เก็บของ", "อัปเกรดเรือน"]` | `{}` | `"bg/bg_home_lv1.webp"` |
| `inn` | `["ซื้อข่าวอสูร", "รับภารกิจ", "ฟังข่าวลือ"]` | `{}` | `"bg/bg_inn.webp"` |
| `market` | `["ซื้อขายของ อาวุธ วัตถุดิบ"]` | `{}` | `"bg/bg_market.webp"` |
| `apothecary` | `["เรียนสูตร", "ปรุงยา", "ขายยา"]` | `{"dayMin": 2}` | `"bg/bg_apothecary.webp"` |
| `sect_yard` | `["สอบเข้า", "ฝึก", "แลกวิชา", "ประลอง"]` | `{"realmMin": 3}` | `"bg/bg_sect_yard.webp"` |
| `forest` | `["ล่าอสูร", "เก็บวัตถุดิบ", "สำรวจ"]` | `{}` | `"bg/bg_forest_outer.webp"` |
| `tomb` | `["ลงสำรวจ"]` | `{"realmMin": 4, "hasItem": "it_tomb_token"}` | `"bg/bg_tomb_gate.webp"` |

สี่สถานที่มีฟิลด์เพิ่ม เขียนตามบล็อก JSON ด้านล่างตามตัวอักษร ค่าที่ไม่อยู่ในตารางต้นทาง เช่น พาธภาพของแต่ละระดับ และราคา `0` ของเรือนระดับเริ่มต้น ให้ใช้ตามบล็อกนั้น ตารางต้นทางของเรือนพักและป่าหมอกแนบไว้ให้เทียบตัวเลข

**`home`** เพิ่ม `levels`:

| ระดับ | ชื่อ | ราคา | ปราณต่อยาม | อื่น ๆ |
| --- | --- | --- | --- | --- |
| 1 | กระท่อมร้าง | เริ่มต้น | 15 | คลังของ 20 ช่อง |
| 2 | เรือนไม้ไผ่ | 400 อีแปะ | 25 | คลัง 40 ช่อง แปลงสมุนไพร 2 แปลง |
| 3 | เรือนจอมยุทธ์ | 1,500 อีแปะ | 35 | คลัง 80 ช่อง แปลงสมุนไพร 4 แปลง เตาปรุงยาส่วนตัว |

```json
{
  "id": "home",
  "name": "เรือนพัก",
  "actions": ["นั่งฝึก", "นอน", "เก็บของ", "อัปเกรดเรือน"],
  "unlock": {},
  "art": "bg/bg_home_lv1.webp",
  "levels": [
    {"level": 1, "name": "กระท่อมร้าง", "price": 0, "qiPerSlot": 15, "storage": 20, "herbPlots": 0, "furnace": false, "art": "bg/bg_home_lv1.webp"},
    {"level": 2, "name": "เรือนไม้ไผ่", "price": 400, "qiPerSlot": 25, "storage": 40, "herbPlots": 2, "furnace": false, "art": "bg/bg_home_lv2.webp"},
    {"level": 3, "name": "เรือนจอมยุทธ์", "price": 1500, "qiPerSlot": 35, "storage": 80, "herbPlots": 4, "furnace": true, "art": "bg/bg_home_lv3.webp"}
  ]
}
```

**`forest`** เพิ่ม `nightArt` และ `depths`:

| ชั้น | ขั้นที่เหมาะ | ปลดล็อก |
| --- | --- | --- |
| ชั้นนอก | ฝึกกาย ชั้น 1 ถึง 2 | เริ่มต้น |
| ชั้นกลาง | ฝึกกาย ชั้น 3 ถึง รวมปราณ ชั้น 1 | ชนะอสูรชั้นนอกครบ 4 ชนิด |
| ชั้นลึก | รวมปราณ ชั้น 1 ถึง 3 | ชนะจ่าฝูงชั้นกลาง 1 ตัว |

```json
{
  "id": "forest",
  "name": "ป่าหมอก",
  "actions": ["ล่าอสูร", "เก็บวัตถุดิบ", "สำรวจ"],
  "unlock": {},
  "art": "bg/bg_forest_outer.webp",
  "nightArt": "bg/bg_forest_night.webp",
  "depths": [
    {"depth": 1, "name": "ชั้นนอก", "realmRange": [1, 2], "unlock": {}, "art": "bg/bg_forest_outer.webp"},
    {"depth": 2, "name": "ชั้นกลาง", "realmRange": [3, 4], "unlock": {"defeat": {"location": "forest", "depth": 1, "tier": "normal", "distinct": 4}}, "art": "bg/bg_forest_mid.webp"},
    {"depth": 3, "name": "ชั้นลึก", "realmRange": [4, 6], "unlock": {"defeat": {"location": "forest", "depth": 2, "tier": "elite", "count": 1}}, "art": "bg/bg_forest_deep.webp"}
  ]
}
```

**`sect_yard`** เพิ่ม `arenaArt`:

```json
{
  "id": "sect_yard",
  "name": "ลานสำนักสาขา",
  "actions": ["สอบเข้า", "ฝึก", "แลกวิชา", "ประลอง"],
  "unlock": {"realmMin": 3},
  "art": "bg/bg_sect_yard.webp",
  "arenaArt": "bg/bg_arena.webp"
}
```

**`tomb`** เพิ่ม `depths`:

```json
{
  "id": "tomb",
  "name": "สุสานโบราณ",
  "actions": ["ลงสำรวจ"],
  "unlock": {"realmMin": 4, "hasItem": "it_tomb_token"},
  "art": "bg/bg_tomb_gate.webp",
  "depths": [
    {"depth": 1, "name": "ชั้น 1", "art": "bg/bg_tomb_f1.webp"},
    {"depth": 2, "name": "ชั้น 2", "art": "bg/bg_tomb_f2.webp"},
    {"depth": 3, "name": "ชั้น 3", "art": "bg/bg_tomb_f3_boss.webp"}
  ]
}
```

---

## ไฟล์ที่ 7: `src/data/npcs.json` (8 รายการ)

GDD ไม่มีตารางตัวละคร รายชื่อนี้มาจากเอกสารแพ็กภาพที่ 2 ฟิลด์: `id` `name` `location` `art` โดย `art` คือ `char/<id>.webp` และ `location` เป็น `null` เมื่อ GDD ไม่ได้ระบุที่อยู่ประจำ เลขรหัสข้าม `n06` กับ `n08` โดยตั้งใจ ใช้ตามตารางนี้

| `id` | `name` | `location` |
| --- | --- | --- |
| `n01_elder_chief` | ผู้เฒ่าหัวหน้าหมู่บ้าน | `"village_square"` |
| `n02_innkeeper` | เถ้าแก่เนี้ยหอสุรา | `"inn"` |
| `n03_old_apothecary` | หมอยาเฒ่า | `"apothecary"` |
| `n04_peddler` | พ่อค้าเร่ | `null` |
| `n05_branch_master` | อาจารย์ผู้คุมสำนักสาขา | `"sect_yard"` |
| `n07_friend_disciple` | สหายร่วมรุ่น | `null` |
| `n09_mysterious_lady` | หญิงลึกลับชุดขาว | `null` |
| `n10_beast_kid` | เด็กเลี้ยงสัตว์ | `null` |

ตัวอย่าง:

```json
{
  "id": "n01_elder_chief",
  "name": "ผู้เฒ่าหัวหน้าหมู่บ้าน",
  "location": "village_square",
  "art": "char/n01_elder_chief.webp"
}
```

```json
{
  "id": "n04_peddler",
  "name": "พ่อค้าเร่",
  "location": null,
  "art": "char/n04_peddler.webp"
}
```

---

## ไฟล์ที่ 8: `src/data/pets.json` (3 รายการ)

ตารางต้นทาง:

| รหัส | ชื่อ | บทบาท | ความสามารถ |
| --- | --- | --- | --- |
| `pet_wolf` | ลูกหมาป่าเงิน | โจมตี | ทุก 3 ตา ตีเสริม × 0.8 |
| `pet_turtle` | เต่าหินน้อย | ป้องกัน | ทุก 4 ตา รับความเสียหายแทน 1 ครั้ง |
| `pet_bird` | นกเพลิงน้อย | สนับสนุน | ทุก 3 ตา ฟื้นปราณ 8 และทำให้ศัตรูติดไหม้ |

| ฟิลด์ | มาจาก |
| --- | --- |
| `id` `name` | ช่อง "รหัส" และ "ชื่อ" |
| `role` | โจมตี = `"attack"`, ป้องกัน = `"defense"`, สนับสนุน = `"support"` |
| `ability.everyTurns` | ตัวเลขหลังคำว่า "ทุก" ในช่อง "ความสามารถ" |
| `ability.desc` | ข้อความที่เหลือของช่องนั้นหลัง "ทุก N ตา" ตามตัวอักษร |
| `art` | array สองค่า: `pet/<id>_1.webp` และ `pet/<id>_2.webp` |

ตัวอย่าง:

```json
{
  "id": "pet_wolf",
  "name": "ลูกหมาป่าเงิน",
  "role": "attack",
  "ability": {"everyTurns": 3, "desc": "ตีเสริม × 0.8"},
  "art": ["pet/pet_wolf_1.webp", "pet/pet_wolf_2.webp"]
}
```

---

## ไฟล์ทดสอบ: `tests/data_tables.test.ts`

สร้างไฟล์นี้เป็นอย่างแรก ด้วยเนื้อหานี้ตามตัวอักษร

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Pins the facts copied out of the GDD tables: how many rows, which ids, and
// the column totals. A mistyped number or id fails here, by name, before
// anything is built on top of it. Shape is checked by the Zod schemas (P0-04).
//
// These are the GDD v1 starting values. When a later work order changes one on
// purpose (balance tuning in P2-05, economy in P4-04), it updates the GDD table
// and the total here in the same commit. Never edit a total to make a failing
// run pass.

type Row = Record<string, any>;

const load = (name: string): Row[] =>
  JSON.parse(readFileSync(new URL(`../src/data/${name}.json`, import.meta.url), "utf8")) as Row[];
const ids = (rows: Row[]): string[] => rows.map((r) => r.id as string);
const sum = (rows: Row[], pick: (r: Row) => number): number =>
  Math.round(rows.reduce((total, r) => total + pick(r), 0) * 100) / 100;
const count = (rows: Row[], key: string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const r of rows) out[r[key] as string] = (out[r[key] as string] ?? 0) + 1;
  return out;
};

const realms = load("realms");
const locations = load("locations");
const monsters = load("monsters");
const skills = load("skills");
const items = load("items");
const recipes = load("recipes");
const npcs = load("npcs");
const pets = load("pets");

const playerSkills = skills.filter((s) => s.owner === "player");
const monsterSkills = skills.filter((s) => s.owner === "monster");
const location = (id: string): Row => locations.find((l) => l.id === id) ?? {};

describe("realms.json", () => {
  it("has the 7 realms of chapter 1 in order", () => {
    expect(realms.map((r) => r.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it("matches the GDD column totals", () => {
    expect(sum(realms, (r) => r.hp)).toBe(1950);
    expect(sum(realms, (r) => r.atk)).toBe(195);
    expect(sum(realms, (r) => r.def)).toBe(106);
    expect(sum(realms, (r) => r.qiRequired)).toBe(5750);
  });
  it("marks the two major breakthroughs and the three foundation qualities", () => {
    expect(realms.filter((r) => r.major).map((r) => r.order)).toEqual([4, 7]);
    expect(ids(realms[6]?.qualities ?? [])).toEqual(["common", "strong", "perfect"]);
  });
});

describe("locations.json", () => {
  it("has the 8 locations", () => {
    expect(ids(locations)).toEqual([
      "village_square", "home", "inn", "market", "apothecary", "sect_yard", "forest", "tomb",
    ]);
  });
  it("carries the house, forest and tomb sub-tables", () => {
    const levels: Row[] = location("home").levels ?? [];
    expect(levels.map((l) => l.price)).toEqual([0, 400, 1500]);
    expect(levels.map((l) => l.qiPerSlot)).toEqual([15, 25, 35]);
    expect(levels.map((l) => l.storage)).toEqual([20, 40, 80]);
    expect(levels.map((l) => l.herbPlots)).toEqual([0, 2, 4]);
    expect((location("forest").depths ?? []).map((d: Row) => d.depth)).toEqual([1, 2, 3]);
    expect((location("tomb").depths ?? []).map((d: Row) => d.depth)).toEqual([1, 2, 3]);
  });
});

describe("monsters.json", () => {
  it("has the 22 opponents", () => {
    expect(ids(monsters)).toEqual([
      "m01_rat_ironfang", "m02_snake_mistgreen", "m03_boar_stonehide", "m04_crow_shadow",
      "m05_wolf_silverfur", "m06_ape_cliff", "m07_spider_mistweb", "m08_deer_jadehorn",
      "m09_tiger_flamestripe", "m10_centipede_blackarmor", "m11_bat_bloodwing", "m12_wraith_mist",
      "e01_alpha_silverwolf", "e02_queen_mistspider", "e03_elder_flametiger", "e04_centipede_thousand",
      "k01_ape_whitemist", "b01_guardian_stone",
      "h01_bandit_forest", "h02_rival_disciple", "h03_senior_arrogant", "h04_tomb_raider",
    ]);
  });
  it("matches the GDD column totals", () => {
    expect(sum(monsters, (m) => m.stats.hp)).toBe(7800);
    expect(sum(monsters, (m) => m.stats.atk)).toBe(539);
    expect(sum(monsters, (m) => m.stats.def)).toBe(280);
    expect(sum(monsters, (m) => m.stats.spd)).toBe(267);
  });
  it("matches the tier and element counts", () => {
    expect(count(monsters, "tier")).toEqual({ normal: 14, elite: 6, king: 1, boss: 1 });
    expect(count(monsters, "element")).toEqual({ earth: 6, metal: 4, water: 4, fire: 4, wood: 3, none: 1 });
    expect(count(monsters, "spawn")).toEqual({ wild: 16, scripted: 6 });
  });
  it("has 9 ultimates, two of them on the boss", () => {
    expect(monsters.flatMap((m) => ids(m.ultimates))).toEqual([
      "howl_pack", "web_nest_deadly", "flame_roar", "thousand_leg_storm", "mist_shroud",
      "seal_stone_collapse", "final_command", "hundred_shadow_sword", "iron_net",
    ]);
    expect(sum(monsters.flatMap((m) => m.ultimates as Row[]), (u) => u.mult ?? 0)).toBe(16.2);
    expect(sum(monsters.flatMap((m) => m.ultimates as Row[]), (u) => u.hits)).toBe(14);
  });
  it("keeps drop quantities and chances as the work order lists them", () => {
    const drops = monsters.flatMap((m) => m.drops as Row[]);
    expect(drops).toHaveLength(26);
    expect(sum(drops, (d) => d.qty)).toBe(31);
    expect(sum(drops, (d) => d.chance)).toBe(17.05);
    const coins = monsters.filter((m) => m.coins).map((m) => [m.id, m.coins.min, m.coins.max]);
    expect(coins).toEqual([
      ["h01_bandit_forest", 10, 25], ["h02_rival_disciple", 30, 60], ["h04_tomb_raider", 80, 150],
    ]);
  });
});

describe("skills.json", () => {
  it("has the 11 player skills", () => {
    expect(ids(playerSkills)).toEqual([
      "s_basic_strike", "s_iron_palm", "s_vine_whip", "s_flame_fist", "s_rock_fall", "s_stone_skin",
      "s_flow_step", "s_lion_roar", "s_qi_needle", "s_tree_breath", "s_blazing_sun",
    ]);
    expect(sum(playerSkills, (s) => s.qiCost)).toBe(115);
    expect(sum(playerSkills, (s) => s.mult ?? 0)).toBe(11.9);
    expect(playerSkills.filter((s) => s.interrupt).map((s) => s.id)).toEqual(["s_lion_roar", "s_qi_needle"]);
  });
  it("has the 36 monster skills", () => {
    expect(ids(monsterSkills).sort()).toEqual([
      "bite_double", "bite_drain", "bite_tear", "bite_venom", "blinding_powder", "charge_ram",
      "chill_touch", "claw_flame", "coil_bind", "curl_armor", "flame_punch", "flee", "flying_dagger",
      "golden_body", "gore", "ground_stomp", "howl_rally", "iron_palm_strike", "lay_eggs", "leap_evade",
      "mimic_skill", "mist_form", "mist_palm", "peck_eyes", "roar_intimidate", "saber_slash",
      "smoke_bomb", "snatch_item", "sonic_wave", "spit_web", "stone_smash", "stone_wall",
      "strike_venom", "tail_lash", "take_pill", "throw_rock",
    ]);
  });
});

describe("items.json and recipes.json", () => {
  it("has 35 items in 6 kinds", () => {
    expect(count(items, "kind")).toEqual({ weapon: 3, armor: 3, accessory: 2, pill: 8, material: 12, misc: 7 });
    expect(new Set(ids(items)).size).toBe(35);
    expect(sum(items, (i) => i.price ?? 0)).toBe(630);
  });
  it("has the 8 recipes", () => {
    expect(ids(recipes)).toEqual([
      "pill_heal", "pill_qi", "pill_antidote", "powder_repel",
      "pill_boost", "pill_body", "pill_breakthrough", "pill_foundation",
    ]);
    expect(sum(recipes, (r) => r.minSkill)).toBe(17);
    expect(sum(recipes.flatMap((r) => r.ingredients as Row[]), (i) => i.qty)).toBe(18);
  });
});

describe("npcs.json and pets.json", () => {
  it("has the 8 characters and 3 pets", () => {
    expect(ids(npcs)).toEqual([
      "n01_elder_chief", "n02_innkeeper", "n03_old_apothecary", "n04_peddler",
      "n05_branch_master", "n07_friend_disciple", "n09_mysterious_lady", "n10_beast_kid",
    ]);
    expect(ids(pets)).toEqual(["pet_wolf", "pet_turtle", "pet_bird"]);
    expect(pets.map((p) => p.ability.everyTurns)).toEqual([3, 4, 3]);
  });
});

describe("references between files", () => {
  const itemIds = new Set(ids(items));
  const monsterSkillIds = new Set(ids(monsterSkills));
  it("every monster skill id exists in skills.json", () => {
    const missing = monsters.flatMap((m) => (m.skills as string[]).filter((s) => !monsterSkillIds.has(s)));
    expect(missing).toEqual([]);
  });
  it("every dropped item and every recipe ingredient exists in items.json", () => {
    const used = [
      ...monsters.flatMap((m) => (m.drops as Row[]).map((d) => d.item as string)),
      ...recipes.map((r) => r.product as string),
      ...recipes.flatMap((r) => (r.ingredients as Row[]).flatMap((i) => (i.anyOf ?? [i.item]) as string[])),
    ];
    expect(used.filter((id) => !itemIds.has(id))).toEqual([]);
  });
});
```

## เกณฑ์ผ่าน

1. `npm run check` ผ่าน โดยทดสอบใน `tests/data_tables.test.ts` ผ่านครบ 17 ข้อ
2. `git diff` ของ `tests/data_tables.test.ts` เทียบกับเนื้อหาในใบงานนี้ ไม่มีความต่าง
3. `src/data/` มีไฟล์ใหม่ 8 ไฟล์ตามชื่อในใบงาน ไม่มีไฟล์อื่นถูกสร้างหรือแก้
4. ทุกข้อความภาษาไทยในไฟล์ข้อมูลพบได้ในใบงานนี้ตามตัวอักษร

## รายงานส่งงาน

ตามรูปแบบใน `CLAUDE.md` และเพิ่ม:

- จำนวนรายการของแต่ละไฟล์
- จุดที่ตารางต้นทางกับตารางจับคู่ดูขัดกัน หรือจุดที่ไม่แน่ใจว่าควรแปลงอย่างไร พร้อมบอกว่าเลือกทำแบบไหน ห้ามเงียบแล้วเดา
