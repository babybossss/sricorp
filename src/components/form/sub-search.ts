import type { SubCategory } from "@/lib/rules/tx-rules";

/**
 * ค้นหมวดย่อย — ฟังก์ชันล้วน (ไม่แตะกฎบัญชี แค่กรองรายการที่ตารางกฎให้มา)
 *
 * ค้นจาก `label` (ไทย) · `en` · `plain` (คำอธิบาย) · ไม่สนตัวพิมพ์เล็กใหญ่
 * แยกคำค้นด้วยช่องว่าง: ต้องเจอ **ทุกคำ** (จะได้พิมพ์ "ดอกเบี้ย จำนอง" แล้วแคบลง)
 */
const norm = (s: string): string => s.normalize("NFC").toLocaleLowerCase("th-TH").replace(/\s+/g, " ").trim();

export function filterSubs<T extends Pick<SubCategory, "label" | "en" | "plain">>(subs: readonly T[], query: string): T[] {
  const tokens = norm(query).split(" ").filter(Boolean);
  if (tokens.length === 0) return [...subs];
  return subs.filter((s) => {
    const hay = norm(`${s.label} ${s.en ?? ""} ${s.plain}`);
    return tokens.every((t) => hay.includes(t));
  });
}
