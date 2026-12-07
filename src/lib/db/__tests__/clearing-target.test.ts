import { describe, expect, it } from "vitest";
import { chooseClearingTarget, type AccrualReduction, type ReductionCashflow } from "@/lib/db/clearing-link";
import { clearingRefFor, type PendingAccrual } from "@/lib/db/pending-accruals";
import { findSub, type CashflowSection } from "@/lib/rules/tx-rules";

/**
 * ตัวตัดสินว่าใบที่ลดบัญชีพัก "ล้างของค้างใบไหน" — ฟังก์ชันล้วน จึงเทสต์ได้ทุกทางปฏิเสธ
 * รวมทางที่ action เรียกไม่ถึงเพราะ engine เติมข้อมูลครบเสมอ
 * (บทเรียนข้อ 3: เทสต์ที่ส่งข้อมูลครบเสมอ จะไม่มีวันแตะเส้นทางที่ข้อมูลขาด)
 */

const OWNER = "11111111-1111-4111-8111-111111111111";

/** ของค้างหนึ่งใบ — หมวด CF อ่านจากตารางกฎของหมวดย่อย ไม่ได้พิมพ์เอง */
const pending = (id: string, subCode: string, outstanding: number, docDate: string, clearedCount = 0): PendingAccrual => {
  const sub = findSub(subCode)!.sub;
  return {
    id,
    ownerId: OWNER,
    account: sub.accrualCoa!,
    typeKey: findSub(subCode)!.type.key,
    subCode,
    cashflow: sub.cashflow,
    docDate,
    memo: null,
    assetId: null,
    contactId: null,
    attachments: [],
    accruedAmount: outstanding,
    postedClearings: Array.from({ length: clearedCount }, (_, i) => ({ id: clearingRefFor(id, i + 1), amount: 0 })),
    clearedOutside: 0,
    outstanding,
  };
};

const reduction = (amount: number, cashflow: ReductionCashflow, account = "1220"): AccrualReduction => ({
  ownerId: OWNER,
  account,
  amount,
  cashflow,
});
const section = (s: CashflowSection): ReductionCashflow => ({ ok: true, section: s });

const FEE = "aaaaaaaa-0000-4000-8000-000000000001"; // ค่าธรรมเนียมรับ (ดำเนินงาน)
const CAPITAL = "bbbbbbbb-0000-4000-8000-000000000002"; // เพิ่มทุน (จัดหาเงิน)
const fee = (amount = 100_000, docDate = "2026-10-05", cleared = 0) => pending(FEE, "inc.fee", amount, docDate, cleared);
const capital = (amount = 500_000, docDate = "2026-10-01") => pending(CAPITAL, "fin.capital", amount, docDate);

describe("chooseClearingTarget · หมวดกระแสเงินสดต้องตรงกับใบต้นทาง", () => {
  it("หมวดตรงกัน → ผูกใบนั้น และเลขอ้างอิงนับต่อจากประวัติ", () => {
    const r = chooseClearingTarget([capital(), fee(100_000, "2026-10-05", 2)], reduction(100_000, section("operating")));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.target.id).toBe(FEE);
      expect(r.sourceRef).toBe(clearingRefFor(FEE, 3));
    }
  });

  it("เลือกใบข้ามหมวด → ปฏิเสธ พร้อมบอกหมวดที่ต้องใช้ (ไม่ใช่ 'ไม่มียอดค้างเหลือ')", () => {
    const r = chooseClearingTarget([capital(), fee()], reduction(100_000, section("financing")), FEE);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toMatch(/ดำเนินงาน/);
      expect(r.message).toMatch(/inv\.collect_other_operating/);
      expect(r.message).not.toMatch(/ไม่มียอดค้างเหลือ/);
    }
  });

  it("ไม่เลือก + เหลือแต่ของค้างคนละหมวด → ปฏิเสธ ไม่ผูกให้เองเงียบๆ", () => {
    const r = chooseClearingTarget([capital()], reduction(500_000, section("operating")));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toMatch(/จัดหาเงิน/);
      expect(r.message).toMatch(/inv\.collect_other_financing/);
    }
  });

  it("ไม่เลือก + แต่ละหมวดเหลือใบเดียว → ผูกใบของหมวดตัวเอง", () => {
    const op = chooseClearingTarget([capital(), fee()], reduction(100_000, section("operating")));
    expect(op.ok && op.target.id).toBe(FEE);
    const fin = chooseClearingTarget([capital(), fee()], reduction(500_000, section("financing")));
    expect(fin.ok && fin.target.id).toBe(CAPITAL);
  });

  it("หลายใบในหมวดเดียวกัน → บังคับเลือก (ด่านเดิมไม่หลุดเพราะเพิ่มมิติหมวด)", () => {
    const other = pending("cccccccc-0000-4000-8000-000000000003", "inc.fee", 20_000, "2026-10-09");
    const r = chooseClearingTarget([fee(), other, capital()], reduction(10_000, section("operating")));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/มีของค้างหลายใบ ต้องเลือกว่าชำระใบไหน/);
  });

  it("ไม่มีของค้างเลย → ข้อความเดิมที่บอกทางออก ไม่ใช่ข้อความเรื่องหมวด", () => {
    const r = chooseClearingTarget([], reduction(100, section("operating")));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toMatch(/ไม่มีของค้างเหลืออยู่เลย/);
      expect(r.message).not.toMatch(/กระแสเงินสด/);
    }
  });

  it("ชำระเกินยอดค้างของใบที่หมวดตรงกัน → ปฏิเสธ แม้ยอดรวมของบัญชียังพอ", () => {
    const r = chooseClearingTarget([capital(), fee()], reduction(100_001, section("operating")), FEE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/เกินยอดค้างคงเหลือ/);
  });

  it("ใบที่ไม่มีเงินเคลื่อน (ตัดหนี้สูญ/ปรับปรุง) → ไม่กรองหมวด เพราะไม่มีอะไรไปโผล่ผิดหมวดได้", () => {
    const r = chooseClearingTarget([capital()], reduction(50_000, { ok: false, reason: "noCash" }));
    expect(r.ok && r.target.id).toBe(CAPITAL);
  });

  it("มีเงินเคลื่อนแต่บอกหมวดไม่ได้ → ปฏิเสธ ไม่ใช่ตกไปเส้นทางที่ไม่กรองหมวด", () => {
    // ทางนี้ action เรียกไม่ถึง (engine เติม cfCategory ให้ทุกบรรทัด) แต่ถ้าวันหนึ่งหลุด
    // ต้องไม่กลายเป็นการล้างข้ามหมวดเงียบๆ
    const r = chooseClearingTarget([capital(), fee()], reduction(100_000, { ok: false, reason: "unknown" }), FEE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/ไม่ได้บอกว่าลงกระแสเงินสดหมวดไหน/);
  });

  it("บัญชีพักที่มีทางล้างหมวดเดียว (ค่าเช่าค้างรับ) ยังทำงานเหมือนเดิม", () => {
    const rent = pending("dddddddd-0000-4000-8000-000000000004", "inc.rent", 9_000, "2026-10-02");
    expect(rent.account).toBe("1200");
    const r = chooseClearingTarget([rent], reduction(9_000, section("operating"), "1200"));
    expect(r.ok && r.target.id).toBe(rent.id);
  });
});
