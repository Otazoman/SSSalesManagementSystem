// 分析(docs/manual/analytics/)のキャプチャ。条件の画面を撮り、集計・表示・抽出のボタンを押した後の結果を撮る。
// 分析の画面は、ボタンを押すまで結果を出さないため、「条件(form)」と「結果(result)」の2枚を撮る(既定の条件のまま)。
import { clickTabAndShot, openNewForm } from "../lib/scenario-helpers.mjs";

export const category = "analytics";

/** 条件の画面を撮り、押すボタン(集計・抽出する など)を押して結果を撮る */
async function formAndResult(h, button) {
  await h.shot("form");
  await h.click(button, { exact: typeof button === "string" });
  await h.shot("result");
}

/** 上の画面のタブ(注残・在庫の分析)で、条件を撮り「集計する」を押して結果を撮る */
async function tabAndRun(h, tab, key) {
  if (!(await clickTabAndShot(h, tab, `${key}-form`))) return;
  await h.click("集計する", { exact: true });
  await h.shot(`${key}-result`);
}

export default [
  {
    id: "balances",
    title: "売掛・買掛の残高",
    path: "/analytics/balances",
    steps: async (h) => {
      await h.shot("form");
      await h.click("表示", { exact: true });
      await h.shot("result");
      // 買掛(仕入先)の残高
      await clickTabAndShot(h, /^買掛\(仕入先\)$/, "payable");
    },
  },
  { id: "extract", title: "伝票データの抽出", path: "/analytics/extract", steps: (h) => formAndResult(h, /抽出する/) },
  {
    id: "inventory",
    title: "注残・在庫の分析",
    path: "/analytics/inventory",
    steps: async (h) => {
      await tabAndRun(h, /^受注残$/, "backlog");
      await tabAndRun(h, /^発注残$/, "purchase-backlog");
      await tabAndRun(h, /^在庫$/, "stock");
      await tabAndRun(h, /^ABC分析$/, "abc");
    },
  },
  {
    id: "item-categories",
    title: "品目の分類(分析用)",
    path: "/analytics/item-categories",
    steps: async (h) => {
      await h.shot("list");
      await clickTabAndShot(h, /^品目を編集$/, "items");
      await openNewForm(h, { button: /分類の新規登録/, name: "form" });
    },
  },
  { id: "orders", title: "受注の分析", path: "/analytics/orders", steps: (h) => formAndResult(h, "集計") },
  { id: "purchase-orders", title: "発注の分析", path: "/analytics/purchase-orders", steps: (h) => formAndResult(h, "集計") },
  { id: "purchase-requests", title: "購買申請の分析", path: "/analytics/purchase-requests", steps: (h) => formAndResult(h, "集計") },
  { id: "purchases", title: "仕入の分析", path: "/analytics/purchases", steps: (h) => formAndResult(h, "集計") },
  { id: "quotes", title: "見積の分析", path: "/analytics/quotes", steps: (h) => formAndResult(h, "集計") },
  { id: "receipts", title: "入荷の分析", path: "/analytics/receipts", steps: (h) => formAndResult(h, "集計") },
  { id: "sales", title: "売上・粗利の分析", path: "/analytics/sales", steps: (h) => formAndResult(h, "集計") },
  { id: "shipments", title: "出荷の分析", path: "/analytics/shipments", steps: (h) => formAndResult(h, "集計") },
];
