import "./mocks";
import { beforeEach, describe, expect, it } from "vitest";
import { ctx, resetCtx } from "./ctx";
import { BANK, COA_BY_ID, CONTACT, OWNER } from "./fake-db";
import { postEntry } from "../post-entry";
import { listOpenSources } from "../open-sources";
import { readPendingAccruals } from "@/lib/db/pending-accruals-server";
import { findSub } from "@/lib/rules/tx-rules";

/**
 * `1220` ลูกหนี้อื่น มีทางล้างสามทาง ต่างกันแค่**หมวดกระแสเงินสด**
 * (`inv.collect_other_operating` / `_investing` / `_financing`)
 *
 * ใบล้างลงกระแสเงินสดตามหมวดของ **หมวดย่อยที่ผู้ใช้เลือก** — ถ้าปล่อยให้ใบล้างฝั่งจัดหาเงิน
 * ผูกกับต้นทางฝั่งดำเนินงานได้ รายได้ค่าธรรมเนียมจะไปโผล่เป็นกระแสเงินสดจากกิจกรรมจัดหาเงิน
 * งบดุลสมดุลทุกบรรทัด ลูกหนี้เป็นศูนย์ และไม่มีอะไรฟ้องเลย
 */

const cfOf = (subCode: string) => findSub(subCode)!.sub.cashflow;

/** ตั้งค้างรับ (ยังไม่ได้รับเงิน) — คืน id ของใบต้นทาง */
const accrue = (subCode: string, amount: number, docDate: string): Promise<string> =>
  postEntry({
    input: { typeKey: findSub(subCode)!.type.key, subCode, amount, ownerId: OWNER.tk, contactId: CONTACT, notYetPaid: true },
    docDate,
    cashDate: "",
  }).then((o) => {
    if (!o.ok) throw new Error(`${subCode}: ${o.message}`);
    return o.transactionIds[0];
  });

/** รับเงินผ่านทางล้างที่ผู้ใช้เลือกเอง (ไม่ใช่แท็บยืนยันรับ-จ่าย) */
const collect = (route: string, amount: number, clearsSourceId?: string) =>
  postEntry({
    input: { typeKey: findSub(route)!.type.key, subCode: route, amount, ownerId: OWNER.tk, bankAccountId: BANK.tk, contactId: CONTACT },
    docDate: "20/10/2026",
    cashDate: "20/10/2026",
    clearsSourceId,
  });

const outstanding = async (id: string) => {
  const r = await readPendingAccruals(ctx.db.client as never, COA_BY_ID);
  if (!r.ok) throw new Error(r.error);
  return r.items.find((p) => p.id === id)?.outstanding ?? 0;
};

/** หมวด CF ที่ลงสมุดจริงของบรรทัดเงินสดในใบล่าสุด — ตัวที่งบกระแสเงินสดใช้จัดกลุ่ม */
const cashCfOfLastEntry = () => {
  const last = ctx.db.rows[ctx.db.rows.length - 1].transaction_id;
  return [
    ...new Set(
      ctx.db.rows.filter((r) => r.transaction_id === last && COA_BY_ID[r.coa_id] === "1100").map((r) => r.cf_category)
    ),
  ];
};

beforeEach(resetCtx);

