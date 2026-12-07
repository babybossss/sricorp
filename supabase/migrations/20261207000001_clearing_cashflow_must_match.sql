-- ============================================================
-- SRI OS · ใบล้างยอดค้าง ต้องลงกระแสเงินสด **หมวดเดียวกับใบต้นทาง**
--
-- ที่มา: ผู้ตรวจ (mace-windu) ฝากไว้ตอน PASS commit dc81212 ซึ่งเพิ่มทางล้าง
-- `1220` ลูกหนี้อื่น สามหมวดตามหมวดกระแสเงินสด — ไม่บล็อก แต่ต้องแก้ก่อนรายการเยอะ
--
-- ปัญหา: `1220` กลายเป็น **กองรวมของต้นทางสามหมวด CF**
--   ดำเนินงาน  ปันผลรับ · ค่าคอมมิชชั่น/ค่าธรรมเนียม · เงินกินเปล่า · รายได้อื่น ฯลฯ
--   ลงทุน      รับคืนสินทรัพย์ไม่หมุนเวียน
--   จัดหาเงิน  กู้ธนาคาร · กู้กรรมการ · กู้อื่น · เพิ่มทุน · หนี้สินไม่หมุนเวียนอื่น
-- และมีทางล้างสามตัวคู่กัน (`inv.collect_other_operating` / `_investing` / `_financing`)
--
-- ของเดิมจับคู่ที่ (ผู้ถือ, บัญชีพัก) เท่านั้น → ใบล้างฝั่งจัดหาเงินผูกกับต้นทาง
-- ฝั่งดำเนินงานได้ แล้ว **เงินก้อนนั้นไปโผล่ผิดกิจกรรมในงบกระแสเงินสด**
-- โดยงบดุลสมดุล ลูกหนี้เป็นศูนย์ ยอดรวมถูก และไม่มีอะไรฟ้องเลย
--
-- ไฟล์นี้ **ไม่เพิ่มตาราง ไม่เพิ่มคอลัมน์ ไม่ย้ายข้อมูล** — `create or replace`
-- ด่านเดิมชื่อเดิม (trigger ของ 20261025000003 ผูกไว้แล้ว · กฎเดียว ที่เดียว)
-- แล้วเพิ่มด่านหมวด CF เข้าไปหลังด่านผู้ถือ · ที่เหลือคงเดิมตัวต่อตัวจาก
-- 20261025000007 (ตัดออกไม่ได้: `create or replace` เขียนทับทั้งตัว)
--
-- ฝั่งแอปมีด่านเดียวกันที่ `chooseClearingTarget()` (`src/lib/db/clearing-link.ts`)
-- เพื่อให้ผู้ใช้เห็นเหตุผลก่อนถึง DB — **ด่านจริงคือไฟล์นี้** เพราะเขียนตรงเข้าตารางก็ต้องกัน
--
-- idempotent: `create or replace function` ทั้งไฟล์ · รันซ้ำได้
-- ============================================================

set search_path = sri_os, public;

create or replace function fn_assert_clearing_not_over_for(p_txn uuid) returns void
language plpgsql security definer set search_path = '' as $fn$
declare
  v_owner    uuid;
  v_rev      uuid;
  v_clears   uuid;
  v_ref      text;
  v_memo     text;
  v_accrual  text;
  v_src_owner uuid;
  v_accrued  numeric;
  v_cleared  numeric;
  v_sign     numeric;
  v_open     int;
  v_only     uuid;
  v_capacity numeric;
  v_unlinked numeric;
  v_cf       sri_os.cf_group;
  v_src_cf   sri_os.cf_group;
