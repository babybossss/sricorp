import type { TxFormApi } from "./use-tx-form";
import { TX_TYPES } from "@/lib/rules/tx-rules";

/**
 * ข้อความยืนยันว่าใบที่แล้วบันทึกแล้ว — ต้องเรียก **ก่อน** ล้างฟอร์ม (อ่านจาก draft ของใบที่เพิ่งบันทึก)
 * ระบบไม่มีเลขที่เอกสารให้ จึงบอกด้วย ประเภท · หมวด · ผู้ถือ · ยอด ที่ผู้ใช้เพิ่งกรอก
 */
export function savedSummary(api: TxFormApi, outcome: { transactionIds: string[]; replayed: boolean }): string {
  const { draft, sub } = api;
  const type = TX_TYPES.find((t) => t.key === draft.typeKey)?.label ?? "";
  const holder = api.reference.owners.find((o) => o.id === draft.holderId)?.name ?? "";
  const n = outcome.transactionIds.length;
  const what = [type, sub?.label].filter(Boolean).join(" · ");
  const head = outcome.replayed ? "ใบที่แล้วเพิ่งบันทึกไปแล้ว ระบบไม่ได้ลงซ้ำ" : "บันทึกใบที่แล้วเรียบร้อย";
  const amount = draft.amount.trim() ? ` ฿ ${draft.amount.trim()}` : "";
  return `${head}: ${what}${amount} · ถือในชื่อ ${holder}${n > 1 ? ` (${n} รายการคู่กัน)` : ""}`;
}
