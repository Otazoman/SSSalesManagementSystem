import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import { Env } from "../../../types/env";
import { JournalPostingRulesService } from "./journal-posting-rules.service";
import {
  JournalEventTypeSchema,
  UpdateJournalPostingRuleSchema,
  journalPostingRuleListResponseSchema,
} from "./journal-posting-rules.schema";
import { validationHook, respondError } from "../../../platform/http/error-handler";
import * as v from "valibot";
import {
  describeListRoute,
  describeMutationRoute,
} from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createRequestScope } from "../../../platform/http/request-scope";
import { JournalPostingRulesRepository } from "./journal-posting-rules.repository";
import type { AppContext } from "../../../platform/http/app-context";
import { successMessageResponseSchema } from "shared/validation/success-message";

const journalPostingRulesRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(accounting_journal_rules)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("accounting_journal_rules");

journalPostingRulesRouter.onError((err, c) => respondError(c, err));

// 1リクエストごとに1回だけ組み立てる: リクエストの入れ物(scope)・リポジトリ・service(段階D で units と同じ形に統一)
function getService(c: AppContext): JournalPostingRulesService {
  const repo = new JournalPostingRulesRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  return new JournalPostingRulesService(repo, scope);
}

// ==========================================
// 一覧取得: 固定4イベント種別(PREPAYMENT/PURCHASE/ADVANCE_RECEIPT/SALES)を必ず4件返す
// ==========================================
journalPostingRulesRouter.get(
  "/",
  describeListRoute({
    summary: "仕訳ルールマスタ一覧取得(固定4件)",
    tags: ["journal-posting-rules"],
    itemDescription: "仕訳ルール(会計事象ごとの勘定科目設定)",
    responseSchema: journalPostingRuleListResponseSchema,
  }),
  async (c) => {
    const result = await getService(c).getAll();
    return c.json(result);
  },
);

// ==========================================
// 更新: eventTypeが固定PKのため新規作成・削除は提供しない(常にこの4行のみ)
// ==========================================
journalPostingRulesRouter.put(
  "/:eventType",
  describeMutationRoute({
    permission: permission.update,
    summary: "仕訳ルールマスタ更新",
    tags: ["journal-posting-rules"],
    json: UpdateJournalPostingRuleSchema,
    successDescription: "更新成功",
    successSchema: successMessageResponseSchema,
  }),
  vValidator("json", UpdateJournalPostingRuleSchema, validationHook()),
  async (c) => {
    const parsedEventType = v.safeParse(JournalEventTypeSchema, c.req.param("eventType"));
    if (!parsedEventType.success) {
      return c.json(
        { success: false, message: "eventTypeが正しくありません(仕訳ルールの会計事象のいずれかを指定してください)" },
        400,
      );
    }
    const input = c.req.valid("json");
    const result = await getService(c).update(parsedEventType.output, input);
    return c.json(result);
  },
);

export { journalPostingRulesRouter };
