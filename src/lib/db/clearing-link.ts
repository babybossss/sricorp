/**
 * ใบที่ลดบัญชีพัก (ลูกหนี้/เจ้าหนี้) ต้องบอกได้ว่าล้างของใบไหน — ตัวช่วยฝั่งแอป
 *
 * ด่านจริงอยู่ที่ DB (`fn_assert_clearing_not_over_for` · 20261025000007): ใบที่ลดบัญชีพักและมีของค้างเปิดอยู่
 * มากกว่าหนึ่งใบ ต้องมีลิงก์ไปต้นทาง (`source_ref` = `<id ต้นทาง>-clr-<n>` → DB เติม `clears_id` เอง)
 * และ (20261207000001) **ใบที่มีขาเงินสดต้องลงกระแสเงินสดหมวดเดียวกับใบต้นทาง**
 * ไฟล์นี้ **ไม่ใช่ด่าน** — ทำให้ผู้ใช้เลือกใบได้ และได้ข้อความที่อ่านรู้เรื่องก่อนถึง DB
 *
 * "ใบนี้ลดบัญชีพักไหม" อ่านจากบรรทัดที่ engine คืนมา + ผังบัญชี (สินทรัพย์ลดด้วยเครดิต · หนี้สินลดด้วยเดบิต)
 * เหมือนที่ DB ตัดสิน (`fn_txn_accrual_reduction`) — ไม่ดูรหัสหมวดหรือป้ายของผู้เรียก
 * ไม่มีคู่บัญชีที่นี่: ใช้เฉพาะรหัสบัญชีพักจากตารางกฎ (`accrualAccountCodes`)
 */
import { coa, isCashAccount } from "@/lib/rules/coa";
import { CASHFLOW_LABEL, clearingSubsFor, type CashflowSection } from "@/lib/rules/tx-rules";
import { accrualAccountCodes, clearingRefFor, type PendingAccrual } from "./pending-accruals";

/**
 * หมวดกระแสเงินสดที่เงินของใบนี้จะไปโผล่ในงบ — ใช้จับคู่กับหมวดของใบต้นทาง
 *
 * `noCash`  ใบนี้ไม่มีเงินเคลื่อน (ตัดหนี้สูญ · ปรับปรุง) → ไม่มีอะไรไปโผล่ผิดหมวดได้
 *           จึงไม่ต้องกรองหมวด ล้างของค้างใบไหนในบัญชีนั้นก็ได้เหมือนเดิม
 * `unknown` มีบรรทัดเงินสด แต่บอกหมวดไม่ได้ (ไม่มี `cfCategory` หรือหลายบรรทัดไม่ตรงกัน)
 *           → **ต้องปฏิเสธ ห้ามเดา** เพราะเดาผิดแปลว่าเงินก้อนนั้นไปอยู่ผิดกิจกรรมเงียบๆ
 */
export type ReductionCashflow =
  | { ok: true; section: CashflowSection }
  | { ok: false; reason: "noCash" | "unknown" };

export type AccrualReduction = {
  ownerId: string;
  account: string;
  amount: number;
  cashflow: ReductionCashflow;
};

