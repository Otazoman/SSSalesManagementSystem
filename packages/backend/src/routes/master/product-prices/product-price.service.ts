import { ProductPriceRepository } from "./product-price.repository";
import {
  RegisterProductPriceInput,
  ItemPriceStatus,
} from "./product-price.schema";
import { withBom, buildCsvContent } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import { csvStatusErrorMessage, readCsvStatus } from "../../../platform/csv/csv-status";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { determineProductPriceInitialStatus } from "../../../workflow-engine/settings";
import { SortQuery } from "../../../platform/http/sort";
import { csvField } from "../../../platform/csv/csv-writer";
import { assertCsvQuantityColumn } from "../../../platform/quantity/quantity";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "master_prices";

// 単価の CSV の状態の列で受け付ける値(ItemPriceStatus と同じ3つ)
const PRODUCT_PRICE_CSV_STATUSES = ["active", "temporary", "suspended"] as const;

export class ProductPriceService {
  private repo: ProductPriceRepository;
  private scope: RequestScope;

  constructor(repo: ProductPriceRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // マスタ管理画面(パターンB)・CSVエクスポート共通の条件マッピング。
  // (計算モード専用のquantityはここでは扱わない。呼び出し側でquantity指定時は分岐する)
  private toMasterParams(query: {
    itemId?: string;
    priceType?: string;
    partnerId?: string; // customerId -> partnerId
    status?: string;
  }) {
    const itemId = query.itemId?.trim();
    const priceType = query.priceType?.trim();
    const partnerId = query.partnerId?.trim(); // customerId -> partnerId
    const statusParam = query.status?.trim();

    let status: ItemPriceStatus | undefined = undefined;
    if (
      statusParam === "temporary" ||
      statusParam === "active" ||
      statusParam === "suspended"
    ) {
      status = statusParam;
    }

    return { itemId, priceType, partnerId, statusParam: status };
  }

  async listPrices(
    query: {
      itemId?: string;
      priceType?: string;
      partnerId?: string; // customerId -> partnerId
      quantity?: string;
      status?: string;
    },
    sort?: SortQuery,
  ) {
    if (query.quantity !== undefined) {
      const quantityNum = Number(query.quantity || 0);
      return await this.repo.getPricesForCalculation({
        itemId: query.itemId?.trim(),
        priceType: query.priceType?.trim(),
        partnerId: query.partnerId?.trim(), // customerId -> partnerId
        quantityNum,
      });
    }

    return await this.repo.getPricesForMaster(this.toMasterParams(query), sort);
  }

  // マスタ管理画面(パターンB)専用のページネーション付き一覧。計算用(パターンA)は対象外。
  async listPricesPage(
    query: {
      itemId?: string;
      priceType?: string;
      partnerId?: string; // customerId -> partnerId
      status?: string;
    },
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const masterParams = this.toMasterParams(query);
    const [data, total] = await Promise.all([
      this.repo.getPricesForMasterPage(masterParams, params, sort),
      this.repo.countPricesForMaster(masterParams),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async registerPrice(input: RegisterProductPriceInput) {
    const opId = await this.scope.operatorId();
    const now = new Date();

    const partnerId = input.partnerId || null; // input.customerId -> input.partnerId
    const minQuantity = Number(input.minQuantity || 0);
    const unitPrice = Number(input.unitPrice || 0);
    const unitCode = input.unitCode || "PCS";

    const targetItem = await this.repo.findItemById(input.itemId);
    if (!targetItem) {
      throw new BadRequestError(`品目コード [${input.itemId}] は存在しません`);
    }
    if (targetItem.status !== "active") {
      throw new BadRequestError(
        `品目「${targetItem.name}」は取引停止または審査中です`,
      );
    }

    let existingRecord = null;
    if (input.id) {
      existingRecord = await this.repo.findPriceById(input.id);
    }
    if (!existingRecord) {
      existingRecord = await this.repo.findMatchingPrice(
        input.itemId,
        input.priceType,
        minQuantity,
        partnerId, // customerId -> partnerId
      );
    }

    // 承認機能展開: statusが明示指定されていればそれを優先(承認フローの仮ロック/申請時の
    // 最終ステータス指定に使う)。未指定の場合、新規登録は会社設定に応じてtemporary/activeを
    // 決定し(取引先・単位等と同じdetermineXxxInitialStatusパターン)、既存レコードの更新は
    // 現在のstatusを維持する(フィールド編集だけでstatusが意図せず変わらないようにする)。
    let targetStatus: ItemPriceStatus;
    if (input.status) {
      targetStatus = input.status as ItemPriceStatus;
    } else if (existingRecord) {
      targetStatus = existingRecord.status as ItemPriceStatus;
    } else {
      targetStatus = await determineProductPriceInitialStatus(
        this.scope.env.COMPANY_SETTINGS,
      );
    }

    if (existingRecord) {
      const oldSnapshot = { ...existingRecord };

      await this.repo.updatePrice(existingRecord.id, {
        minQuantity,
        unitPrice,
        unitCode,
        status: targetStatus,
        updatedBy: opId,
        updatedAt: now,
      });

      this.scope.recordAudit("UPDATE_PRODUCT_PRICE", RESOURCE_KEY, existingRecord.id, oldSnapshot, {
        id: existingRecord.id,
        itemId: input.itemId,
        priceType: input.priceType,
        partnerId, // customerId -> partnerId
        minQuantity,
        unitPrice,
        unitCode,
      });

      return {
        success: true,
        id: existingRecord.id,
        message:
          targetStatus === "active"
            ? "標準単価設定を更新しました"
            : "取引先特値を更新しました(承認待ち)",
      };
    }

    const newPriceId = `PRC-PARTNER-${input.itemId}-${partnerId || "STD"}-${input.priceType}-${minQuantity}-${Date.now()}`;
    await this.repo.insertPrice({
      id: newPriceId,
      itemId: input.itemId,
      priceType: input.priceType as "SALES" | "PURCHASE",
      partnerId, // customerId -> partnerId
      minQuantity,
      unitPrice,
      unitCode,
      status: targetStatus,
      validFrom: now,
      createdBy: opId,
      createdAt: now,
      updatedBy: opId,
      updatedAt: now,
    });

    this.scope.recordAudit("CREATE_PRODUCT_PRICE", RESOURCE_KEY, newPriceId, null, {
      id: newPriceId,
      itemId: input.itemId,
      priceType: input.priceType,
      partnerId, // customerId -> partnerId
      minQuantity,
      unitPrice,
      unitCode,
    });

    return {
      success: true,
      id: newPriceId,
      message:
        targetStatus === "active"
          ? "標準単価設定を新規登録しました"
          : "取引先特値を新規登録しました(承認待ち)",
    };
  }

  async deletePrice(id: string) {
    const oldSnapshot = await this.repo.findPriceById(id);
    if (!oldSnapshot) {
      throw new NotFoundError("削除対象の単価設定が存在しません");
    }
    if (oldSnapshot.status !== "suspended") {
      throw new BadRequestError(
        "削除拒否: 無効化状態の単価設定のみ物理削除できます",
      );
    }
    await this.repo.deletePrice(id);

    this.scope.recordAudit("DELETE_PRODUCT_PRICE", RESOURCE_KEY, id, oldSnapshot, null);

    return { success: true, message: "単価設定を削除しました" };
  }

  async exportCsv(
    query: {
      itemId?: string;
      priceType?: string;
      partnerId?: string; // customerId -> partnerId
      status?: string;
    },
  ) {
    const data = await this.repo.getPricesForMaster(this.toMasterParams(query));

    this.scope.recordAudit("EXPORT_PRODUCT_PRICES_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: data.length,
    });

    const headers = [
      "id",
      "itemId",
      "priceType",
      "partnerId", // customerId -> partnerId
      "minQuantity",
      "unitPrice",
      "unitCode",
      "status",
    ];
    const rows = data.map((x) =>
      [
        csvField(`${x.id}`),
        csvField(`${x.itemId}`),
        csvField(`${x.priceType}`),
        csvField(`${x.partnerId || ""}`), // x.customerId -> x.partnerId
        x.minQuantity,
        x.unitPrice,
        csvField(`${x.unitCode}`),
        csvField(`${x.status || "active"}`),
      ].join(","),
    );

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkRegisterCsv(file: File) {
    // TSK-023: 承認機能が有効な間は、CSV からは取り込まない(以前は仮登録で取り込んでいたが、伝票・在庫と同じく断る。
    // 画面も取込のボタンを押せなくしている。プロジェクト(BUG-097)と同じ)
    if ((await determineProductPriceInitialStatus(this.scope.env.COMPANY_SETTINGS)) === "temporary") {
      throw new BadRequestError("品目単価の承認機能が有効なため、CSV からは取り込めません。画面から1件ずつ登録して承認を申請してください");
    }
    const opId = await this.scope.operatorId();
    const now = new Date();

    const text = await file.text();
    const allRows = parseCsv(text);
    // TSK-015: 書き込みの前に数量の列(5列目)を全行確かめる
    assertCsvQuantityColumn(allRows, 4);
    // 状態の列も、書き込みの前に全行確かめる(不正な値はその行の誤り。BUG-039)。空欄は今までどおり
    // (取引先つきの単価は temporary、取引先なしの標準単価は active)
    const statusErrors: string[] = [];
    allRows.slice(1).forEach((cols, i) => {
      if (!cols[1] || !cols[2]) return;
      if (!readCsvStatus(cols[7], PRODUCT_PRICE_CSV_STATUSES)) {
        statusErrors.push(csvStatusErrorMessage(i + 2, PRODUCT_PRICE_CSV_STATUSES));
      }
    });
    if (statusErrors.length > 0) throw new BadRequestError(statusErrors.join("\n"));

    // TSK-016: 品目と既存の単価は、行ごとではなく最初にまとめて読む。書き込みは記録だけして、最後に1回の batch で書き込む
    // (D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const csvItemIds = allRows.slice(1).map((cols) => cols[1]).filter((id): id is string => !!id);
    const itemStatusCache = new Map<string, string>(
      (await this.repo.findItemsByIds(csvItemIds)).map((item) => [item.id, item.status || "NOT_FOUND"]),
    );
    // 同じ品目・種類・最小数量・取引先の単価(findMatchingPrice と同じ条件)。CSV の前の行で登録した単価も入れ、後の行では更新にする
    const priceKey = (itemId: string, priceType: string, minQuantity: number, partnerId: string | null) =>
      JSON.stringify([itemId, priceType, minQuantity, partnerId]);
    const priceIdByKey = new Map<string, string>();
    for (const price of await this.repo.findPricesByItemIds(csvItemIds)) {
      const key = priceKey(price.itemId, price.priceType, price.minQuantity, price.partnerId ?? null);
      if (!priceIdByKey.has(key)) priceIdByKey.set(key, price.id);
    }
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    let count = 0;
    let skipCount = 0;

    for (const cols of allRows.slice(1)) {
      const [
        id,
        itemId,
        priceType,
        partnerId, // customerId -> partnerId
        minQuantity,
        unitPrice,
        unitCode,
        status,
      ] = cols;

      if (!itemId || !priceType) continue;

      if ((itemStatusCache.get(itemId) ?? "NOT_FOUND") !== "active") {
        skipCount++;
        continue;
      }

      const targetPartner = partnerId || null; // customerId -> partnerId
      const targetQty = Number(minQuantity || 0);

      const parsedStatus: ItemPriceStatus = readCsvStatus(status, PRODUCT_PRICE_CSV_STATUSES)?.status ?? "temporary";
      const rowStatus: ItemPriceStatus =
        targetPartner === null ? "active" : parsedStatus;

      const matchKey = priceKey(itemId, priceType, targetQty, targetPartner);
      const existingPriceId = priceIdByKey.get(matchKey);

      if (existingPriceId) {
        await tx.repo.updatePrice(existingPriceId, {
          unitPrice: Number(unitPrice || 0),
          unitCode: unitCode || "PCS",
          status: rowStatus,
          updatedBy: opId,
          updatedAt: now,
        });
      } else {
        const finalId =
          id ||
          `PRC-PARTNER-${itemId}-${partnerId || "STD"}-${priceType}-${targetQty}-${Date.now()}`;

        priceIdByKey.set(matchKey, finalId);
        await tx.repo.insertPrice({
          id: finalId,
          itemId,
          priceType: priceType as "SALES" | "PURCHASE",
          partnerId: targetPartner, // customerId -> partnerId
          minQuantity: targetQty,
          unitPrice: Number(unitPrice || 0),
          unitCode: unitCode || "PCS",
          status: rowStatus,
          validFrom: now,
          createdBy: opId,
          createdAt: now,
          updatedBy: opId,
          updatedAt: now,
        });
      }
      count++;
    }
    await tx.commit();

    this.scope.recordAudit("BULK_IMPORT_PRODUCT_PRICES_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
      skippedCount: skipCount,
    });

    return {
      success: true,
      message: `CSVから ${count} 件のデータを同期しました`,
    };
  }
}
