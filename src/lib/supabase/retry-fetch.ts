/**
 * ห่อ `fetch` ของ Supabase client ให้ลองใหม่ **หนึ่งครั้ง** เมื่อเจอ "iat อยู่ในอนาคต" เท่านั้น
 *
 * ที่มา: ตัวตรวจ token ฝั่ง Data API (PostgREST) มีนาฬิกาช้ากว่าตัวที่ออก token ไม่กี่วินาที
 * token ที่เพิ่งต่ออายุสดๆ จึงถูกปฏิเสธว่า "JWT issued at future" (PGRST303) เป็นๆ หายๆ
 * เป็นปัญหาโครงสร้างฝั่ง Supabase ไม่ใช่บั๊กของเรา
 *
 * ความปลอดภัย
 * - ไม่แตะ token / ไม่ลดการตรวจสิทธิ์ — request ที่ลองใหม่ส่ง Authorization ตัวเดิม PostgREST ตรวจเต็มรูปแบบทุกครั้ง
 * - จับเฉพาะ 401 ที่ body เป็น PGRST303 หรือข้อความ "issued at future" — token หมดอายุ · ไม่มีสิทธิ์ · RLS ปฏิเสธ
 *   ไม่ถูกจับ และแสดงตามจริงเหมือนเดิม
 * - request ถูกปฏิเสธก่อนรันคำสั่งใดๆ → ลองซ้ำไม่ทำให้เขียนซ้ำ · และลองซ้ำเฉพาะ body ที่ส่งซ้ำได้ (ข้อความ/ว่าง)
 */

export const CLOCK_SKEW_RETRY_DELAY_MS = 2500;

export const CLOCK_SKEW_HINT = "เกิดจากนาฬิกาของเซิร์ฟเวอร์เหลื่อมกันชั่วคราว — ลองโหลดหน้านี้ใหม่อีกครั้ง";

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** body ที่อ่านแล้วเป็น error ชนิด "iat อยู่ในอนาคต" ไหม */
export function isIatFutureBody(text: string): boolean {
  if (/issued at future/i.test(text)) return true;
  try {
    const j = JSON.parse(text) as { code?: unknown; message?: unknown };
    return j.code === "PGRST303" && /future/i.test(String(j.message ?? ""));
  } catch {
    return false;
  }
}

async function readIatFuture(res: Response): Promise<{ hit: boolean; text: string }> {
  if (res.status !== 401) return { hit: false, text: "" };
  const text = await res.clone().text().catch(() => "");
  return { hit: isIatFutureBody(text), text };
}

/** ส่ง response เดิมกลับพร้อมคำอธิบายภาษาคนต่อท้าย message — ข้อความดิบและ code ยังอยู่ครบ */
function withHint(res: Response, text: string): Response {
  let body = text;
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    if (typeof j.message === "string" && !j.message.includes(CLOCK_SKEW_HINT)) {
      j.message = `${j.message} · ${CLOCK_SKEW_HINT}`;
    }
    body = JSON.stringify(j);
  } catch {
    body = `${text} · ${CLOCK_SKEW_HINT}`;
  }
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
}

export function createClockSkewRetryFetch(
  base: FetchLike = (i, o) => fetch(i, o),
  delayMs: number = CLOCK_SKEW_RETRY_DELAY_MS,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): FetchLike {
  return async (input, init) => {
    const first = await base(input, init);
    const a = await readIatFuture(first);
    if (!a.hit) return first;

    const body = init?.body;
    const resendable = body == null || typeof body === "string";
    if (!resendable) return withHint(first, a.text);

    await sleep(delayMs);
    const second = await base(input, init);
    const b = await readIatFuture(second);
    return b.hit ? withHint(second, b.text) : second;
  };
}
