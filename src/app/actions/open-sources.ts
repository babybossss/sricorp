"use server";

import { createClient } from "@/lib/supabase/server";
import { getAccess } from "@/lib/auth/session";
import { loadReference } from "@/lib/db/reference";
import { openSourcesFor } from "@/lib/db/clearing-link";
import { readPendingAccruals } from "@/lib/db/pending-accruals-server";
import { CF_CATEGORIES, type CashflowSection } from "@/lib/rules/tx-rules";

/**
 * รายการของค้างที่ยังเปิดอยู่ของผู้ถือในบัญชีพักหนึ่ง — ให้ฟอร์ม "เลือกว่าชำระใบไหน"
 * ยอดคงเหลืออ่านจาก DB ทุกครั้ง (ไม่คำนวณในหน้าจอ) · ใช้ session ของผู้ใช้ (RLS)
 *
 * `cashflow` = หมวดกระแสเงินสดของใบที่กำลังจะล้าง (ฟอร์มอ่านจากบรรทัดที่ engine คืน)
 * → คืนเฉพาะของค้างที่หมวดตรงกัน ผู้ใช้จึงไม่มีทางเลือกใบข้ามหมวด
 * (ด่านจริงอยู่ที่ `postEntry()` ซึ่งอ่านยอดและหมวดใหม่เองทั้งหมด · ที่นี่คือความสะดวก)
 * ไม่ส่งมา = ไม่กรองหมวด (ใบที่ไม่มีเงินเคลื่อน เช่น ตัดหนี้สูญ)
 */
export type OpenSource = {
  id: string;
  label: string;
  docDate: string;
  subCode: string;
  /** หมวดกระแสเงินสดของใบต้นทาง — ฟอร์มกรองด้วยหมวดนี้แล้ว เก็บไว้ให้แสดงได้ */
  cashflow: CashflowSection;
  assetId: string | null;
  accrued: number;
  outstanding: number;
  clearedCount: number;
};
export type OpenSourcesOutcome = { ok: true; items: OpenSource[] } | { ok: false; message: string };

export async function listOpenSources(req: {
  ownerId: string;
  account: string;
  cashflow?: CashflowSection | null;
}): Promise<OpenSourcesOutcome> {
  const access = await getAccess();
  if (!access.user) return { ok: false, message: "เข้าสู่ระบบหมดอายุ — ให้เข้าสู่ระบบใหม่" };
  if (typeof req?.ownerId !== "string" || typeof req?.account !== "string") {
    return { ok: false, message: "ไม่ได้ระบุผู้ถือหรือบัญชีพัก" };
  }
  const cashflow = req.cashflow ?? null;
  if (cashflow !== null && !CF_CATEGORIES.includes(cashflow)) {
    return { ok: false, message: `หมวดกระแสเงินสด ${String(cashflow)} ไม่รู้จัก` };
  }
  const ref = await loadReference();
  if (!ref.ok) return { ok: false, message: `โหลดข้อมูลอ้างอิงไม่ได้ (${ref.error})` };
  let supabase;
  try {
    supabase = await createClient();
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  const read = await readPendingAccruals(supabase, ref.ref.coaCodeById);
  if (!read.ok) return { ok: false, message: read.error };
  return {
    ok: true,
    items: openSourcesFor(read.items, req.ownerId, req.account, cashflow).map((p) => ({
      id: p.id,
      label: p.memo ?? p.subCode,
      docDate: p.docDate,
      subCode: p.subCode,
      cashflow: p.cashflow,
      assetId: p.assetId,
      accrued: p.accruedAmount,
      outstanding: p.outstanding,
      clearedCount: p.postedClearings.length,
    })),
  };
}
