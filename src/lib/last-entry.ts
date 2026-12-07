/**
 * ผู้ถือและประเภทที่ใช้ล่าสุด — จำไว้เติมให้ล่วงหน้าในฟอร์มบันทึกรายการ
 *
 * เติมให้ได้เท่านั้น **ห้ามข้ามขั้น** (ผู้ถือผิด = เงินไปอยู่ผิดคน งบดุลยังดุลและไม่มีอะไรฟ้อง)
 * **ห้ามเรียกตอนสร้าง store/ตอน render** — อ่านใน effect หลัง mount เท่านั้น (กัน hydrate ไม่ตรง)
 */
export const LAST_ENTRY_KEY = "sri-os:last-entry";

export type LastEntry = { typeKey: string; holderId: string };

export function readLastEntry(): LastEntry | null {
  try {
    const raw = window.localStorage.getItem(LAST_ENTRY_KEY);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object") return null;
    const { typeKey, holderId } = v as Record<string, unknown>;
    if (typeof typeKey !== "string" || typeof holderId !== "string" || !typeKey || !holderId) return null;
    return { typeKey, holderId };
  } catch {
    // อ่านไม่ได้/ข้อมูลเสีย = ไม่เติมให้ ไม่ใช่พัง
    return null;
  }
}

export function writeLastEntry(entry: LastEntry): void {
  try {
    window.localStorage.setItem(LAST_ENTRY_KEY, JSON.stringify(entry));
  } catch {
    // โหมดส่วนตัวหรือปิด site data → จำไม่ได้ แต่การบันทึกรายการต้องไม่พังเพราะเรื่องนี้
  }
}
