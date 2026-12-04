import { Hono } from "hono";
import * as v from "valibot";
import type { Env } from "../../types/env";
import { DocumentCompletionRepository } from "./document-completion.repository";
import { DocumentCompletionService } from "./document-completion.service";
import { PROGRESS_STAGE_KEYS } from "../progress/progress.schema";
import {
  documentCompletionGetResponseSchema,
  documentCompletionSetResponseSchema,
} from "shared/progress/document-completion";
import { respondError } from "../../platform/http/error-handler";
import { describeApiRoute } from "../../platform/openapi/describe-route";
import type { DynamicScreenPermission } from "../../platform/auth/screen-permission";
import type { ProgressStageKey } from "../progress/progress.schema";
import type { AppContext } from "../../platform/http/app-context";
import { createRequestScope } from "../../platform/http/request-scope";
import { createDb } from "../../platform/db/create-db";
import { resolveOperatorEmployeeNumber } from "../../platform/repository/fallback-operator";

const documentCompletionRouter = new Hono<{ Bindings: Env }>();

documentCompletionRouter.onError((err, c) => respondError(c, err));

const TAGS = ["document-completion"];
const StageSchema = v.picklist(PROGRESS_STAGE_KEYS);
const SetPayloadSchema = v.object({ forcedState: v.nullable(v.picklist(["COMPLETED", "IN_PROGRESS"])) });
const getService = (c: AppContext) =>
  new DocumentCompletionService(new DocumentCompletionRepository(c.env.DB), createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))));

/**
 * TSK-008 段階9: 工程 → その伝票の画面(constants/screens.ts の resource)。完了の手動設定は、各伝票の画面の更新の権限で確かめる
 * (画面の部品 DocumentCompletionControl も、その画面の更新の権限で出し分けている)
 */
export const COMPLETION_STAGE_SCREENS: Record<ProgressStageKey, string> = {
  quote: "sales_quotes",
  sales_order: "sales_orders",
  purchase_request: "purchase_requisitions",
  purchase_order: "purchase_orders",
  receipt_instruction: "inventory_receiving",
  item_receipt: "inventory_receiving",
  purchase_recognition: "purchase_receipts",
  shipment_instruction: "inventory_shipping",
  item_shipment: "inventory_shipping",
  sales_invoice: "sales_invoices",
  billing: "sales_billing",
  payment: "purchase_payment",
};

const completionScreenPermission: DynamicScreenPermission = {
  description: "パスの工程(stage)の伝票の画面の更新の権限(例: quote は見積管理の更新)",
  resolve: (c) => {
    const stage = v.safeParse(StageSchema, c.req.param("stage"));
    // 工程キーが不正な時は、処理側の入力の確認(400)に任せる
    if (!stage.success) return undefined;
    return { resource: COMPLETION_STAGE_SCREENS[stage.output], action: "update" };
  },
};

// 追加要望(2026-09-21): 進捗確認は閲覧専用にし、伝票の「完了/進行中」の手動設定は各伝票の画面から行う
documentCompletionRouter.get(
  "/:stage/:id",
  describeApiRoute({
    summary: "伝票の「完了/進行中」の手動設定を取得(forcedState=nullは自動判定)",
    tags: TAGS,
    responseSchema: documentCompletionGetResponseSchema,
    responses: {
      200: { description: "{stageKey, documentId, forcedState}", schema: documentCompletionGetResponseSchema },
      400: { description: "工程キー不正" },
    },
  }),
  async (c) => {
    const stage = v.safeParse(StageSchema, c.req.param("stage"));
    if (!stage.success) return c.json({ success: false, message: "工程キーが不正です" }, 400);
    return c.json(await getService(c).get(stage.output, c.req.param("id")));
  },
);

documentCompletionRouter.put(
  "/:stage/:id",
  describeApiRoute({
    summary: "伝票の「完了/進行中」を手動設定(forcedState=nullで解除して自動判定に戻す)",
    tags: TAGS,
    json: SetPayloadSchema,
    responseSchema: documentCompletionSetResponseSchema,
    responses: {
      200: { description: "保存成功", schema: documentCompletionSetResponseSchema },
      400: { description: "入力不正" },
      404: { description: "伝票が存在しない" },
    },
    permission: completionScreenPermission,
  }),
  async (c) => {
    const stage = v.safeParse(StageSchema, c.req.param("stage"));
    if (!stage.success) return c.json({ success: false, message: "工程キーが不正です" }, 400);
    const body = v.safeParse(SetPayloadSchema, await c.req.json().catch(() => null));
    if (!body.success) return c.json({ success: false, message: "forcedStateはCOMPLETED / IN_PROGRESS / null のいずれかを指定してください" }, 400);
    return c.json(await getService(c).set(stage.output, c.req.param("id"), body.output.forcedState));
  },
);

export { documentCompletionRouter };
