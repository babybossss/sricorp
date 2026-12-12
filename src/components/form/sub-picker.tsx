"use client";

import * as React from "react";
import type { SubCategory } from "@/lib/rules/tx-rules";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { filterSubs } from "./sub-search";

/** แอตทริบิวต์ที่ dialog ใช้รู้ว่า Esc ตอนนี้เป็นของช่องค้นหา (ล้างคำค้น) ไม่ใช่ปิดกล่อง */
export const SUB_SEARCH_ATTR = "data-sub-search";

/**
 * เลือกหมวดย่อย — ช่องพิมพ์กรอง + รายการผลลัพธ์ · ว่าง = dropdown เดิมครบทุกหมวด
 *
 * คีย์บอร์ด: พิมพ์เพื่อกรอง · ลูกศรขึ้น/ลงเลื่อน · Enter เลือก · Esc ล้างคำค้น
 * ไม่เจอ = บอกชัดๆ พร้อมปุ่มล้างคำค้น (ห้ามแสดงรายการว่างเฉยๆ)
 * หมวดที่เลือกยังคงเป็นค่าของฟอร์ม (`pickSub`) — ช่องนี้แค่ช่วยหา ไม่ตัดสินคู่บัญชี
 */
export function SubPicker({
  subs,
  value,
  onPick,
  disabled,
  hint,
}: {
  subs: readonly SubCategory[];
  value: string;
  onPick: (code: string) => void;
  disabled?: boolean;
  hint: string;
}) {
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const uid = React.useId();
  const listId = `${uid}-list`;
  const inputId = `${uid}-input`;
  const results = React.useMemo(() => filterSubs(subs, query), [subs, query]);
  const searching = query.trim() !== "";
  const current = subs.find((s) => s.code === value);
  const activeIdx = Math.min(active, Math.max(results.length - 1, 0));

  // ประเภทเปลี่ยน = ชุดหมวดเปลี่ยน คำค้นเดิมไม่มีความหมายแล้ว
  React.useEffect(() => {
    setQuery("");
    setActive(0);
  }, [subs]);

  React.useEffect(() => {
    if (!searching) return;
    document.getElementById(`${uid}-opt-${activeIdx}`)?.scrollIntoView?.({ block: "nearest" });
  }, [activeIdx, searching, uid]);

  function pick(code: string) {
    onPick(code);
    setQuery("");
    setActive(0);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape" && query) {
      e.preventDefault();
      setQuery("");
      setActive(0);
    } else if (e.key === "ArrowDown" && searching && results.length) {
      e.preventDefault();
      setActive((activeIdx + 1) % results.length);
    } else if (e.key === "ArrowUp" && searching && results.length) {
      e.preventDefault();
      setActive((activeIdx - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      // Enter ในช่องค้นหาไม่ใช่ "ถัดไป" — เลือกหมวดที่ไฮไลต์ หรือไม่ทำอะไรถ้ายังไม่มีผล
      e.preventDefault();
      if (searching && results[activeIdx]) pick(results[activeIdx].code);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-sm text-ink-600">
        หมวดย่อย<span className="text-neg"> *</span>
      </label>
      <Input
        id={inputId}
        {...{ [SUB_SEARCH_ATTR]: "1" }}
        role="combobox"
        aria-expanded={searching}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={searching && results.length ? `${uid}-opt-${activeIdx}` : undefined}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        disabled={disabled}
        placeholder="พิมพ์ค้นหาหมวด เช่น ค่าเช่า, interest, ดอกเบี้ย"
        autoComplete="off"
      />

      {searching ? (
        results.length === 0 ? (
          <div role="status" className="flex flex-col gap-2 rounded border border-warn bg-warn-bg p-4 text-base text-warn-fg">
            <span>
              ไม่พบหมวดที่ตรงกับ “{query.trim()}” — ลองคำอื่น หรือกดล้างคำค้นเพื่อดูทุกหมวด
            </span>
            <Button type="button" variant="secondary" className="self-start" onClick={() => setQuery("")}>
              ล้างคำค้น (Esc)
            </Button>
          </div>
        ) : (
          <>
            <div role="status" className="text-sm text-ink-600">
              พบ {results.length} หมวด · ใช้ลูกศรขึ้น/ลง แล้วกด Enter หรือแตะที่หมวดที่ต้องการ
            </div>
            <ul id={listId} role="listbox" aria-label="ผลการค้นหาหมวดย่อย" className="flex max-h-[320px] flex-col gap-1.5 overflow-auto">
              {results.map((s, i) => (
                <li key={s.code} role="presentation">
                  <button
                    type="button"
                    id={`${uid}-opt-${i}`}
                    role="option"
                    aria-selected={s.code === value}
                    onClick={() => pick(s.code)}
                    className={cn(
                      "flex min-h-[52px] w-full flex-col items-start justify-center rounded border px-4 py-2 text-left text-base hover:border-brand-600",
                      "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-brand-600",
                      i === activeIdx ? "border-brand-600 bg-brand-50" : "border-line bg-surface"
                    )}
                  >
                    <span className="font-semibold">
                      {s.label}
                      {s.en ? <span className="font-normal text-ink-600"> · {s.en}</span> : null}
                    </span>
                    <span className="text-sm text-ink-600">{s.plain}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )
      ) : null}

      {/* หมวดที่เลือกอยู่ + dropdown เดิมครบทุกหมวด (สำหรับคนที่ไม่อยากพิมพ์) */}
      <Select value={value} onChange={(e) => onPick(e.target.value)} disabled={disabled} aria-label="เลือกหมวดย่อยจากรายการทั้งหมด">
        {/* ระบบไม่เลือกหมวดย่อยให้เอง (หมวดย่อยตัดสินคู่บัญชี) จึงต้องมีตัวเลือกว่างที่ "พูดได้" */}
        <option value="">— เลือกหมวดย่อย —</option>
        {subs.map((s) => (
          <option key={s.code} value={s.code}>
            {s.label}
            {s.en ? ` · ${s.en}` : ""}
          </option>
        ))}
      </Select>
      <span className="text-sm text-ink-400">
        {current && searching ? `เลือกอยู่ตอนนี้: ${current.label} · ` : ""}
        {hint}
      </span>
    </div>
  );
}
