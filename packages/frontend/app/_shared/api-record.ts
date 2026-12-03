// TSK-019 段階D: 応答の型を packages/shared の定義(valibot の InferInput)から作るときの共通の道具。
// looseObject から作った型は索引シグネチャ([key: string]: unknown)を持つ。Omit は索引シグネチャがあると
// 名前のついた項目を全部失うため、Omit の前にこれで名前のついた項目だけを取り出す。
export type KnownFields<T> = {
  [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K];
};
