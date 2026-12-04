import { journalPostingRulesRouter } from "../master/journal-posting-rules/index";
import { journalPostingEventsRouter } from "./journal-posting-events/index";
import { journalSourcesRouter } from "./journal-sources/index";
import { journalBatchesRouter } from "./journal-batches/index";
import { journalExportFormatRouter } from "./journal-export-format/index";
import { describeScreenPermissionMap, type ScreenPermissionRouterSpec } from "../../../test/support/screen-permission-map";

// TSK-008 段階6: 会計の書き込みの API が、対応表(docs/architecture/backend.md の「業務 API の権限」)どおりの画面の権限を確かめていることを固定する。
// 会計の画面はすべての操作を更新の権限で出し分けているため、仕訳の転記も update(2026-11-28 ユーザー確認済み)

const ROUTERS: ScreenPermissionRouterSpec[] = [
  {
    name: "/api/journal-posting-rules",
    router: journalPostingRulesRouter,
    resource: "accounting_journal_rules",
    routes: [["PUT", "/SALES_INVOICE_X", "update"]],
  },
  {
    name: "/api/journal-posting-events",
    router: journalPostingEventsRouter,
    resource: "accounting_journal",
    routes: [["POST", "/EV-X/retry", "update"]],
  },
  {
    name: "/api/journal-sources",
    router: journalSourcesRouter,
    resource: "accounting_journal",
    routes: [["POST", "/post", "update"]],
  },
  {
    name: "/api/journal-batches",
    router: journalBatchesRouter,
    resource: "accounting_journal_edit",
    routes: [["POST", "/JB-X/correct", "update"]],
  },
  {
    name: "/api/journal-export-format",
    router: journalExportFormatRouter,
    resource: "accounting_journal_export_format",
    routes: [["PUT", "/", "update"]],
  },
];

describeScreenPermissionMap("TSK-008 段階6: 会計の書き込みの API の画面の権限", ROUTERS);
