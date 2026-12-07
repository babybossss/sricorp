import { describe, expect, it } from "vitest";
import { filterSubs } from "../sub-search";
import { TX_TYPES, allowedSubs } from "@/lib/rules/tx-rules";

const all = TX_TYPES.flatMap((t) => allowedSubs(t.key));

describe("filterSubs", () => {
  it("คำค้นว่าง → คืนครบทุกหมวด", () => {
    expect(filterSubs(all, "")).toHaveLength(all.length);
    expect(filterSubs(all, "   ")).toHaveLength(all.length);
  });
  it("ค้นด้วยภาษาไทยจาก label ได้", () => {
    const r = filterSubs(all, "ค่าเช่า");
    expect(r.length).toBeGreaterThan(0);
    expect(r.some((s) => s.label === "ค่าเช่า")).toBe(true);
  });
  it("ค้นจาก en โดยไม่สนตัวพิมพ์เล็กใหญ่", () => {
    const a = filterSubs(all, "RENTAL INCOME");
    const b = filterSubs(all, "rental income");
    expect(a.length).toBeGreaterThan(0);
    expect(a.map((s) => s.code)).toEqual(b.map((s) => s.code));
  });
  it("ค้นจาก plain ได้ (คำที่อยู่ในคำอธิบายเท่านั้น)", () => {
    const only = [{ label: "ก", en: "x", plain: "เงินต้นยังไม่ลด" }];
    expect(filterSubs(only, "ยังไม่ลด")).toHaveLength(1);
  });
  it("หลายคำ = ต้องเจอทุกคำ", () => {
    const one = filterSubs(all, "ดอกเบี้ย จำนอง");
    expect(one.length).toBeGreaterThan(0);
    expect(one.length).toBeLessThan(filterSubs(all, "ดอกเบี้ย").length);
  });
  it("ไม่เจอ → อาร์เรย์ว่าง", () => {
    expect(filterSubs(all, "zzzไม่มีหมวดนี้qqq")).toEqual([]);
  });
});
