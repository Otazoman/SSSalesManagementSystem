import { Hono } from "hono";
import { Env } from "../../../types/env";
import { JournalPostingEventsService } from "./journal-posting-events.service";
import { respondError } from "../../../platform/http/error-handler";
import { describeListRoute, describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { journalPostingEventListResponseSchema, journalPostingRetryResponseSchema } from "shared/admin/journal-posting-events";
import type { AppContext } from "../../../platform/http/app-context";
import { createRequestScope } from "../../../platform/http/request-scope";
import { createDb } from "../../../platform/db/create-db";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";

const journalPostingEventsRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(accounting_journal)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("accounting_journal");

journalPostingEventsRouter.onError((err, c) => respondError(c, err));

function getService(c: AppContext): JournalPostingEventsService {
  return new JournalPostingEventsService(createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))));
}

// ==========================================
// 一覧取得: 直近200件(仕訳データ出力画面の「未転記/転記済み一覧」)
// ==========================================
journalPostingEventsRouter.get(
  "/",
  describeListRoute({
    summary: "仕訳起票イベント一覧取得(直近200件)",
    tags: ["journal-posting-events"],
    itemDescription: "仕訳起票イベント(outbox)",
    responseSchema: journalPostingEventListResponseSchema,
  }),
  async (c) => {
    const query = c.req.query();
    const result = await getService(c).list({ sortBy: query.sortBy, sortOrder: query.sortOrder });
    return c.json(result);
  },
);

// ==========================================
// 再転記: 失敗(FAILED)した起票イベントを、人が明示的に再試行する唯一の経路
// (ユーザー確認済み: 自動再試行のバッチ処理は行わない)
// ==========================================
journalPostingEventsRouter.post(
  "/:id/retry",
  describeApiRoute({
    permission: permission.update,
    summary: "仕訳の再転記(人による明示的な再試行)",
    tags: ["journal-posting-events"],
    responseSchema: journalPostingRetryResponseSchema,
    responses: {
      200: { description: "再転記の結果(成功/失敗いずれもレスポンス自体は200)", schema: journalPostingRetryResponseSchema },
      400: { description: "既に転記済み" },
      404: { description: "対象の起票イベントが見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const result = await getService(c).retry(id);
    return c.json(result);
  },
);

export { journalPostingEventsRouter };
