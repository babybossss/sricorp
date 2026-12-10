import { describe, expect, it } from "vitest";
import { config } from "@/middleware";

/**
 * ด่านกัน **ไฟล์ที่มือถือต้องดึงแบบไม่ส่ง cookie** หลุดเข้าไปอยู่หลังตัวกั้นสิทธิ์
 *
 * เคสจริงที่เกิดแล้ว (12/12): `/manifest.webmanifest` ไม่ได้ถูกยกเว้นในตัวกั้น
 * ตอนกด "เพิ่มไปยังหน้าจอโฮม" มือถือดึง manifest **โดยไม่ส่ง cookie**
 * ตัวกั้นจึง redirect ไป `/login` (307) → อ่าน manifest ไม่ได้ →
 * ไม่ได้ชื่อแอป ไม่ได้ไอคอน ไม่ได้โหมดเต็มจอ
 *
 * **อาการนี้ไม่มี error ให้เห็นที่ไหนเลย** ไอคอนเงียบๆ กลายเป็นตัวอักษรบนพื้นเทา
 * และดูจากในเครื่อง (ล็อกอินแล้ว cookie ติดไปด้วย) จะไม่เจอ ต้องยิงแบบไม่มี cookie ถึงเห็น
 *
 * เทสต์นี้อ่าน regex จาก `config.matcher` ตัวจริงที่ Next ใช้ ไม่ได้เขียนเงื่อนไขซ้ำ
 */
describe("ตัวกั้นสิทธิ์ต้องไม่ครอบไฟล์ static ที่มือถือดึงแบบไม่ส่ง cookie", () => {
  const patterns = (config.matcher as readonly string[]).map((m) => new RegExp(`^${m}$`));
  const caught = (path: string) => patterns.some((re) => re.test(path));

  /** ไฟล์ที่ **ต้องไม่** ถูกตัวกั้นจับ — ไม่งั้นมือถือติดตั้งแอปไม่สำเร็จ */
  const MUST_PASS = [
    "/manifest.webmanifest",
    "/apple-touch-icon.png",
    "/icon-192.png",
    "/icon-512.png",
    "/icon-maskable-512.png",
    "/sri-logo.png",
    "/favicon.ico",
  ];

  it.each(MUST_PASS)("%s ต้องไม่ถูกตัวกั้นจับ", (path) => {
    expect(caught(path), `${path} ถูก redirect ไป /login แล้วมือถือจะอ่านไม่ได้`).toBe(false);
  });

  /**
   * ขากลับ — ด่านนี้จะไร้ความหมายถ้า matcher ไม่จับอะไรเลย
   * (เช่นมีคนแก้เป็น regex ที่ว่างหรือกว้างเกินจนไม่ครอบหน้าไหน)
   */
  it.each(["/dashboard", "/ledger", "/reports", "/settings/banks", "/import"])(
    "%s ต้องยังถูกตัวกั้นจับอยู่",
    (path) => {
      expect(caught(path), `${path} หลุดจากตัวกั้น = หน้าที่ต้องล็อกอินเปิดได้โดยไม่ล็อกอิน`).toBe(true);
    }
  );
});
