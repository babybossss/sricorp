import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

/** ต่ออายุ session + เช็คว่าล็อกอินหรือยัง เท่านั้น — สิทธิ์ละเอียดเช็คในหน้า (ถาม DB) */
export async function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /**
     * ไม่ครอบไฟล์ static และรูปใน /public
     *
     * **`webmanifest` ต้องอยู่ในรายการนี้ด้วย** — มือถือดึงไฟล์ manifest **แบบไม่ส่ง cookie**
     * ตอน "เพิ่มไปยังหน้าจอโฮม" ถ้าไม่ยกเว้น ตัวกั้นจะ redirect ไป `/login` (307)
     * มือถืออ่าน manifest ไม่ได้ → ไม่ได้ชื่อแอป ไม่ได้ไอคอน ไม่ได้โหมดเต็มจอ
     * และ **ไม่มี error ให้เห็นที่ไหนเลย** ไอคอนก็เงียบๆ กลายเป็นตัวอักษรบนพื้นเทา
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|webmanifest)$).*)",
  ],
};