type Txn = {
  ownerId: string;
  lines: { coaCode: string; debit: number; credit: number; cfCategory?: CashflowSection }[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * หมวด CF ของใบ — อ่านจาก `cfCategory` ของ **บรรทัดเงินสด** ที่ engine สร้าง
 *
 * ตัวเดียวกับที่ `buildCashflowStatement()` ใช้จัดกลุ่มยอดในงบ จึงเป็นคำตอบตรงๆ ของคำถาม
 * "เงินก้อนนี้จะไปอยู่กิจกรรมไหน" — **ไม่ใช่รหัสหมวดที่ฟอร์มส่งมา** (บทเรียนข้อ 6:
 * ปุ่มต้องถาม engine ไม่ใช่ถามฟอร์ม)
 */
const cashflowOf = (t: Txn): ReductionCashflow => {
  const cash = t.lines.filter((l) => isCashAccount(l.coaCode));
  if (cash.length === 0) return { ok: false, reason: "noCash" };
  const found = [...new Set(cash.map((l) => l.cfCategory))];
  if (found.length !== 1 || found[0] === undefined) return { ok: false, reason: "unknown" };
  return { ok: true, section: found[0] };
};

/** บัญชีพักที่ใบ (ผลของ engine) ลด และเท่าไร — รายการว่าง = ไม่ใช่การล้างยอดค้าง */
export function accrualReductionsOf(transactions: Txn[]): AccrualReduction[] {
  const codes = new Set(accrualAccountCodes());
  const out: AccrualReduction[] = [];
  for (const t of transactions) {
    const byAccount = new Map<string, number>();
    for (const l of t.lines) {
      if (!codes.has(l.coaCode)) continue;
      const reduces = coa(l.coaCode).type === "liability" ? l.debit - l.credit : l.credit - l.debit;
      byAccount.set(l.coaCode, (byAccount.get(l.coaCode) ?? 0) + reduces);
    }
    const cashflow = cashflowOf(t);
    for (const [account, amount] of byAccount) {
      if (round2(amount) > 0) out.push({ ownerId: t.ownerId, account, amount: round2(amount), cashflow });
    }
  }
  return out;
}

/**
 * ของค้างที่ยังเปิดอยู่ของผู้ถือในบัญชีพักหนึ่ง (เรียงเก่า → ใหม่) — จากยอดที่อ่านมาจาก DB
 *
 * `cashflow` = หมวดกระแสเงินสดของใบที่กำลังจะล้าง → คืนเฉพาะของค้างที่หมวดตรงกัน
 * บัญชีพักหนึ่งตัวรับของค้างจากหลายหมวดได้ (`1220` ลูกหนี้อื่น รับทั้งสามหมวด) และใบล้าง
 * ลงกระแสเงินสดตามหมวดของ**ตัวเอง** ถ้าจับคู่ข้ามหมวดได้ รายได้ค่าธรรมเนียมจะไปโผล่เป็น
 * กระแสเงินสดจากกิจกรรมจัดหาเงิน โดยงบดุลสมดุลและลูกหนี้เป็นศูนย์ = ไม่มีอะไรฟ้องเลย
 *
 * `null` = ใบที่ไม่มีเงินเคลื่อน (ตัดหนี้สูญ · ปรับปรุง) → ไม่กรองหมวด
 */
export function openSourcesFor(
  items: PendingAccrual[],
  ownerId: string,
  account: string,
  cashflow: CashflowSection | null
): PendingAccrual[] {
  return items
    .filter(
      (p) =>
        p.ownerId === ownerId &&
        p.account === account &&
        p.outstanding > 0 &&
        (cashflow === null || p.cashflow === cashflow)
    )
    .sort((a, b) => a.docDate.localeCompare(b.docDate) || a.id.localeCompare(b.id));
}

export const MANY_OPEN_MESSAGE =
  "มีของค้างหลายใบ ต้องเลือกว่าชำระใบไหน — เลือกรายการที่ต้องการชำระในช่อง “ชำระของรายการไหน” ก่อนบันทึก";

/** หมวดย่อยที่ล้างบัญชีพักนี้ในหมวด CF นั้นได้ — อ่านจากตารางกฎ ไม่ไล่ชื่อหมวด */
const routesFor = (account: string, cf: CashflowSection) =>
  clearingSubsFor(account, cf).map((x) => `${x.label} (${x.code})`);

/**
 * ใบที่ลดบัญชีพักใบนี้ ล้างของค้างใบไหน — **ฟังก์ชันล้วน** ตัดสินจากยอดที่อ่านมาจาก DB แล้ว
 *
 * แยกออกมาจาก server action เพื่อให้ทุกทางปฏิเสธมีเทสต์ได้จริง (บทเรียนข้อ 3: เทสต์ที่ส่ง
 * ข้อมูลครบเสมอ จะไม่มีวันแตะเส้นทางที่ข้อมูลขาด) · ผู้เรียกมีหน้าที่อ่าน `items` สดจาก DB
 *
 *   - หมวด CF ตัดสินไม่ได้ → ปฏิเสธ (ห้ามตกไปเส้นทางที่ไม่กรองหมวด)
 *   - **หมวด CF ต้องตรงกับใบต้นทาง** → เห็นเฉพาะของค้างในหมวดเดียวกัน
 *   - เลือกใบมา → ต้องเป็นใบที่ยังค้างจริง หมวดตรงกัน และยอดไม่เกินยอดค้างของใบนั้น
 *   - ไม่ได้เลือก + เปิดใบเดียวในหมวดนั้น → ผูกให้เอง (ไม่เพิ่มขั้นตอนให้ผู้ใช้)
 *   - ไม่ได้เลือก + เปิดหลายใบในหมวดนั้น → ปฏิเสธ (รูเดิม: ใบหนึ่งติดลบโดยอีกใบคลุมยอดรวมไว้)
 */
export function chooseClearingTarget(
  items: PendingAccrual[],
  r: AccrualReduction,
  chosen?: string
): { ok: true; target: PendingAccrual; sourceRef: string } | { ok: false; message: string } {
  const account = coa(r.account).nameTh;
  /**
   * มีเงินเคลื่อนแต่บอกหมวด CF ไม่ได้ → ปฏิเสธ **ไม่ใช่ตกไปเส้นทางที่ไม่กรองหมวด**
   * (บทเรียนข้อ 1) เดาผิดแปลว่าเงินก้อนนั้นไปอยู่ผิดกิจกรรมในงบเงียบๆ
   */
  if (!r.cashflow.ok && r.cashflow.reason === "unknown") {
    return {
      ok: false,
      message:
        `รายการนี้ลด${account} และมีเงินเคลื่อน แต่บรรทัดเงินสดไม่ได้บอกว่าลงกระแสเงินสดหมวดไหน ` +
        "จึงไม่รู้ว่าล้างของค้างใบไหนได้โดยไม่ทำให้เงินไปโผล่ผิดกิจกรรม — แจ้งผู้ดูแลระบบ",
    };
  }
  const section = r.cashflow.ok ? r.cashflow.section : null;
  // ตัวกรองหมวดอยู่ใน `openSourcesFor()` ที่เดียว — ชั้นนี้แค่ถามสองคำถาม
  // (ของค้างทั้งบัญชี vs ของค้างที่หมวดตรงกัน) เพื่อแยกข้อความปฏิเสธสองแบบ
  const anySection = openSourcesFor(items, r.ownerId, r.account, null);
  const open = openSourcesFor(items, r.ownerId, r.account, section);

  let target = chosen ? open.find((p) => p.id.toLowerCase() === chosen.toLowerCase()) : undefined;

  if (chosen && !target) {
    const mismatch = anySection.find((p) => p.id.toLowerCase() === chosen.toLowerCase());
    if (mismatch && section !== null) {
      return {
        ok: false,
        message:
          `ใบค้างที่เลือกลงกระแสเงินสดหมวด${CASHFLOW_LABEL[mismatch.cashflow]} แต่รายการนี้ลงหมวด` +
          `${CASHFLOW_LABEL[section]} — ล้างข้ามหมวดแล้วยอดรวมและลูกหนี้ยังถูก แต่เงินก้อนนี้จะไป` +
          `โผล่ผิดกิจกรรมในงบกระแสเงินสด · ล้างใบนี้ด้วยหมวด ${routesFor(r.account, mismatch.cashflow).join(" · ")}`,
      };
    }
    return { ok: false, message: "รายการค้างที่เลือกไม่มียอดค้างเหลือแล้ว (อาจถูกชำระไปแล้ว) — โหลดหน้าใหม่แล้วเลือกใหม่" };
  }

  if (!target) {
    if (open.length === 0) {
      /** มีของค้างในบัญชีนี้ แต่คนละหมวด — บอกหมวดที่ต้องใช้ ไม่ใช่บอกว่า "ไม่มีของค้าง" */
      const others = [...new Set(anySection.map((p) => p.cashflow))];
      if (section !== null && others.length > 0) {
        const routes = [...new Set(others.flatMap((cf) => routesFor(r.account, cf)))];
        return {
          ok: false,
          message:
            `รายการนี้ลงกระแสเงินสดหมวด${CASHFLOW_LABEL[section]} แต่ของค้างใน${account}ที่ยังเหลือ` +
            `ของผู้ถือนี้อยู่หมวด${others.map((cf) => CASHFLOW_LABEL[cf]).join(" / ")} — ใบล้างต้องลง` +
            `กระแสเงินสดหมวดเดียวกับใบที่ตั้งค้างไว้ ไม่งั้นเงินก้อนนี้จะไปโผล่ผิดกิจกรรมในงบ ` +
            `ให้ใช้หมวด ${routes.join(" · ")}`,
        };
      }
      return {
        ok: false,
        message:
          "รายการนี้ลดลูกหนี้/เจ้าหนี้ แต่ผู้ถือนี้ไม่มีของค้างเหลืออยู่เลย — ถ้ารับเงินที่ยังไม่เคยตั้งค้างไว้ ให้ลงเป็นรายได้ตรงๆ",
      };
    }
    if (open.length > 1) return { ok: false, message: MANY_OPEN_MESSAGE };
    target = open[0];
  }

  if (r.amount > target.outstanding + 0.005) {
    return {
      ok: false,
      message:
        `ยอดที่ชำระ ${r.amount.toLocaleString("en-US")} บาท เกินยอดค้างคงเหลือของรายการนี้ (${target.outstanding.toLocaleString("en-US")} บาท) — ` +
        "ถ้าได้รับมากกว่าที่ค้าง ส่วนเกินคือเงินรับล่วงหน้า ต้องลงเป็นรายการของตัวเอง",
    };
  }
  return { ok: true, target, sourceRef: clearingRefFor(target.id, target.postedClearings.length + 1) };
}
