import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { JournalExportFormatService } from "./journal-export-format.service";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { JournalExportFormatSchema } from "./journal-export-format.schema";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { journalExportFormatResponseSchema } from "shared/admin/journal-export-format";
import { successMessageResponseSchema } from "shared/validation/success-message";
import type { AppContext } from "../../../platform/http/app-context";
import { createRequestScope } from "../../../platform/http/request-scope";
import { createDb } from "../../../platform/db/create-db";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";

const journalExportFormatRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(accounting_journal_export_format)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("accounting_journal_export_format");

journalExportFormatRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext): JournalExportFormatService => new JournalExportFormatService(createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))));

journalExportFormatRouter.get(
  "/",
  describeApiRoute({
    summary: "仕訳CSV出力フォーマット設定の取得(未設定時は既定値)",
    tags: ["journal-export-format"],
    responseSchema: journalExportFormatResponseSchema,
    responses: { 200: { description: "取得成功", schema: journalExportFormatResponseSchema } },
  }),
  async (c) => {
    const format = await getService(c).getFormat();
    return c.json(format);
  },
);

journalExportFormatRouter.put(
  "/",
  describeApiRoute({
    permission: permission.update,
    summary: "仕訳CSV出力フォーマット設定の保存",
    tags: ["journal-export-format"],
    json: JournalExportFormatSchema,
    responseSchema: successMessageResponseSchema,
    responses: {
      200: { description: "保存成功", schema: successMessageResponseSchema },
      400: { description: "入力内容に不備(列の過不足・重複等)" },
    },
  }),
  async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    if (!rawBody) {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }
    const parsed = v.safeParse(JournalExportFormatSchema, rawBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const result = await getService(c).updateFormat(parsed.output);
    return c.json(result);
  },
);

export { journalExportFormatRouter };
