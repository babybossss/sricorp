"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cn } from "@/lib/utils";
import { Button } from "./button";

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn("fixed inset-0 z-[60] animate-fadein bg-[rgba(10,37,64,.45)]", className)}
    {...props}
  />
));
DialogOverlay.displayName = "DialogOverlay";

/**
 * ซ้อน dialog ได้ (ฟอร์มบันทึกรายการ → สร้างผู้ติดต่อ) โดยตัวลูกรับ zIndex สูงกว่า
 * ปิดตัวลูกแล้วต้องกลับมาที่ฟอร์มเดิมพร้อมค่าที่กรอกไว้ครบ (Backlog ข้อ 3)
 */
const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    /** ความกว้างสูงสุด เช่น "max-w-[720px]" */
    width?: string;
    layer?: number;
  }
>(({ className, children, width = "max-w-[720px]", layer = 0, ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogOverlay style={{ zIndex: 60 + layer * 10 }} />
    <div
      className="fixed inset-0 flex items-start justify-center p-4 md:p-10"
      style={{ zIndex: 61 + layer * 10 }}
    >
      <DialogPrimitive.Content
        ref={ref}
        /**
         * **พื้นที่เลื่อนต้องอยู่ที่ตัว Content เอง ห้ามอยู่ที่ div ชั้นนอก**
         *
         * Radix ล็อกการเลื่อนของทั้งหน้าไว้ตอนเปิดกล่อง และปล่อยให้เลื่อนได้เฉพาะ
         * **ตัว Content กับลูกของมัน** · ถ้าเอา `overflow-auto` ไปไว้ที่ div ชั้นนอก
         * (ซึ่งเป็น**พ่อ**ของ Content) การเลื่อนด้วยนิ้วจะถูกบล็อกทั้งหมด
         * → **บนมือถือเลื่อนไม่ได้เลย ฟอร์มที่ยาวกว่าจอจึงกรอกไม่จบ**
         * บนจอคอมแทบไม่เห็นปัญหาเพราะจอสูงพอ และ wheel ลอดได้บางกรณี
         *
         * `dvh` ไม่ใช่ `vh` — บนมือถือ `vh` นับรวมแถบที่อยู่ของเบราว์เซอร์ที่ยุบ-ขยายได้
         * ใช้ `vh` แล้วกล่องจะสูงเกินจอจริงอยู่ดี · ตัวเลขที่หักออกตรงกับ padding
         * ของ div ชั้นนอก (p-4 = 2rem รวมสองข้าง · md:p-10 = 5rem)
         *
         * `overscroll-contain` กันเลื่อนทะลุไปเลื่อนหน้าข้างหลังตอนสุดขอบ
         */
        className={cn(
          "max-h-[calc(100dvh-2rem)] w-full overflow-y-auto overscroll-contain rounded-card bg-surface shadow-modal md:max-h-[calc(100dvh-5rem)]",
          width,
          className
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </div>
  </DialogPrimitive.Portal>
));
DialogContent.displayName = "DialogContent";

/**
 * หัวกล่อง **ติดอยู่บนสุดตอนเลื่อน** (`sticky`) — ตัวกล่องเป็นพื้นที่เลื่อนทั้งใบ
 * ถ้าหัวเลื่อนหายไปด้วย ปุ่ม "ปิด" จะหลุดออกนอกจอบนมือถือ
 * แล้วผู้ใช้ต้องเลื่อนกลับขึ้นไปสุดเพื่อจะปิด
 *
 * `bg-surface` จำเป็น — ไม่มีพื้นทึบ เนื้อหาที่เลื่อนผ่านจะทะลุขึ้นมาซ้อนหัวกล่อง
 */
function DialogHeader({ title, onClose }: { title: string; onClose?: () => void }) {
  return (
    <div className="sticky top-0 z-10 flex items-center gap-4 border-b border-line bg-surface p-[20px_24px]">
      <DialogPrimitive.Title className="mr-auto text-h2 font-semibold">{title}</DialogPrimitive.Title>
      <DialogPrimitive.Close asChild>
        <Button variant="secondary" size="sm" onClick={onClose}>
          ปิด
        </Button>
      </DialogPrimitive.Close>
    </div>
  );
}

/**
 * แผงเลื่อนเข้ามาจากขอบขวา — ใช้ตอนต้องกางดูรายละเอียดโดยไม่ออกจากตารางที่กำลังไล่อยู่
 *
 * ต่างจาก DialogContent ตรงที่ไม่บังตารางทั้งจอ คนตรวจยังเห็นว่าตัวเองอยู่แถวไหน
 * และกดถัดไปไล่ทีละรายการได้ต่อเนื่อง
 */
const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { width?: string; layer?: number }
>(({ className, children, width = "max-w-[560px]", layer = 0, ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogOverlay style={{ zIndex: 60 + layer * 10 }} />
    <div className="pointer-events-none fixed inset-0 flex justify-end" style={{ zIndex: 61 + layer * 10 }}>
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          "pointer-events-auto flex h-full w-full flex-col overflow-hidden bg-surface shadow-modal",
          "animate-fadein border-l border-line",
          width,
          className
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </div>
  </DialogPrimitive.Portal>
));
SheetContent.displayName = "SheetContent";

const DialogDescription = DialogPrimitive.Description;

/**
 * แถบปุ่ม **ติดอยู่ล่างสุดตอนเลื่อน** (`sticky`) — ปุ่มหลัก (ถัดไป / บันทึก) อยู่ที่นี่
 * ไม่ติดไว้ ผู้ใช้บนมือถือต้องเลื่อนลงจนสุดทุกครั้งกว่าจะกดต่อได้
 *
 * `bg-surface` จำเป็นด้วยเหตุผลเดียวกับหัวกล่อง — กันเนื้อหาทะลุขึ้นมาซ้อนปุ่ม
 */
function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "sticky bottom-0 z-10 flex flex-wrap justify-end gap-3 border-t border-line bg-surface p-[16px_24px]",
        className
      )}
      {...props}
    />
  );
}

export { Dialog, DialogTrigger, DialogClose, DialogContent, SheetContent, DialogHeader, DialogFooter, DialogDescription, DialogPrimitive };
