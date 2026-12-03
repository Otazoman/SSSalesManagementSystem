import type { AttachmentRecord } from "../../../_shared/types/attachment";

export type { AttachmentRecord };

export interface AvailableDayRecord {
  id?: string;
  warehouseId?: string;
  availabledayOfWeek: "MON" | "TUE" | "WED" | "THU" | "FRI" | "SAT" | "SUN";
  timeSlotMemo: string | null;
}

// 倉庫マスタの型は packages/shared/src/master/warehouses.ts(Backend の応答の定義から作る)を使う
export type { WarehouseRecord } from "shared/master/warehouses";

export const WEEKDAYS = [
  { key: "MON", label: "月曜日" },
  { key: "TUE", label: "火曜日" },
  { key: "WED", label: "水曜日" },
  { key: "THU", label: "木曜日" },
  { key: "FRI", label: "金曜日" },
  { key: "SAT", label: "土曜日" },
  { key: "SUN", label: "日曜日" },
] as const;

export type WeekdayKey = (typeof WEEKDAYS)[number]["key"];
