import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { JournalExportRepository } from "./journal-export.repository";
import { JournalExportService } from "./journal-export.service";
import { JournalExportFormatService } from "../journal-export-format/journal-export-format.service";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { describeCsvDownloadRoute } from "../../../platform/openapi/describe-route";
import { JournalExportQuerySchema } from "./journal-export.schema";
import { todayJst } from "shared/date/jst-date";
import type { AppContext } from "../../../platform/http/app-context";
import { createRequestScope } from "../../../platform/http/request-scope";
import { createDb } from "../../../platform/db/create-db";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";

const journalExportRouter = new Hono<{ Bindings: Env }>();

journalExportRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext): JournalExportService =>
  new JournalExportService(new JournalExportRepository(c.env.DB, c.env.DB_JOURNAL), createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))));

// ==========================================
// Item11-1: 仕訳データCSV出力(検索条件を指定して該当する全仕訳を出力)
// ==========================================
journalExportRouter.get(
  "/csv-download",
  describeCsvDownloadRoute({ summary: "仕訳データCSV出力(汎用フォーマット)", tags: ["journal-export"] }),
  async (c) => {
    const queryParams = c.req.query();
    const parsed = v.safeParse(JournalExportQuerySchema, queryParams);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const format = await new JournalExportFormatService(createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB)))).getFormat();
    const csvContent = await getService(c).exportCsv(parsed.output, format);
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="journal_export_${todayJst()}.csv"`,
    });
  },
);

export { journalExportRouter };
