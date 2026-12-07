import { describe, expect, it } from "vitest";
import { derivePendingAccruals, type PendingAccrual } from "@/lib/db/pending-accruals";
import type { LedgerViewRow } from "@/lib/db/ledger-entries";
import { findSub } from "@/lib/rules/tx-rules";

/**
 * ของค้างในบัญชีพักเดียวกันแต่ **คนละหมวดกระแสเงินสด** ต้องไม่จับคู่ข้ามกัน
 *
 * `1220` ลูกหนี้อื่น เป็นกองรวมของต้นทางสามหมวด CF (ดำเนินงาน · ลงทุน · จัดหาเงิน)
 * ถ้าการอนุมานว่า "ใบไหนถูกลดนอกแท็บ" จับ FIFO ที่ (ผู้ถือ, บัญชี) เฉยๆ
 * เงินที่เก็บจากค่าธรรมเนียม (ดำเนินงาน) จะถูกนับว่าล้างใบเพิ่มทุน (จัดหาเงิน) ที่เก่ากว่า
 * → ยอดรวมถูกและลูกหนี้ไม่ติดลบ แต่**งบกระแสเงินสดบอกว่าเงินมาจากกิจกรรมผิดประเภท**
 * ซึ่งมองไม่เห็นจากหน้าจอ
 */

const OWNER = "11111111-1111-4111-8111-111111111111";
const CODES = ["1100", "1220", "3100", "4400"] as const;
const coaCodeById = Object.fromEntries(CODES.map((c) => [`coa-${c}`, c]));

let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

type Leg = { code: string; debit?: number; credit?: number };

/** หนึ่งรายการ = หลายบรรทัดของ `v_ledger_posted` (เขียนเท่าที่ `derivePendingAccruals` อ่าน) */
function txn(a: { subCode: string; docDate: string; cashDate?: string | null; legs: Leg[] }): LedgerViewRow[] {
  const id = uuid();
  // หมวด CF ที่ลงสมุดจริงมาจากตารางกฎของหมวดย่อย (เหมือนที่ engine ตั้งให้ทุกบรรทัด)
  const cf = findSub(a.subCode)?.sub.cashflow ?? null;
  return a.legs.map((l, i) => ({
    transaction_id: id,
    owner_id: OWNER,
    txn_type_code: a.subCode,
    doc_date: a.docDate,
    cash_date: a.cashDate ?? null,
    doc_no: null,
    txn_asset_id: null,
    contact_id: "cccccccc-0000-4000-8000-000000000001",
    counter_owner_id: null,
    intercompany_nature: null,
    txn_memo: a.subCode,
    attachments: [],
    source: "manual",
    source_ref: null,
    reverses_id: null,
    created_at: `${a.docDate}T00:00:0${i}Z`,
    line_id: uuid(),
    coa_id: `coa-${l.code}`,
    bank_account_id: l.code === "1100" ? "aaaaaaaa-0000-4000-8000-000000000001" : null,
    debit: l.debit ?? 0,
    credit: l.credit ?? 0,
    cf_category: cf,
    line_asset_id: null,
    line_memo: null,
  }));
}

/** ตั้งค้างรับ: ลูกหนี้อื่นเพิ่ม เงินสดยังไม่เคลื่อน */
const accrue = (subCode: string, amount: number, docDate: string, incomeCoa: string) =>
  txn({ subCode, docDate, legs: [{ code: "1220", debit: amount }, { code: incomeCoa, credit: amount }] });

/** เพิ่มทุน 500,000 ที่ยังไม่ได้รับเงิน (จัดหาเงิน) */
const capitalAccrual = (amount = 500_000, docDate = "2026-10-01") => accrue("fin.capital", amount, docDate, "3100");
/** ค่าธรรมเนียมรับที่ยังไม่ได้รับเงิน (ดำเนินงาน) */
const feeAccrual = (amount = 100_000, docDate = "2026-10-05") => accrue("inc.fee", amount, docDate, "4400");

/** ใบที่ลด 1220 โดยไม่มีเลขอ้างอิงการล้าง (ลงเอง · นำเข้ายอดตั้งต้น · ของเก่าก่อนมีด่าน) */
const reducedOutsideTab = (route: string, amount: number, docDate = "2026-10-20") =>
  txn({ subCode: route, docDate, cashDate: docDate, legs: [{ code: "1100", debit: amount }, { code: "1220", credit: amount }] });

/** คืนของค้างโดยคีย์ด้วยหมวดย่อยของต้นทาง (เทสต์นี้ใช้หมวดละใบ ยกเว้นที่ระบุ) */
function derive(sources: LedgerViewRow[][], reductions: LedgerViewRow[][]): PendingAccrual[] {
  const all = [...sources, ...reductions].flat();
  return derivePendingAccruals(
    {
      candidates: sources.flat(),
      clearings: [],
      reversals: [],
      accountLines: all.filter((r) => coaCodeById[r.coa_id] === "1220"),
    },
    coaCodeById
  );
}
const bySub = (items: PendingAccrual[]) => new Map(items.map((p) => [p.subCode, p]));