begin
  select t.owner_id, t.reverses_id, t.clears_id, t.source_ref
    into v_owner, v_rev, v_clears, v_ref
    from sri_os.transactions t where t.id = p_txn;
  if v_owner is null then
    return;
  end if;

  /**
   * ใบกลับรายการ = การ **คืนยอด** ไม่ใช่การล้างเพิ่ม · ยอดของมันถูกนับหักกลบใน
   * สมการข้างล่างอยู่แล้ว และรูปของมันถูกตรึงให้สะท้อนต้นฉบับตรงตัวโดย
   * `fn_assert_reverse_link` + ด่านเทียบบรรทัด (20261009000000) จึงแต่งเองไม่ได้
   * ถ้าตรวจมันด้วยจะกลายเป็นด่านที่ห้ามแก้ของที่ลงผิด (กฎเหล็กข้อ 1)
   */
  if v_rev is not null then
    return;
  end if;

  -- **ใบนี้ลดบัญชีพักหรือไม่ — ตัดสินจากบัญชี ไม่ใช่จากเลขอ้างอิง**
  v_accrual := sri_os.fn_txn_accrual_reduction(p_txn);
  if v_accrual is null then
    return;   -- ไม่ลดบัญชีพักเลย → ด่านนี้ไม่เกี่ยว (ของเดิมเกือบทุกใบมาทางนี้)
  end if;

  select t.memo into v_memo from sri_os.transactions t where t.id = p_txn;

  /**
   * ---------- ลิงก์: บังคับเมื่อ **สมุดบอกไม่ได้เองว่าล้างของใคร** ----------
   *
   * ของค้างที่เปิดอยู่มีใบเดียว → ไม่มีอะไรกำกวม สมุดเองบอกได้ว่าลดของใบนั้น
   * (เส้นทางที่ใช้อยู่จริงในแอป: ลงใบรับชำระเองจากฟอร์มปกติ โดยไม่มีเลขอ้างอิง)
   * ของค้างที่เปิดอยู่ **มากกว่าหนึ่งใบ** → ไม่มีทางรู้ว่าลดของใบไหน และนี่คือ
   * ช่องที่ทำให้ล้างเกินได้: ใบหนึ่งติดลบ โดยมีอีกใบคลุมยอดรวมไว้ให้ดูปกติ
   * → **ต้องระบุลิงก์ ไม่ใช่ปล่อยผ่าน**
   *
   * ทั้ง "เปิดอยู่กี่ใบ" และ "ยอดคงเหลือเท่าไร" คำนวณใหม่จากสมุดทุกครั้ง
   * (ของที่ผู้เรียกเปลี่ยนไม่ได้) ไม่ใช่อ่านจากเลขอ้างอิงที่ส่งมา
   */
  if v_clears is null then
    /**
     * ส่งเลขอ้างอิงมาในรูปใบล้างแต่ **ชี้ไปใบที่ไม่มีอยู่** → บอกให้ตรงจุด
     * (ไม่ปล่อยให้ไปโผล่เป็น "กำกวม" ซึ่งชี้ผิดสาเหตุ) · ข้อความยังมีประโยคกลาง
     * เดียวกันกับทุกรูปของลิงก์ที่ใช้ไม่ได้
     */
    if sri_os.fn_clearing_ref_source(v_ref) is not null then
      raise exception 'ใบนี้อ้างเลขอ้างอิงการล้าง "%" แต่**ไม่มีรายการต้นทาง** % อยู่ในสมุด — ลิงก์การล้าง **ต้องชี้ไปที่รายการต้นทางที่มียอดค้างจริง** ของผู้ถือเดียวกัน (เลขอ้างอิงถูกประกอบเองหรือรายการต้นทางไม่ได้ถูกบันทึก)',
        v_ref, sri_os.fn_clearing_ref_source(v_ref);
    end if;

    -- ยอดค้างของแต่ละใบ (ตั้งค้าง − ที่ล้างไปแล้วผ่านลิงก์) ของผู้ถือนี้ในบัญชีนี้
    -- (uuid ไม่มี min() — ใช้ array_agg แล้วหยิบตัวแรก ซึ่งใช้ได้เพราะเราสนแค่กรณีเปิดอยู่ใบเดียว)
    select count(*), (array_agg(o.src))[1] into v_open, v_only
      from sri_os.fn_accrual_open_sources(v_owner, v_accrual) o
     where o.remaining > 0.005;

    if v_open = 0 then
      raise exception 'ใบนี้ลดยอดในบัญชีพัก % ของผู้ถือนี้ แต่ **ไม่มีรายการต้นทางที่ยังมียอดค้างเหลืออยู่เลย** — ลิงก์การล้าง **ต้องชี้ไปที่รายการต้นทางที่มียอดค้างจริง** ของผู้ถือเดียวกัน · ลดต่อจะทำให้ลูกหนี้/เจ้าหนี้ติดลบและเงินสดไม่ตรง statement · ถ้าเก็บเงินได้เกินที่เขาเป็นหนี้ ส่วนเกินคือเงินรับล่วงหน้า ต้องลงเป็นรายการของตัวเอง',
        v_accrual;
    end if;

    if v_open > 1 then
      raise exception 'ใบนี้ลดยอดในบัญชีพัก % แต่ผู้ถือนี้มีของค้างที่ยังเปิดอยู่ % ใบ จึงไม่มีทางรู้ว่าล้างของใบไหน — ต้องระบุเลขอ้างอิงการล้าง (<id ของรายการต้นทาง>-clr-<n>) · ลิงก์นี้ **ต้องชี้ไปที่รายการต้นทางที่มียอดค้างจริง** ของผู้ถือเดียวกัน · ถ้าไม่ระบุ ใบหนึ่งจะถูกล้างเกินและติดลบเงียบๆ โดยมีอีกใบคลุมยอดรวมไว้ให้ดูปกติ (ตอนนี้เลขอ้างอิงที่ส่งมาคือ "%")',
        v_accrual, v_open, coalesce(v_ref, '(ไม่ส่งมา)');
    end if;

    -- เปิดอยู่ใบเดียว → ลดของใบนั้นแน่นอน · ล็อกแถวนั้นแล้วคุมด้วยยอดค้างของมัน
    v_clears := v_only;
    perform 1 from sri_os.transactions t where t.id = v_clears for update;
  end if;

  -- ล็อกแถวต้นทางก่อนคิดยอด — บรรทัดที่ปิด "จังหวะพร้อมกัน" (ของ 0003 · ต้องคงไว้)
  perform 1 from sri_os.transactions t where t.id = v_clears for update;

  select t.owner_id into v_src_owner from sri_os.transactions t where t.id = v_clears;
  if v_src_owner is distinct from v_owner then
    raise exception 'ใบนี้ลดบัญชีพัก % ของผู้ถือหนึ่ง แต่ลิงก์ชี้ไปรายการต้นทางของผู้ถืออีกคน — ลิงก์ **ต้องชี้ไปที่รายการต้นทางที่มียอดค้างจริง** ของผู้ถือเดียวกัน · ยอดค้างของคนอื่นเอามาคุมการลดลูกหนี้/เจ้าหนี้ของผู้ถือนี้ไม่ได้ (ลูกหนี้ของผู้ถือนี้จะติดลบโดยที่สมการของอีกคนยังดูปกติ)',
      v_accrual;
  end if;

  /**
   * ---------- หมวดกระแสเงินสดของใบล้าง ต้องตรงกับใบต้นทาง ----------
   *
   * บัญชีพักหนึ่งตัวรับของค้างจาก **หลายหมวดกระแสเงินสด** ได้ · `1220` ลูกหนี้อื่น
   * รับทั้งสามหมวด (ปันผลรับ/ค่าธรรมเนียม = ดำเนินงาน · รับคืนสินทรัพย์ = ลงทุน ·
   * กู้เงิน/เพิ่มทุน = จัดหาเงิน) และมีทางล้างสามหมวดคู่กัน
   *
   * ใบล้างลงกระแสเงินสด **ตามหมวดของหมวดย่อยตัวเอง** ถ้าปล่อยให้ผูกข้ามหมวดได้:
   * ค่าธรรมเนียมรับที่ตั้งค้างไว้ 100,000 ถูกล้างด้วยหมวดฝั่งจัดหาเงิน →
   * **เงินก้อนนั้นไปโผล่เป็นกระแสเงินสดจากกิจกรรมจัดหาเงิน** ทั้งที่เป็นรายได้
   * จากการดำเนินงาน · งบดุลสมดุลทุกบรรทัด ลูกหนี้เป็นศูนย์ ยอดรวมถูก
   * และ**ไม่มีอะไรฟ้องเลย** จับได้ก็ตอนอ่านงบกระแสเงินสดแล้วตัวเลขไม่เหมือนความจริง
   *
   * ยกเว้นใบที่ **ไม่มีขาเงินสด** (ตัดหนี้สูญ · ปรับปรุง) เพราะไม่มีเงินเคลื่อน
   * จึงไม่มีอะไรไปโผล่ผิดกิจกรรมได้ · เงื่อนไขเดียวกับฝั่งแอป (`cashflowOf()`)
   * หมวดอ่านจาก `txn_types.cf_group` ซึ่งเป็นสำเนาของตารางกฎ (`sub.cashflow`)
   * ตัวเดียวกับที่ `clearingSubsFor()` ใช้คัดทางล้าง — ไม่ไล่ชื่อรหัสหมวด
   */
  if exists (
    select 1 from sri_os.transaction_lines l
      join sri_os.chart_of_accounts c on c.id = l.coa_id
     where l.transaction_id = p_txn and c.code ~ '^11[0-9][0-9]$'
  ) then
    select y.cf_group into v_cf
      from sri_os.transactions t join sri_os.txn_types y on y.code = t.txn_type_code
     where t.id = p_txn;
    select y.cf_group into v_src_cf
      from sri_os.transactions t join sri_os.txn_types y on y.code = t.txn_type_code
     where t.id = v_clears;

    if v_cf is distinct from v_src_cf then
      raise exception 'ใบนี้ลด % แล้วรับ-จ่ายเงินในกระแสเงินสดหมวด "%" แต่รายการต้นทางที่ลิงก์ชี้ไปอยู่หมวด "%" — **ใบล้างต้องลงกระแสเงินสดหมวดเดียวกับใบที่ตั้งค้างไว้** ไม่งั้นเงินก้อนนี้จะไปโผล่ผิดกิจกรรมในงบกระแสเงินสด ทั้งที่งบดุลสมดุล ลูกหนี้/เจ้าหนี้เป็นศูนย์ และยอดรวมถูกต้อง (ไม่มีอะไรฟ้อง) · ให้เลือกหมวดล้างที่ cf_group = "%" หรือเลือกใบต้นทางที่อยู่หมวด "%"',
        v_accrual, v_cf, v_src_cf, v_src_cf, v_cf;
    end if;
  end if;

  -- ยอดค้างของต้นทาง: บรรทัดบัญชีพักของใบต้นทาง **บวกใบที่กลับรายการต้นทางนั้น**
  select coalesce(sum(v.debit - v.credit), 0) into v_accrued
    from sri_os.v_ledger_posted v
    join sri_os.chart_of_accounts c on c.id = v.coa_id
   where c.code = v_accrual
     and (v.transaction_id = v_clears or v.reverses_id = v_clears);

  if round(v_accrued, 2) = 0 then
    raise exception 'ใบนี้ลดยอดในบัญชีพัก % แต่รายการต้นทางที่ลิงก์ชี้ไปไม่มียอดค้างในบัญชีนั้นเลย (อาจเป็นใบที่รับเงินสดทันทีโดยไม่ได้ตั้งค้าง หรือถูกกลับรายการไปแล้ว) — ลิงก์ **ต้องชี้ไปที่รายการต้นทางที่มียอดค้างจริง** ของผู้ถือเดียวกัน · ล้างต่อจะทำให้ลูกหนี้/เจ้าหนี้ติดลบและเงินสดไม่ตรง statement',
      v_accrual;
  end if;

  -- ใบล้างทั้งหมดของต้นทางนี้ (รวมใบนี้) **บวกใบที่กลับรายการใบล้าง**
  -- ลิงก์คือคอลัมน์ `clears_id` ที่ DB เติมให้ ไม่ใช่การจับข้อความใน source_ref
  select coalesce(sum(v.debit - v.credit), 0) into v_cleared
    from sri_os.v_ledger_posted v
    join sri_os.chart_of_accounts c on c.id = v.coa_id
   where c.code = v_accrual
     and (
       v.transaction_id in (select t.id from sri_os.transactions t where t.clears_id = v_clears)
       or v.reverses_id in (select t.id from sri_os.transactions t where t.clears_id = v_clears)
     );

  -- ทิศ: ลูกหนี้ (สินทรัพย์) ตั้งค้างด้วยเดบิต · เจ้าหนี้ (หนี้สิน) ด้วยเครดิต
  v_sign    := sign(v_accrued);
  v_accrued := abs(v_accrued);
  v_cleared := -v_sign * v_cleared;

  if round(v_cleared, 2) > round(v_accrued, 2) + 0.005 then
    raise exception 'ล้างยอดค้างเกิน: รายการต้นทาง "%" (%) ตั้งค้างไว้ % บาท แต่ใบที่ลดบัญชีพักของต้นทางนี้รวมใบนี้เป็น % บาท (เกิน % บาท) — ล้างเกินทำให้ลูกหนี้/เจ้าหนี้ติดลบและเงินสดในระบบไม่ตรงกับยอดธนาคาร · ถ้าเก็บเงินได้มากกว่าที่เขาเป็นหนี้ ส่วนเกินคือเงินรับล่วงหน้า (เจ้าหนี้) ต้องลงเป็นรายการของตัวเอง ไม่ใช่ล้างยอดค้างเกิน · ถ้าเป็นการตัดหนี้สูญ ให้ตัดได้ไม่เกินยอดค้างที่เหลือ',
      coalesce((select t.memo from sri_os.transactions t where t.id = v_clears), v_clears::text),
      v_accrual, round(v_accrued, 2), round(v_cleared, 2), round(v_cleared - v_accrued, 2);
  end if;
