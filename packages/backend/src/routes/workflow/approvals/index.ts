import { Hono } from "hono";
import * as v from "valibot";
import type { Env } from "../../../types/env";
import { ApprovalRequestSchema } from "./approvals.schema";
import { ApprovalService } from "./approvals.service";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { createDb } from "../../../platform/db/create-db";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { approvalRequestScreenPermission } from "./approval-permission";

import { successMessageResponseSchema } from "shared/validation/success-message";
import { createRequestScope } from "../../../platform/http/request-scope";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
const approvalsRouter = new Hono<{ Bindings: Env }>();

/**
 * マスタ・伝票共通：既存データの変更(UPDATE)・削除(DELETE)等の申請を一括で受け付けるエンドポイント
 */
approvalsRouter.post(
  "/request-update",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    summary: "承認申請(UPDATE/DELETE等)の一括受付",
    tags: ["approvals"],
    json: ApprovalRequestSchema,
    responses: {
      200: { description: "申請受付成功" },
      400: { description: "必須パラメータ不足、または登録されていない申請の種類(targetType)" },
    },
    // TSK-008 段階9: 申請の種類(本文の targetType・requestType)ごとに、申請者に要る画面の権限を確かめる
    permission: approvalRequestScreenPermission,
  }),
  async (c) => {
  try {
    const rawBody = await c.req.json();

    // Valibot による入力バリデーション
    const parseResult = v.safeParse(ApprovalRequestSchema, rawBody);
    if (!parseResult.success) {
      return respondValidationError(c, parseResult.issues);
    }

    const scope = createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB)));
    const result = await ApprovalService.handleRequestUpdate(scope, parseResult.output);

    return c.json(result.data, result.status);
  } catch (err) {
    return respondError(c, err, "承認申請の処理に失敗しました");
  }
});

export { approvalsRouter };
