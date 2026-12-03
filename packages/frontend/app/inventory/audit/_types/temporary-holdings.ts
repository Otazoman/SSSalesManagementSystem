import type {
  TemporaryHoldingMovementRecord,
  TemporaryHoldingRecord,
} from "shared/inventory/temporary-holdings";

// REQ-011(2): 一時保管の台帳(品目マスタに無い物を、在庫とは別に管理する)
export type HoldingCategory = "OWN" | "CUSTODY";
export type HoldingStatus = "HOLDING" | "RELEASED" | "MOVED_TO_STOCK";
export type HoldingMovementType = "RECEIVE" | "RELEASE" | "ADJUST" | "MOVE_TO_STOCK";
export type HoldingApprovalStatus = "PENDING" | "CONFIRMED" | "REMANDED";

// 台帳・動きの1件の形は packages/shared/src/inventory/temporary-holdings.ts(backend の応答の定義から作る)。
// 区分・状態・動きの種類・承認の状態は、画面で値ごとに表示を分けるため、ここで値の集合に絞る
export interface TemporaryHolding extends Omit<TemporaryHoldingRecord, "category" | "status"> {
  category: HoldingCategory;
  status: HoldingStatus;
  /** 承認待ちの増減(台帳の数量にはまだ入っていない)。一覧の応答にだけ付く */
  pendingQuantity?: number;
}

export interface TemporaryHoldingMovement extends Omit<TemporaryHoldingMovementRecord, "movementType" | "approvalStatus"> {
  movementType: HoldingMovementType;
  approvalStatus: HoldingApprovalStatus;
}

export interface TemporaryHoldingDetail extends TemporaryHolding {
  movements: TemporaryHoldingMovement[];
}

export const HOLDING_CATEGORY_LABELS: Record<HoldingCategory, string> = { OWN: "自社品", CUSTODY: "預り品" };
export const HOLDING_STATUS_LABELS: Record<HoldingStatus, string> = {
  HOLDING: "保管中",
  RELEASED: "払出済",
  MOVED_TO_STOCK: "在庫へ移行済",
};
export const HOLDING_MOVEMENT_LABELS: Record<HoldingMovementType, string> = {
  RECEIVE: "受入",
  RELEASE: "払出",
  ADJUST: "調整",
  MOVE_TO_STOCK: "在庫へ移行",
};
