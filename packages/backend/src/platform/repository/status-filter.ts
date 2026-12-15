import { eq, type Column, type SQL } from "drizzle-orm";
import { inJsonList } from "./in-json-list";

// BUG-165: 一覧の状態の絞り込み。カンマ区切りで複数の状態を指定できる(例: "APPROVED,PARTIALLY_FULFILLED")。
// 未指定・空は絞り込まない。"all" は従来どおり絞り込まない(all がほかの値と並んでいる時も絞り込まない)。
// 1つだけなら従来どおり eq、複数なら inJsonList(D1 のバインド変数の上限に当たらないため)。

/** 状態の一覧(カンマ区切り)から絞り込み条件を作る。絞り込まない時は undefined */
export function statusFilterCondition(column: Column, status: string | undefined): SQL | undefined {
  const values = (status ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "");
  if (values.length === 0 || values.includes("all")) return undefined;
  if (values.length === 1) return eq(column, values[0]);
  return inJsonList(column, values);
}