describe("ทางล้าง 1220 · หมวดกระแสเงินสดของใบล้างต้องตรงกับต้นทาง", () => {
  it("โครงเทสต์นี้ยืนหยัดกับตารางกฎ: ค่าธรรมเนียมเป็นดำเนินงาน เพิ่มทุนเป็นจัดหาเงิน", () => {
    expect(cfOf("inc.fee")).toBe("operating");
    expect(cfOf("fin.capital")).toBe("financing");
    expect(cfOf("inv.collect_other_operating")).toBe("operating");
    expect(cfOf("inv.collect_other_financing")).toBe("financing");
  });

  it("เก็บค่าธรรมเนียมด้วยทางล้างฝั่งดำเนินงาน → ลงได้ และเงินลงหมวดดำเนินงาน", async () => {
    const capital = await accrue("fin.capital", 500_000, "01/10/2026");
    const fee = await accrue("inc.fee", 100_000, "05/10/2026");

    const out = await collect("inv.collect_other_operating", 100_000, fee);
    expect(out.ok, JSON.stringify(out)).toBe(true);
    expect(cashCfOfLastEntry()).toEqual(["operating"]);
    expect(await outstanding(fee)).toBe(0);
    expect(await outstanding(capital)).toBe(500_000); // ใบเพิ่มทุนไม่ขยับ
  });

  it("เก็บค่าธรรมเนียมด้วยทางล้างฝั่งจัดหาเงิน → ปฏิเสธ (ไม่ใช่ปล่อยให้เงินไปโผล่ผิดหมวด)", async () => {
    await accrue("fin.capital", 500_000, "01/10/2026");
    const fee = await accrue("inc.fee", 100_000, "05/10/2026");
    const before = ctx.db.rpcCalls.length;

    const out = await collect("inv.collect_other_financing", 100_000, fee);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.message).toMatch(/กระแสเงินสด/);
      expect(out.message).toMatch(/inv\.collect_other_operating|ดำเนินงาน/);
      expect(out.message).not.toMatch(/fn_|violates|undefined/);
    }
    expect(ctx.db.rpcCalls).toHaveLength(before); // ยังไม่ได้บันทึกอะไร
    expect(await outstanding(fee)).toBe(100_000);
  });

  it("มีของค้างใบเดียวแต่คนละหมวด → ห้ามผูกให้เองเงียบๆ ต้องปฏิเสธ", async () => {
    // ค้างแต่ใบเพิ่มทุน (จัดหาเงิน) แล้วผู้ใช้ลงรับชำระฝั่งดำเนินงาน
    const capital = await accrue("fin.capital", 500_000, "01/10/2026");
    const before = ctx.db.rpcCalls.length;

    const out = await collect("inv.collect_other_operating", 500_000);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/กระแสเงินสด/);
    expect(ctx.db.rpcCalls).toHaveLength(before);
    expect(await outstanding(capital)).toBe(500_000);
  });

  it("ของค้างคนละหมวดอย่างละใบ → แต่ละหมวดเหลือใบเดียว ผูกให้เองได้ ไม่ต้องบังคับเลือก", async () => {
    const capital = await accrue("fin.capital", 500_000, "01/10/2026");
    const fee = await accrue("inc.fee", 100_000, "05/10/2026");

    const out = await collect("inv.collect_other_operating", 100_000);
    expect(out.ok, JSON.stringify(out)).toBe(true);
    expect(ctx.db.rpcCalls[ctx.db.rpcCalls.length - 1].source_ref).toBe(`${fee}-clr-1`);
    expect(await outstanding(capital)).toBe(500_000);
  });

  it("listOpenSources ให้เฉพาะของค้างที่หมวดกระแสเงินสดตรงกับทางล้างที่เลือก", async () => {
    const capital = await accrue("fin.capital", 500_000, "01/10/2026");
    const fee = await accrue("inc.fee", 100_000, "05/10/2026");

    const op = await listOpenSources({ ownerId: OWNER.tk, account: "1220", cashflow: "operating" });
    expect(op.ok).toBe(true);
    if (op.ok) expect(op.items.map((i) => i.id)).toEqual([fee]);

    const fin = await listOpenSources({ ownerId: OWNER.tk, account: "1220", cashflow: "financing" });
    expect(fin.ok).toBe(true);
    if (fin.ok) expect(fin.items.map((i) => i.id)).toEqual([capital]);

    const inv = await listOpenSources({ ownerId: OWNER.tk, account: "1220", cashflow: "investing" });
    expect(inv.ok).toBe(true);
    if (inv.ok) expect(inv.items).toEqual([]);
  });

  it("สองใบในหมวดเดียวกัน → ยังบังคับเลือกใบเหมือนเดิม (ด่านเดิมไม่หลุด)", async () => {
    await accrue("inc.fee", 10_000, "01/10/2026");
    await accrue("inc.fee", 20_000, "05/10/2026");
    const out = await collect("inv.collect_other_operating", 10_000);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/มีของค้างหลายใบ ต้องเลือกว่าชำระใบไหน/);
  });
});