end $fn$;

comment on function fn_assert_clearing_not_over_for(uuid) is
  'ด่านกันล้างยอดค้างเกิน + **ด่านหมวดกระแสเงินสดของใบล้าง** · ยิงทุกใบที่ลดบัญชีพัก ซึ่งตัดสินจากผังบัญชี + txn_types.accrual_coa_code (ไม่ใช่จากรูปของ source_ref ที่ผู้เรียกตั้งเอง) · ลิงก์ไปต้นทางอ่านจากคอลัมน์ FK clears_id ที่ trigger ของ DB เติมให้ · ไม่มีลิงก์: ของค้างเปิดอยู่ใบเดียว → สมุดบอกได้เองว่าลดของใบนั้น · เปิดหลายใบ (หรือศูนย์ใบ) → ปฏิเสธ · **ใบที่มีขาเงินสดต้องมี cf_group เท่ากับของใบต้นทาง** ไม่งั้นเงินไปโผล่ผิดกิจกรรมในงบกระแสเงินสดโดยงบดุลยังสมดุลและไม่มีอะไรฟ้อง (ใบที่ไม่มีขาเงินสด เช่น ตัดหนี้สูญ ได้รับการยกเว้นเพราะไม่มีเงินเคลื่อน) · ยอดที่ล้างทั้งหมด (วัดจากบัญชีพัก ไม่ใช่จากขาเงินสด) ห้ามเกินยอดค้างของต้นทาง · **ล็อกแถวต้นทางก่อนคิดยอด** จึงกันคำขอที่มาถึงพร้อมกันได้ · ใบกลับรายการได้รับการยกเว้นเพราะถูกตรึงให้สะท้อนต้นฉบับตรงตัวแล้ว';

