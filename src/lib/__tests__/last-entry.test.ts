import { afterEach, describe, expect, it } from "vitest";
import { LAST_ENTRY_KEY, readLastEntry, writeLastEntry } from "../last-entry";

function stubStorage(impl: Partial<Storage>) {
  (globalThis as unknown as { window: unknown }).window = { localStorage: impl };
}
afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe("last-entry", () => {
  it("เขียนแล้วอ่านกลับได้", () => {
    const m = new Map<string, string>();
    stubStorage({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) });
    writeLastEntry({ typeKey: "expense", holderId: "h1" });
    expect(readLastEntry()).toEqual({ typeKey: "expense", holderId: "h1" });
  });
  it("ไม่มีค่า → null", () => {
    stubStorage({ getItem: () => null });
    expect(readLastEntry()).toBeNull();
  });
  it("ข้อมูลเสีย/ผิดรูป → null ไม่พัง", () => {
    for (const raw of ["{not json", "42", '{"typeKey":1,"holderId":"a"}', '{"typeKey":"","holderId":"a"}']) {
      stubStorage({ getItem: (k) => (k === LAST_ENTRY_KEY ? raw : null) });
      expect(readLastEntry()).toBeNull();
    }
  });
  it("localStorage โยน error (โหมดส่วนตัว) → อ่านได้ null เขียนไม่พัง", () => {
    const boom = () => {
      throw new Error("denied");
    };
    stubStorage({ getItem: boom, setItem: boom });
    expect(readLastEntry()).toBeNull();
    expect(() => writeLastEntry({ typeKey: "a", holderId: "b" })).not.toThrow();
  });
  it("ไม่มี window เลย (server) → null ไม่พัง", () => {
    expect(readLastEntry()).toBeNull();
    expect(() => writeLastEntry({ typeKey: "a", holderId: "b" })).not.toThrow();
  });
});
