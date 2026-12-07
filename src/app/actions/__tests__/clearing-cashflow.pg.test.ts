/**
 * ใบล้างยอดค้างต้องลงกระแสเงินสด **หมวดเดียวกับใบต้นทาง** — พิสูจน์กับ Postgres จริง
 *
 * ด่านฝั่งแอป (`chooseClearingTarget()`) ทำให้ผู้ใช้เห็นเหตุผลก่อนถึง DB
 * แต่ **ด่านจริงคือ DB** (`fn_assert_clearing_not_over_for` · 20261207000001)
 * เพราะเขียนตรงเข้า `fn_post_entry` ก็ต้องกัน — เทสต์นี้ยิงตรงเข้า RPC โดยไม่ผ่านแอป
 *
 * `1220` ลูกหนี้อื่น เป็นกองรวมของต้นทางสามหมวด CF และมีทางล้างสามตัวคู่กัน
 * ถ้าจับคู่ข้ามหมวดได้ ค่าธรรมเนียมรับ 100,000 จะไปโผล่เป็นกระแสเงินสด
 * จากกิจกรรมจัดหาเงิน โดยงบดุลสมดุล ลูกหนี้เป็นศูนย์ และไม่มีอะไรฟ้องเลย
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, pgAvailable, SqlError, type TestDb } from "@/lib/db/import/__tests__/pg-harness";
import { findSub } from "@/lib/rules/tx-rules";

const UID = "0000000c-0000-4000-8000-0000000000c1";

describe.skipIf(!pgAvailable)("ด่าน DB · หมวดกระแสเงินสดของใบล้าง", { timeout: 180_000 }, () => {
  let db: TestDb;
  let bankId = "";
  const owner = () => db.su(`select id from sri_os.owners where code='THANAKORN'`);

  /** บรรทัดเดียวของ payload — เขียนที่เดียว ไม่ต้องนับวงเล็บซ้อนในแต่ละตัวช่วย */
  const line = (coa: string, debit: number, credit: number, cf: string, bank?: string) =>
    `jsonb_build_object('coa_code', '${coa}', ${bank ? `'bank_account_id', '${bank}', ` : ""}` +
    `'debit', ${debit}, 'credit', ${credit}, 'cf_category', '${cf}')`;

  /** เรียก `fn_post_entry` ตรงๆ (ไม่ผ่านแอป) แล้วคืน id ของใบที่ลง */
  const post = (head: Record<string, string | null>, lines: string[]) => {
    const fields = Object.entries(head)
      .map(([k, v]) => `'${k}', ${v === null ? "null" : `'${v}'`}`)
      .join(", ");
    return db
      .su(
        `begin; set local "test.uid" = '${UID}';
         select sri_os.fn_post_entry(
           jsonb_build_object(${fields},
             'transactions', jsonb_build_array(
               jsonb_build_object('owner_id', '${owner()}', 'lines', jsonb_build_array(${lines.join(", ")}))
             )
           )
         ) -> 'transaction_ids' ->> 0;
         commit;`
      )
      .trim();
  };

  /** ตั้งค้างรับ: บัญชีพักเดบิต · ไม่มีขาเงินสด (cash_date ว่าง) → คืน id ใบต้นทาง */
  const accrue = (
    subCode: string,
    creditCoa: string,
    amount: number,
    docDate: string,
    memo: string,
    accrualCoa = "1220",
    assetId?: string,
    contactId?: string
  ) => {
    const cf = findSub(subCode)!.sub.cashflow;
    return post(
      { txn_type_code: subCode, doc_date: docDate, memo, asset_id: assetId ?? null, contact_id: contactId ?? null },
      [line(accrualCoa, amount, 0, cf), line(creditCoa, 0, amount, cf)]
    );
  };

  /** ใบล้าง: เงินเข้า 1100 · บัญชีพักเครดิต · ลิงก์ไปต้นทางด้วย source_ref */
  const collect = (route: string, amount: number, srcId: string, accrualCoa = "1220") => {
    const cf = findSub(route)!.sub.cashflow;
    return post(
      {
        txn_type_code: route,
        doc_date: "2026-10-20",
        cash_date: "2026-10-20",
        source_ref: `${srcId}-clr-1`,
        contact_id: contactId,
        memo: "รับชำระ",
      },
      [line("1100", amount, 0, cf, bankId), line(accrualCoa, 0, amount, cf)]
    );
  };

  const net = (coa: string) =>
    db.num(`select coalesce(sum(v.debit - v.credit), 0) from sri_os.v_ledger_posted v
              join sri_os.chart_of_accounts c on c.id = v.coa_id where c.code = '${coa}'`);

  let fee = "";
  let capital = "";
  let contactId = "";

  beforeAll(() => {
    db = createTestDb();
    db.su(`
      insert into auth.users(id) values ('${UID}');
      insert into sri_os.app_users(id, email, display_name, role, is_active) values ('${UID}', 'clr@local', 'mgmt', 'management', true);
      insert into sri_os.user_owner_access(user_id, owner_id) select '${UID}', id from sri_os.owners;
      insert into sri_os.bank_accounts(owner_id, bank, account_name, display_name)
        select id, 'BBL', 'ธนากร', 'tk-thb' from sri_os.owners where code = 'THANAKORN';
    `);
    bankId = db.su(`select id from sri_os.bank_accounts where display_name = 'tk-thb'`);
    db.su(`insert into sri_os.contacts(first_name, last_name, types) values ('คู่ค้า', '', array['tenant']);`);
    contactId = db.su(`select id from sri_os.contacts where first_name = 'คู่ค้า'`);
    capital = accrue("fin.capital", "3100", 500_000, "2026-10-01", "เพิ่มทุนที่ยังไม่เข้าบัญชี");
    fee = accrue("inc.fee", "4400", 100_000, "2026-10-05", "ค่าธรรมเนียมที่ยังไม่ได้รับ");
  }, 240_000);

  afterAll(() => db?.drop());

  it("ตั้งต้น: 1220 = 600,000 จากสองหมวด CF และตารางกฎใน DB บอกหมวดตรงกับโค้ด", () => {
    expect(net("1220")).toBe(600_000);
    expect(db.su(`select cf_group from sri_os.txn_types where code = 'inc.fee'`)).toBe("operating");
    expect(db.su(`select cf_group from sri_os.txn_types where code = 'fin.capital'`)).toBe("financing");
    expect(db.su(`select cf_group from sri_os.txn_types where code = 'inv.collect_other_operating'`)).toBe("operating");
    expect(db.su(`select cf_group from sri_os.txn_types where code = 'inv.collect_other_financing'`)).toBe("financing");
  });

  it("ล้างข้ามหมวด (ทางล้างฝั่งจัดหาเงิน ชี้ไปใบค่าธรรมเนียม) → DB ปฏิเสธ และไม่เขียนอะไร", () => {
    expect(() => collect("inv.collect_other_financing", 100_000, fee)).toThrow(SqlError);
    try {
      collect("inv.collect_other_financing", 100_000, fee);
    } catch (e) {
      expect((e as Error).message).toMatch(/ใบล้างต้องลงกระแสเงินสดหมวดเดียวกับใบที่ตั้งค้างไว้/);
    }
    expect(net("1220")).toBe(600_000);
    expect(net("1100")).toBe(0);
  });

  it("ล้างหมวดเดียวกัน → ผ่าน ลูกหนี้ลด และเงินสดลงหมวดดำเนินงานตามใบต้นทาง", () => {
    collect("inv.collect_other_operating", 100_000, fee);
    expect(net("1220")).toBe(500_000);
    expect(net("1100")).toBe(100_000);
    expect(
      db.su(`select distinct l.cf_category::text from sri_os.transaction_lines l
               join sri_os.chart_of_accounts c on c.id = l.coa_id
               join sri_os.transactions t on t.id = l.transaction_id
              where c.code = '1100' and t.clears_id = '${fee}'`)
    ).toBe("operating");
  });

  it("ล้างฝั่งจัดหาเงินที่ชี้ไปใบเพิ่มทุน → ผ่าน (ด่านไม่ได้กันแน่นเกิน)", () => {
    collect("inv.collect_other_financing", 500_000, capital);
    expect(net("1220")).toBe(0);
    expect(net("1100")).toBe(600_000);
  });

  /**
   * ใบที่ไม่มีขาเงินสดต้องไม่ติดด่านหมวด — ไม่มีเงินเคลื่อนจึงไม่มีอะไรไปโผล่ผิดกิจกรรม
   *
   * `adj.writeoff_other` ลด `1220` โดยคู่กับค่าเผื่อ (1290) ไม่ใช่เงินสด · `cf_group`
   * ของมันต่างจากของต้นทางทุกใบ ถ้าด่านไม่ยกเว้นใบที่ไม่มีขาเงินสด **การตัดหนี้สูญ
   * จะทำไม่ได้เลย** ซึ่งแย่กว่าไม่มีด่าน (บทเรียนข้อ 7: เปิดครึ่งเดียวอันตรายกว่าไม่เปิด)
   */
  it("ตัดหนี้สูญ 1220 (ไม่มีขาเงินสด) ไม่ติดด่านหมวด แม้ cf_group ของสองใบต่างกัน", () => {
    const other = accrue("inc.fee", "4400", 20_000, "2026-11-01", "ค่าธรรมเนียมอีกใบ", "1220", undefined, contactId);
    // `cashflow: "none"` ในโค้ด = enum `transfer` ฝั่ง DB (scripts/sync-txn-types.ts) — คู่กันหนึ่งต่อหนึ่ง
    // ด่านเทียบ cf_group ต่อ cf_group จึงยังเท่ากับการเทียบ sub.cashflow · การแปลงนี้เปลี่ยน = เทสต์นี้ดัง
    expect(findSub("adj.writeoff_other")!.sub.cashflow).toBe("none");
    expect(db.su(`select cf_group from sri_os.txn_types where code = 'adj.writeoff_other'`)).toBe("transfer");
    expect(db.su(`select cf_group from sri_os.txn_types where code = 'inc.fee'`)).toBe("operating");

    // ตัดหนี้สูญได้ไม่เกินค่าเผื่อที่ตั้งไว้ (ด่านอื่นของ DB) → ตั้งค่าเผื่อก่อน
    post(
      { txn_type_code: "adj.doubtful", doc_date: "2026-11-05", contact_id: contactId, memo: "ตั้งค่าเผื่อ" },
      [line("5920", 20_000, 0, "none"), line("1290", 0, 20_000, "none")]
    );
    post(
      { txn_type_code: "adj.writeoff_other", doc_date: "2026-11-10", source_ref: `${other}-clr-1`, contact_id: contactId, memo: "ตัดหนี้สูญลูกหนี้อื่น" },
      [line("1290", 20_000, 0, "none"), line("1220", 0, 20_000, "none")]
    );
    expect(net("1220")).toBe(0);
    expect(net("1290")).toBe(0);
  });
});
