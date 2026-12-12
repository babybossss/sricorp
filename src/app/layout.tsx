import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Thai } from "next/font/google";
import "@/styles/globals.css";
import { LargeTextBoot } from "@/components/layout/large-text-boot";

const plexThai = IBM_Plex_Sans_Thai({
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex-thai",
  display: "swap",
});

export const metadata: Metadata = {
  title: "SRI OS · Company OS",
  description: "ระบบ ERP / Company OS ของ Family Office — SRI Corporation",
  manifest: "/manifest.webmanifest",
  /**
   * **`apple-touch-icon` ต้องมีแยก** — iOS ไม่อ่าน `icon` ธรรมดาตอน "เพิ่มไปยังหน้าจอโฮม"
   * ไม่มีตัวนี้ iOS จะไม่ใช้โลโก้เลย แต่ไปจับภาพหน้าเว็บมาย่อ หรือขึ้นตัวอักษรแรกบนพื้นเทา
   *
   * ไฟล์ไอคอนทุกตัว **พื้นทึบ ไม่มีโปร่งใส** เพราะ iOS เรนเดอร์พื้นโปร่งใสเป็น**สีดำ**
   * และ **ไม่ต้องตัดมุมเอง** iOS ใส่มุมโค้งให้อยู่แล้ว ตัดเองจะได้มุมซ้อนมุม
   * (สร้างจาก `public/sri-logo.png` ด้วย sharp · เว้นขอบ 14% ไม่ให้โลโก้โดนมุมโค้งกิน)
   */
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "SRI OS",
    // ข้อความบนแถบสถานะเป็นสีเข้มบนพื้นอ่อน ให้เข้ากับพื้นหลังของแอป (canvas #F6F9FC)
    statusBarStyle: "default",
  },
};

/**
 * Next 15 ย้าย `themeColor` / `viewport` ออกจาก `metadata` มาไว้ที่ export นี้
 * ใส่ใน `metadata` จะไม่มีผลและขึ้น warning ตอน build
 *
 * `maximumScale` / `userScalable` **ไม่ตั้งโดยตั้งใจ** — ผู้ใช้มีผู้สูงอายุ
 * ห้ามปิดการซูมของระบบ (ค่าตั้งต้นของ Next คือเปิดอยู่แล้ว)
 */
export const viewport: Viewport = {
  themeColor: "#004AAD",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="th" className={plexThai.variable}>
      <body>
        {/* โหมดตัวใหญ่ต้องมีผลทุกหน้ารวมหน้ามือถือ จึงติดที่ layout ราก ไม่ใช่ใน Topbar */}
        <LargeTextBoot />
        {children}
      </body>
    </html>
  );
}
