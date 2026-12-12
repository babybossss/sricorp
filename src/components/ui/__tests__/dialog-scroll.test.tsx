import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * ด่านกัน **กล่อง Dialog เลื่อนไม่ได้บนมือถือ** กลับมาอีก
 *
 * เคสจริงที่เกิดแล้ว (12/12): พื้นที่เลื่อน (`overflow-auto`) ถูกวางไว้ที่ `div`
 * ชั้นนอกซึ่งเป็น **พ่อ** ของ `DialogPrimitive.Content`
 *
 * Radix ล็อกการเลื่อนของทั้งหน้าตอนเปิดกล่อง แล้วปล่อยให้เลื่อนได้เฉพาะ
 * **ตัว Content กับลูกของมัน** → พื้นที่เลื่อนที่อยู่ "ชั้นนอก" ถูกบล็อก
 * **บนมือถือจึงเลื่อนไม่ได้เลย ฟอร์มบันทึกรายการที่ยาวกว่าจอกรอกไม่จบ**
 *
 * บนจอคอมแทบไม่เห็นปัญหา (จอสูงพอ · wheel ลอดได้บางกรณี) จึงหลุดไปถึงมือผู้ใช้
 *
 * **ทำไมอ่านซอร์สแทนที่จะเรนเดอร์จริง**: โปรเจกต์นี้รันเทสต์บน `environment: "node"`
 * ไม่มี jsdom และ Radix Dialog เรนเดอร์ผ่าน Portal ซึ่ง `renderToStaticMarkup`
 * (วิธีที่เทสต์ component ตัวอื่นใช้) คืนค่าว่าง · ด่านนี้จึงตรวจที่ซอร์ส
 * แบบเดียวกับ `no-hardcoded-period.test.ts` ที่มีอยู่แล้ว
 */
const SRC = readFileSync(join(process.cwd(), "src/components/ui/dialog.tsx"), "utf8");

/** ตัดบล็อกคอมเมนต์ออก ไม่งั้นข้อความอธิบายในคอมเมนต์จะทำให้ด่านผ่านแบบหลอกๆ */
const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** บล็อกของ `DialogContent` อย่างเดียว — `SheetContent` มีพื้นที่เลื่อนในลูกของมันเอง */
const dialogBlock = (() => {
  const start = CODE.indexOf("const DialogContent");
  const end = CODE.indexOf("DialogContent.displayName");
  expect(start, "หา DialogContent ในซอร์สไม่เจอ — ด่านนี้จะตรวจอะไรไม่ได้เลย").toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return CODE.slice(start, end);
})();

describe("กล่อง Dialog ต้องเลื่อนได้บนจอเล็ก", () => {
  it("ตัว Content เองต้องถือพื้นที่เลื่อน", () => {
    expect(dialogBlock, "Content ต้องเลื่อนแนวตั้งได้เอง").toMatch(/overflow-y-auto/);
  });

  it("ต้องจำกัดความสูงไม่ให้เกินจอ ไม่งั้นไม่มีอะไรให้เลื่อน", () => {
    expect(dialogBlock).toMatch(/max-h-\[calc\(100dvh/);
  });

  it("ความสูงต้องคิดจาก dvh ไม่ใช่ vh", () => {
    // `vh` บนมือถือนับรวมแถบที่อยู่ของเบราว์เซอร์ที่ยุบ-ขยายได้ กล่องจะสูงเกินจอจริง
    expect(dialogBlock, "ห้ามใช้ 100vh").not.toMatch(/max-h-\[calc\(100vh/);
  });

  it("กล่องชั้นนอกต้องไม่ถือพื้นที่เลื่อนไว้เอง", () => {
    // บรรทัดของ div ชั้นนอกคือบรรทัดที่มี `fixed inset-0`
    const outer = dialogBlock.split("\n").filter((l) => l.includes("fixed inset-0")).join("\n");
    expect(outer, "หาบรรทัดกล่องชั้นนอกไม่เจอ").not.toBe("");
    expect(outer, "พ่อของ Content ถือ overflow = นิ้วเลื่อนไม่ได้ (Radix บล็อก)").not.toMatch(/overflow-(auto|y-auto)/);
  });

  it("กันเลื่อนทะลุไปหน้าข้างหลัง", () => {
    expect(dialogBlock).toMatch(/overscroll-contain/);
  });

  it("หัวกล่องและแถบปุ่มต้องติดขอบตอนเลื่อน พร้อมพื้นทึบ", () => {
    // ปุ่ม "ปิด" และปุ่มหลัก (ถัดไป/บันทึก) ต้องกดได้เสมอโดยไม่ต้องเลื่อนไปหา
    for (const [name, marker] of [
      ["หัวกล่อง", "function DialogHeader"],
      ["แถบปุ่ม", "function DialogFooter"],
    ] as const) {
      const i = CODE.indexOf(marker);
      expect(i, `หา ${name} ไม่เจอ`).toBeGreaterThan(-1);
      const block = CODE.slice(i, i + 700);
      expect(block, `${name} ต้อง sticky`).toMatch(/sticky/);
      expect(block, `${name} ไม่มีพื้นทึบ เนื้อหาจะทะลุขึ้นมาซ้อน`).toMatch(/bg-surface/);
    }
  });
});
