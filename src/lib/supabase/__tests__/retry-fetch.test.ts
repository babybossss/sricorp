import { describe, it, expect, vi } from "vitest";
import { createClockSkewRetryFetch, CLOCK_SKEW_HINT } from "../retry-fetch";

const iat = () =>
  new Response(JSON.stringify({ code: "PGRST303", message: "JWT issued at future", details: null, hint: null }), {
    status: 401,
    headers: { "content-type": "application/json" },
  });
const ok = () => new Response(JSON.stringify([{ id: 1 }]), { status: 200 });
const err = (status: number, code: string, message: string) =>
  new Response(JSON.stringify({ code, message }), { status });

const make = (responses: Array<() => Response>) => {
  const base = vi.fn(async () => responses.shift()!());
  const sleep = vi.fn(async () => {});
  return { base, sleep, f: createClockSkewRetryFetch(base, 2500, sleep) };
};

describe("retry-fetch: JWT issued at future", () => {
  it("(ก) ลองใหม่หนึ่งครั้งหลังหน่วง แล้วสำเร็จ", async () => {
    const { f, base, sleep } = make([iat, ok]);
    const res = await f("https://x/rest/v1/owners");
    expect(res.status).toBe(200);
    expect(base).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(2500);
  });

  it("(ข) error อื่นไม่ถูกลองใหม่ และข้อความไม่ถูกแก้", async () => {
    const cases = [
      err(401, "PGRST301", "JWT expired"),
      err(401, "PGRST301", "JWSError JWSInvalidSignature"),
      err(403, "42501", "permission denied for table owners"),
      err(401, "42501", "new row violates row-level security policy"),
      err(500, "XX000", "boom"),
    ];
    for (const c of cases) {
      const { f, base, sleep } = make([() => c.clone()]);
      const res = await f("https://x/rest/v1/owners");
      expect(base).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
      expect(await res.text()).not.toContain(CLOCK_SKEW_HINT);
    }
  });

  it("(ค) ลองใหม่แล้วยังพัง คืน error เดิม + คำอธิบาย + ข้อความดิบครบ และลองแค่ครั้งเดียว", async () => {
    const { f, base } = make([iat, iat, ok]);
    const res = await f("https://x/rest/v1/owners");
    expect(base).toHaveBeenCalledTimes(2);
    expect(res.status).toBe(401);
    const j = await res.json();
    expect(j.code).toBe("PGRST303");
    expect(j.message).toContain("JWT issued at future");
    expect(j.message).toContain(CLOCK_SKEW_HINT);
  });

  it("body ที่ส่งซ้ำไม่ได้ (stream) ไม่ลองใหม่", async () => {
    const { f, base } = make([iat]);
    const res = await f("https://x/rest/v1/rpc/y", { method: "POST", body: new ReadableStream() as never });
    expect(base).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(401);
  });
});