describe("1220 ลูกหนี้อื่น · ของค้างคนละหมวดกระแสเงินสดในบัญชีเดียวกัน", () => {
  it("เก็บเงินค่าธรรมเนียม (ดำเนินงาน) ต้องนับว่าล้างใบค่าธรรมเนียม ไม่ใช่ใบเพิ่มทุนที่เก่ากว่า", () => {
    const by = bySub(derive([capitalAccrual(), feeAccrual()], [reducedOutsideTab("inv.collect_other_operating", 100_000)]));

    expect(by.get("inc.fee")!.clearedOutside).toBe(100_000);
    expect(by.get("inc.fee")!.outstanding).toBe(0);
    // ใบเพิ่มทุนต้องไม่ถูกแตะ — ไม่งั้นค่าธรรมเนียมจะยังค้างอยู่ แล้วเงินก้อนนี้
    // ถูกนับเป็นการรับเงินเพิ่มทุน = กระแสเงินสดจากกิจกรรมจัดหาเงิน
    expect(by.get("fin.capital")!.clearedOutside).toBe(0);
    expect(by.get("fin.capital")!.outstanding).toBe(500_000);
  });

  it("เก็บเงินฝั่งจัดหาเงิน ก็ต้องนับว่าล้างใบจัดหาเงิน ไม่ใช่ใบค่าธรรมเนียมที่เก่ากว่า", () => {
    const by = bySub(
      derive(
        [capitalAccrual(500_000, "2026-10-07"), feeAccrual(100_000, "2026-10-01")], // ค่าธรรมเนียมเก่ากว่า
        [reducedOutsideTab("inv.collect_other_financing", 500_000)]
      )
    );

    expect(by.get("fin.capital")!.clearedOutside).toBe(500_000);
    expect(by.get("fin.capital")!.outstanding).toBe(0);
    expect(by.get("inc.fee")!.clearedOutside).toBe(0);
    expect(by.get("inc.fee")!.outstanding).toBe(100_000);
  });

  it("หลายใบในหมวดเดียวกัน → FIFO ในหมวดนั้น (ใบเก่าสุดของหมวดก่อน) ไม่ข้ามไปหมวดอื่น", () => {
    const olderFee = feeAccrual(30_000, "2026-10-02");
    const newerFee = feeAccrual(70_000, "2026-10-09");
    const items = derive([capitalAccrual(), olderFee, newerFee], [reducedOutsideTab("inv.collect_other_operating", 50_000)]);
    const feeIds = [olderFee[0].transaction_id, newerFee[0].transaction_id];
    const byId = new Map(items.map((p) => [p.id, p]));

    expect(byId.get(feeIds[0])!.outstanding).toBe(0); // ใบเก่าสุดของหมวดดำเนินงานถูกล้างก่อน
    expect(byId.get(feeIds[1])!.outstanding).toBe(50_000); // 70,000 − ที่เหลือ 20,000
    expect(bySub(items).get("fin.capital")!.outstanding).toBe(500_000);
  });

  it("เงินที่ลดนอกแท็บในหมวดที่ไม่มีของค้างเลย ยังต้องไม่ทำให้ยอดค้างรวมเกินยอดจริงของบัญชี", () => {
    // ลด 1220 ด้วยทางล้างฝั่งลงทุน ซึ่งไม่มีต้นทางฝั่งลงทุนค้างอยู่เลย
    // ยอดจริงของ 1220 = 600,000 − 100,000 = 500,000 → ยอดค้างรวมห้ามเกินนี้
    // (ถ้าเกิน ผู้ใช้กดล้างได้มากกว่ายอดจริง = ลูกหนี้ติดลบและเงินสดผี)
    const items = derive([capitalAccrual(), feeAccrual()], [reducedOutsideTab("inv.collect_other_investing", 100_000)]);
    expect(items.reduce((t, p) => t + p.outstanding, 0)).toBe(500_000);
    for (const p of items) expect(p.outstanding).toBeGreaterThanOrEqual(0);
  });

  it("ไม่มีการลดนอกแท็บ → ทุกใบค้างเต็มจำนวน (ตัวจับคู่ใหม่ไม่กินยอดเอง)", () => {
    const by = bySub(derive([capitalAccrual(), feeAccrual()], []));
    expect(by.get("fin.capital")!.outstanding).toBe(500_000);
    expect(by.get("inc.fee")!.outstanding).toBe(100_000);
  });
});
