import type { ItemCategoriesRepository, ItemCategoryRow } from "./item-categories.repository";
import type { RequestScope } from "../../../platform/http/request-scope";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type {
  CreateItemCategoryInput,
  UpdateItemCategoryInput,
} from "shared/analytics/item-categories";
import {
  buildAssignmentsCsv,
  buildCategoriesCsv,
  missingHeaderMessage,
  parseAssignmentsCsv,
  parseCategoriesCsv,
} from "./item-categories.csv";
import { assertCsvRowLimit, LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";

const RESOURCE_KEY = "analytics_item_categories";

/** service が使うリポジトリの形(テストでは偽物を渡せる) */
export type ItemCategoriesServiceRepository = ItemCategoriesRepository;

/** 分類の API・CSV の処理(分析専用の分類。承認の対象にしない) */
export class ItemCategoriesService {
  constructor(
    private readonly repo: ItemCategoriesServiceRepository,
    private readonly scope: RequestScope,
  ) {}

  async listCategories(includeInactive: boolean) {
    return await this.repo.listCategories(includeInactive);
  }

  async createCategory(input: CreateItemCategoryInput) {
    const opId = await this.scope.operatorId();
    const existing = await this.repo.findCategoryByCode(input.code);
    if (existing) throw new BadRequestError("この分類コードは既に登録されています");
    const row: ItemCategoryRow = {
      code: input.code,
      name: input.name,
      sortOrder: input.sortOrder,
      isActive: input.isActive,
      memo: input.memo?.trim() || null,
    };
    await this.repo.insertCategory(row, opId, new Date());
    this.scope.recordAudit("CREATE_ITEM_CATEGORY", RESOURCE_KEY, input.code, null, row);
  }

  async updateCategory(code: string, input: UpdateItemCategoryInput) {
    const opId = await this.scope.operatorId();
    const old = await this.repo.findCategoryByCode(code);
    if (!old) throw new NotFoundError("対象の分類が見つかりません");
    const row = { name: input.name, sortOrder: input.sortOrder, isActive: input.isActive, memo: input.memo?.trim() || null };
    await this.repo.updateCategory(code, row, opId, new Date());
    this.scope.recordAudit("UPDATE_ITEM_CATEGORY", RESOURCE_KEY, code, old, { code, ...row });
  }

  async deleteCategory(code: string) {
    const old = await this.repo.findCategoryByCode(code);
    if (!old) throw new NotFoundError("削除対象の分類が見つかりません");
    const assigned = (await this.repo.findItemsOfCategory(code)).length;
    await this.repo.deleteCategory(code);
    this.scope.recordAudit("DELETE_ITEM_CATEGORY", RESOURCE_KEY, code, { ...old, itemCount: assigned }, null);
  }

  async getItems(code: string) {
    const category = await this.repo.findCategoryByCode(code);
    if (!category) throw new NotFoundError("対象の分類が見つかりません");
    const items = await this.repo.findItemsOfCategory(code);
    return { code, name: category.name, items };
  }

  /** 分類の紐づけを、渡された品目の一覧で置き換える(同じ batch で書く)。存在しない品目があれば何も書かない */
  async replaceItems(code: string, itemIds: string[]): Promise<number> {
    const opId = await this.scope.operatorId();
    const category = await this.repo.findCategoryByCode(code);
    if (!category) throw new NotFoundError("対象の分類が見つかりません");

    const unique = [...new Set(itemIds)];
    const existing = await this.repo.findExistingItemIds(unique);
    const missing = unique.filter((id) => !existing.has(id));
    if (missing.length > 0) {
      throw new BadRequestError(`品目マスタに無い品目コードがあります: ${missing.slice(0, 20).join(", ")}${missing.length > 20 ? " など" : ""}`);
    }

    const now = new Date();
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.deleteAssignments(code);
    await tx.repo.insertAssignments(code, unique, opId, now);
    await tx.commit();

    this.scope.recordAudit("REPLACE_ITEM_CATEGORY_ITEMS", RESOURCE_KEY, code, null, { count: unique.length });
    return unique.length;
  }

  async exportCategoriesCsv(): Promise<string> {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rows = assertCsvRowLimit(await this.repo.listCategories(true, LIST_CSV_FETCH_LIMIT));
    return buildCategoriesCsv(rows);
  }

  async exportAssignmentsCsv(): Promise<string> {
    // PERF-14: 上限(10,000 行)を超えたら 400
    return buildAssignmentsCsv(assertCsvRowLimit(await this.repo.findAllAssignments(LIST_CSV_FETCH_LIMIT)));
  }

  private async readCsvText(): Promise<string> {
    const formData = await this.scope.readFormData();
    const file = formData.get("file") as File | null;
    if (!file) throw new BadRequestError("ファイルがありません");
    return await file.text();
  }

  /** 分類の CSV の取込(分類コードで登録・更新)。1行でも誤りがあれば何も書かない */
  async importCategoriesCsv(): Promise<number> {
    const opId = await this.scope.operatorId();
    const parsed = parseCategoriesCsv(await this.readCsvText());
    if ("missing" in parsed) {
      const message = missingHeaderMessage(parsed.missing);
      throw new BadRequestError(message ?? "CSVの形式が正しくありません");
    }
    if (parsed.errors.length > 0) throw new BadRequestError(parsed.errors.join("\n"));
    if (parsed.rows.length === 0) return 0;

    const existing = await this.repo.findCategoriesByCodes(parsed.rows.map((r) => r.code));
    const now = new Date();
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const row of parsed.rows) {
      const old = existing.get(row.code);
      if (old) {
        await tx.repo.updateCategory(
          row.code,
          {
            name: row.name,
            sortOrder: row.sortOrder ?? old.sortOrder,
            isActive: row.isActive ?? old.isActive,
            memo: row.memo !== undefined ? row.memo : old.memo,
          },
          opId,
          now,
        );
      } else {
        await tx.repo.insertCategory(
          {
            code: row.code,
            name: row.name,
            sortOrder: row.sortOrder ?? 0,
            isActive: row.isActive ?? true,
            memo: row.memo ?? null,
          },
          opId,
          now,
        );
      }
    }
    await tx.commit();

    this.scope.recordAudit("IMPORT_ITEM_CATEGORIES_CSV", RESOURCE_KEY, `BULK_${parsed.rows.length}`, null, { count: parsed.rows.length });
    return parsed.rows.length;
  }

  /**
   * 分類と品目の紐づけの CSV の取込。CSV に出てきた分類ごとに、紐づけを CSV の行で置き換える(CSV に無い分類は触らない)。
   * 分類コード・品目コードが無いものは行ごとの誤りにし、1件でも誤りがあれば何も書かない。
   */
  async importAssignmentsCsv(): Promise<{ categories: number; assignments: number }> {
    const opId = await this.scope.operatorId();
    const parsed = parseAssignmentsCsv(await this.readCsvText());
    if ("missing" in parsed) {
      const message = missingHeaderMessage(parsed.missing);
      throw new BadRequestError(message ?? "CSVの形式が正しくありません");
    }
    const errors = [...parsed.errors];

    const categoryCodes = [...new Set(parsed.rows.map((r) => r.categoryCode))];
    const categories = await this.repo.findCategoriesByCodes(categoryCodes);
    const itemIds = [...new Set(parsed.rows.map((r) => r.itemId))];
    const existingItems = await this.repo.findExistingItemIds(itemIds);

    const byCategory = new Map<string, Set<string>>();
    for (const row of parsed.rows) {
      if (!categories.has(row.categoryCode)) {
        errors.push(`${row.rowNo}行目: 分類コード「${row.categoryCode}」が見つかりません(先に分類を登録してください)`);
        continue;
      }
      if (!existingItems.has(row.itemId)) {
        errors.push(`${row.rowNo}行目: 品目コード「${row.itemId}」が品目マスタにありません`);
        continue;
      }
      const set = byCategory.get(row.categoryCode) ?? new Set<string>();
      set.add(row.itemId);
      byCategory.set(row.categoryCode, set);
    }
    if (errors.length > 0) throw new BadRequestError(errors.join("\n"));
    if (byCategory.size === 0) return { categories: 0, assignments: 0 };

    const now = new Date();
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    let assignments = 0;
    for (const [code, set] of byCategory) {
      await tx.repo.deleteAssignments(code);
      await tx.repo.insertAssignments(code, [...set], opId, now);
      assignments += set.size;
    }
    await tx.commit();

    this.scope.recordAudit("IMPORT_ITEM_CATEGORY_ITEMS_CSV", RESOURCE_KEY, `BULK_${assignments}`, null, {
      categories: byCategory.size,
      assignments,
    });
    return { categories: byCategory.size, assignments };
  }
}
