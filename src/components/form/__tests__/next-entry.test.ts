import { describe, expect, it } from "vitest";
import { nextDraftAfterSave, freshDraft, type TxDraft } from "../use-tx-form";
import { EMPTY_FX } from "../fx-value";

/** ฟอร์มที่กรอกทุกช่องจนเลอะ — ใบต่อไปต้องเหลือแค่ 4 ช่องที่คงไว้ */
const dirty = (): TxDraft => ({
  ...freshDraft(),
  typeKey: "expense",
  subCode: "exp.common",
  holderId: "owner-1",
  amount: "1,234.00",
  docDate: "05/12/2026",
  cashDate: "06/12/2026",
  bankId: "bank-1",
  transferToBankId: "bank-2",
  intercompanyNature: "loan" as TxDraft["intercompanyNature"],
  notYetPaid: false,
  assetId: "asset-1",
  contactId: "c-1",
  note: "หมายเหตุ",
  attachments: ["owner-1/a.jpg"],
  clearsSourceId: "src-1",
  fx: { ...EMPTY_FX, rateDate: "2026-12-01" } as TxDraft["fx"],
  tagIds: ["t1"],
  tagWeights: { t1: 1 },
  loanTerms: { ...freshDraft().loanTerms, schedule: [{} as never] },
  disposal: { ...freshDraft().disposal, salePrice: "9" },
  repayment: { ...freshDraft().repayment, manualPrincipal: "1" },
  wht: { ...freshDraft().wht, on: true },
});

describe("nextDraftAfterSave", () => {
  const next = nextDraftAfterSave(dirty(), freshDraft());
  const fresh = freshDraft();

  it("คงไว้: ประเภท · ผู้ถือ · วันที่ · บัญชีธนาคาร", () => {
    expect(next.typeKey).toBe("expense");
    expect(next.holderId).toBe("owner-1");
    expect(next.docDate).toBe("05/12/2026");
    expect(next.cashDate).toBe("06/12/2026");
    expect(next.bankId).toBe("bank-1");
  });
  it("ล้าง: จำนวนเงิน · หมวดย่อย · คู่ค้า · ทรัพย์ · หมายเหตุ · ไฟล์แนบ", () => {
    for (const k of ["amount", "subCode", "contactId", "assetId", "note", "attachments"] as const) {
      expect(next[k]).toEqual(fresh[k]);
    }
  });
  it("ล้าง: ช่องพิเศษทั้งหมด (loanTerms · disposal · repayment · fx · tag · wht · ใบค้าง · ปลายทางโอน)", () => {
    for (const k of ["loanTerms", "disposal", "repayment", "fx", "tagIds", "tagWeights", "wht", "clearsSourceId", "transferToBankId", "intercompanyNature"] as const) {
      expect(next[k]).toEqual(fresh[k]);
    }
  });
  it("notYetPaid กลับเป็นค่าตั้งต้น true (ไม่ค้างค่าของใบที่แล้ว)", () => {
    expect(next.notYetPaid).toBe(true);
  });
  it("ทุกช่องที่ไม่อยู่ในชุดที่คงไว้ ต้องเท่าฟอร์มเปล่า — เพิ่มช่องใหม่แล้วลืมล้างเทสต์นี้แดง", () => {
    const kept = new Set(["typeKey", "holderId", "docDate", "cashDate", "bankId"]);
    for (const k of Object.keys(fresh) as (keyof TxDraft)[]) {
      if (!kept.has(k)) expect(next[k], k).toEqual(fresh[k]);
    }
  });
});