revoke all on function fn_assert_clearing_not_over_for(uuid) from public;
do $$ begin execute 'revoke all on function sri_os.fn_assert_clearing_not_over_for(uuid) from anon, authenticated'; end $$;

-- ============================================================
-- guard ท้ายไฟล์ — ด่านที่หายไปเงียบๆ คือด่านที่ไม่มีอยู่
-- ============================================================
do $$
declare v text; n int;
begin
  v := pg_get_functiondef('sri_os.fn_assert_clearing_not_over_for(uuid)'::regprocedure);

  -- (ก) ด่านใหม่ต้องอยู่ (มีไฟล์อื่นเขียนทับหลังไฟล์นี้ = เงียบหาย)
  if v !~ 'cf_group' then
    raise exception 'ด่านกันล้างเกินไม่ได้ตรวจหมวดกระแสเงินสดของใบล้างอีกแล้ว — ใบล้างฝั่งจัดหาเงินจะผูกกับต้นทางฝั่งดำเนินงานได้ แล้วเงินไปโผล่ผิดกิจกรรมในงบโดยไม่มีอะไรฟ้อง (มีไฟล์อื่นเขียนทับหลังไฟล์นี้)';
  end if;

  -- (ข) ด่านเดิมของ 20261025000003 / 20261025000007 ต้องไม่หายไปกับการ replace
  if v !~ 'fn_txn_accrual_reduction' or v !~ 'clears_id' then
    raise exception 'ด่านกันล้างเกินไม่ได้ตัดสินจากบัญชีพัก/ลิงก์ที่ DB เติมอีกแล้ว (ของ 20261025000007)';
  end if;
  if v !~ 'for update' then
    raise exception 'ด่านกันล้างเกินไม่ได้ล็อกแถวต้นทางอีกแล้ว — คำขอสองใบที่มาพร้อมกันจะคิดยอดจากสมุดเดียวกันแล้วผ่านทั้งคู่ (ของ 20261025000003)';
  end if;
  if v ~ 'fn_clearing_ref_source\(v\.source_ref\)' then
    raise exception 'ด่านกลับไปจับข้อความใน source_ref เพื่อนับยอดที่ล้างแล้ว — ใบที่ไม่ส่งเลขอ้างอิงจะไม่ถูกนับอีก (รูเดิม)';
  end if;

  -- (ค) trigger ที่เรียกด่านนี้ต้องยังผูกอยู่
  if not exists (select 1 from pg_trigger g
                  where g.tgrelid = 'sri_os.transactions'::regclass
                    and g.tgname = 'trg_assert_clearing_not_over_txn' and not g.tgisinternal) then
    raise exception 'trigger trg_assert_clearing_not_over_txn หายไปจาก transactions — ด่านนี้ไม่ถูกเรียกเลย';
  end if;

  /**
   * (ง) **ของที่อยู่ในสมุดแล้วต้องไม่ละเมิดด่านใหม่**
   *
   * ถ้ามีใบล้างข้ามหมวดอยู่ก่อน ด่านใหม่จะปฏิเสธ "ใบถัดไป" ที่แตะบัญชีพักนั้น
   * โดยที่ต้นตอยังอยู่ในสมุด → ต้องรู้ตอน migrate ไม่ใช่ตอนผู้ใช้กดบันทึก
   * (รูปเดียวกับ guard ของ 20261025000007 ข้อ (ค))
   */
  select count(*) into n
    from sri_os.transactions t
    join sri_os.txn_types y  on y.code = t.txn_type_code
    join sri_os.transactions s on s.id = t.clears_id
    join sri_os.txn_types sy on sy.code = s.txn_type_code
   where t.clears_id is not null
     and t.reverses_id is null
     and y.cf_group is distinct from sy.cf_group
     and exists (select 1 from sri_os.transaction_lines l
                   join sri_os.chart_of_accounts c on c.id = l.coa_id
                  where l.transaction_id = t.id and c.code ~ '^11[0-9][0-9]$');
  if n > 0 then
    raise exception 'มีใบล้าง % ใบในสมุดที่ลงกระแสเงินสดคนละหมวดกับใบต้นทาง — ด่านใหม่จะปฏิเสธใบถัดไปที่แตะบัญชีพักนั้น ต้องกลับรายการใบเหล่านั้นแล้วลงใหม่ด้วยหมวดที่ตรงกันก่อน · ดูรายการ: select t.id, t.txn_type_code, s.txn_type_code as src from sri_os.transactions t join sri_os.transactions s on s.id = t.clears_id join sri_os.txn_types y on y.code = t.txn_type_code join sri_os.txn_types sy on sy.code = s.txn_type_code where y.cf_group is distinct from sy.cf_group;', n;
  end if;
end $$;
