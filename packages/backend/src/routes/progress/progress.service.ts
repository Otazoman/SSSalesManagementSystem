import { ProgressRepository, ProgressRoot } from "./progress.repository";
import { BadRequestError } from "../../platform/http/http-error";
import type { ProgressRow, ProgressQuery, StageOwnersPayload, CaseAssignmentPayload } from "./progress.schema";
import { splitDeptRole, type ProgressCase } from "./progress-case-model";
import { buildProgressCases } from "./progress-case-builder";
import { decorateProgressCases } from "./progress-row-decorator";
import { buildProgressCsv } from "./progress-csv";
import { listCsvTooManyRowsMessage } from "../../platform/csv/csv-writer";
import type { RequestScope } from "../../platform/http/request-scope";

const DEFAULT_PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 50;
// 進行中/完了の絞り込みは完了判定が必要なため、起点をこの件数ずつ走査して組み立てる。
// 1リクエストで走査する上限(D1の読み取り節約)を超えたらnextOffsetを返して続きを読み込ませる
const SCAN_BATCH_SIZE = 30;
const MAX_SCAN = 300;
// CSVエクスポートの上限(走査する起点の件数)
const CSV_MAX_SCAN = 2000;
const CSV_MAX_ROWS = 1000;

// Item12-1/12-3: 見積→受注→購買申請→発注→入荷→入庫→仕入→出荷→出庫→売上→請求→支払を
// 案件(1行)単位で横断表示するためのサービス。読み取り専用。
// 受注を軸に、受注明細に紐づく購買申請(受注紐付け)以降の購買側も同じ行に載せる。
// 受注に紐づかない購買は購買申請/発注を起点とする単独行にする
// 伝票の手動設定(COMPLETED/IN_PROGRESS)があればそれを完了状態とし、無ければ自動判定のまま
export class ProgressService {
  private repo: ProgressRepository;

  constructor(
    repo: ProgressRepository,
    private readonly scope: RequestScope,
  ) {
    this.repo = repo;
  }

  private parsePageSize(query: ProgressQuery) {
    return Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number.parseInt(query.pageSize ?? String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE),
    );
  }

  // state=all: 従来どおりのページング(総件数あり)。
  // state=in_progress(既定)/completed: 起点を日付降順に走査し、案件を組み立てて完了判定した結果で絞り込む。
  //  総件数は求められないためtotal=null。続きがある場合はnextOffset(次の走査開始位置)を返す
  async getProgress(query: ProgressQuery) {
    const pageSize = this.parsePageSize(query);
    const state = query.state ?? "in_progress";

    if (state === "all") {
      const page = Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1);
      const [roots, total] = await Promise.all([
        this.repo.findRoots(query, pageSize, (page - 1) * pageSize),
        this.repo.countRoots(query),
      ]);
      if (roots.length === 0) return { items: [], total, page, pageSize, nextOffset: null };
      return { items: await this.buildRows(roots), total, page, pageSize, nextOffset: null };
    }

    const offset = Math.max(0, Number.parseInt(query.offset ?? "0", 10) || 0);
    const { items, nextOffset } = await this.scanRows(query, state, offset, pageSize, MAX_SCAN);
    return { items, total: null, page: 1, pageSize, nextOffset };
  }

  private async scanRows(
    query: ProgressQuery,
    state: "in_progress" | "completed" | "all",
    startOffset: number,
    limit: number,
    maxScan: number,
  ): Promise<{ items: ProgressRow[]; nextOffset: number | null }> {
    // PERF-11: 走査の各回では、完了の判定に必要な分(案件の伝票と完了の状態)だけを組み立てる。
    // 名前・承認の状況・担当の解決は、最後に返す行にだけ1回行う(以前は走査の回ごとに全ての行で行っていた)
    const selected: ProgressCase[] = [];
    const finish = async (nextOffset: number | null) => ({
      items: await decorateProgressCases(this.repo, selected),
      nextOffset,
    });
    let offset = startOffset;
    while (offset - startOffset < maxScan) {
      const batchSize = Math.min(SCAN_BATCH_SIZE, startOffset + maxScan - offset);
      const roots = await this.repo.findRoots(query, batchSize, offset);
      if (roots.length === 0) return finish(null);
      const cases = await buildProgressCases(this.repo, roots);
      for (let i = 0; i < cases.length; i++) {
        const progressCase = cases[i];
        if (state !== "all" && (state === "completed") !== (progressCase.caseState === "COMPLETED")) continue;
        selected.push(progressCase);
        if (selected.length >= limit) {
          const consumed = offset + i + 1;
          const isEnd = i === cases.length - 1 && roots.length < batchSize;
          return finish(isEnd ? null : consumed);
        }
      }
      offset += roots.length;
      if (roots.length < batchSize) return finish(null);
    }
    return finish(offset);
  }

  // 1ページ分の起点を、完了の判定まで組み立ててから表示用に仕上げる(state=all のページング用)
  private async buildRows(roots: ProgressRoot[]): Promise<ProgressRow[]> {
    return decorateProgressCases(this.repo, await buildProgressCases(this.repo, roots));
  }

  // 追加要望M-2-c: 検索結果のCSVエクスポート(インポートは提供しない)
  async exportCsv(query: ProgressQuery) {
    const state = query.state ?? "in_progress";
    // PERF-14: 上限+1行まで集める(上限ちょうどの行数は超過にしないため)
    const { items, nextOffset } = await this.scanRows(query, state, 0, CSV_MAX_ROWS + 1, CSV_MAX_SCAN);
    // PERF-14: 行数が上限を超えた時、または走査の上限(CSV_MAX_SCAN)で止まり未走査の起点が残る時は、
    // 途中まで(切り捨て)のCSVを返さず 400 にする。nextOffset は走査の上限で止まった時だけ非nullになるが、
    // 上限ちょうどで起点が尽きた時も非nullになるため、その位置に起点が1件でもあるかを確かめる
    const truncated =
      items.length > CSV_MAX_ROWS ||
      (nextOffset !== null && (await this.repo.findRoots(query, 1, nextOffset)).length > 0);
    if (truncated) {
      throw new BadRequestError(listCsvTooManyRowsMessage(CSV_MAX_ROWS));
    }
    this.scope.recordAudit("EXPORT_PROGRESS_CSV", "progress_overview", "ALL_RECORDS", null, { recordCount: items.length });
    return buildProgressCsv(items);
  }


  // ---- 担当設定(Item12-2/12-4) ----
  // CSVの部署コード⇔内部IDの変換(担当設定は内部IDで保存するが、CSVは部署コードで指定・出力する)
  resolveDepartmentSurrogateId(codeOrSurrogate: string) {
    return this.repo.resolveDepartmentSurrogateId(codeOrSurrogate, new Date());
  }

  getDepartmentCodes(surrogateIds: string[]) {
    return this.repo.findDepartmentCodes(surrogateIds);
  }

  async getStageOwners() {
    const owners = await this.repo.findStageOwners();
    const deptRoles = owners.filter((o) => o.assigneeType === "DEPT_ROLE").map((o) => splitDeptRole(o.assigneeRef));
    const [userNames, roleNames, deptNames] = await Promise.all([
      this.repo.findUserNamesByEmployeeNumber(owners.filter((o) => o.assigneeType === "USER").map((o) => o.assigneeRef)),
      this.repo.findRoleNames([
        ...owners.filter((o) => o.assigneeType === "ROLE").map((o) => o.assigneeRef),
        ...deptRoles.map((d) => d.roleId),
      ]),
      this.repo.findDepartmentNames(deptRoles.map((d) => d.deptId)),
    ]);
    return owners.map((o) => {
      let assigneeName: string;
      if (o.assigneeType === "USER") {
        assigneeName = userNames.get(o.assigneeRef) ?? o.assigneeRef;
      } else if (o.assigneeType === "DEPT_ROLE") {
        const { deptId, roleId } = splitDeptRole(o.assigneeRef);
        assigneeName = `${deptNames.get(deptId) ?? deptId} / ${roleNames.get(roleId) ?? roleId}`;
      } else {
        assigneeName = roleNames.get(o.assigneeRef) ?? o.assigneeRef;
      }
      return { stageKey: o.stageKey, assigneeType: o.assigneeType, assigneeRef: o.assigneeRef, assigneeName };
    });
  }

  // 工程ごとの既定担当を一括保存する(payloadに無い工程は未設定になる)
  async saveStageOwners(payload: StageOwnersPayload) {
    const stageKeys = payload.owners.map((o) => o.stageKey);
    if (new Set(stageKeys).size !== stageKeys.length) {
      throw new BadRequestError("同じ工程を複数回指定することはできません");
    }
    for (const owner of payload.owners) {
      if (owner.assigneeType === "DEPT_ROLE") {
        const { deptId, roleId } = splitDeptRole(owner.assigneeRef);
        if (!deptId || !roleId) {
          throw new BadRequestError("部署+ロールは「部署ID:ロールID」の形式で指定してください");
        }
        if (!(await this.repo.departmentExists(deptId))) {
          throw new BadRequestError(`部署が見つかりません: ${deptId}`);
        }
        if (!(await this.repo.roleExists(roleId))) {
          throw new BadRequestError(`ロールが見つかりません: ${roleId}`);
        }
        continue;
      }
      const exists =
        owner.assigneeType === "USER"
          ? await this.repo.userExists(owner.assigneeRef)
          : await this.repo.roleExists(owner.assigneeRef);
      if (!exists) {
        throw new BadRequestError(
          `${owner.assigneeType === "USER" ? "ユーザー" : "ロール"}が見つかりません: ${owner.assigneeRef}`,
        );
      }
    }
    const before = await this.repo.findStageOwners();
    await this.repo.replaceStageOwners(payload.owners, await this.scope.operatorId());
    this.scope.recordAudit("UPDATE_PROGRESS_STAGE_OWNERS", "admin_progress_stage_owners", "GLOBAL_CONFIG", before, payload);
    return { success: true };
  }

  // 案件×工程の個別割当(employeeNumberがnullなら解除)
  async saveCaseAssignment(payload: CaseAssignmentPayload) {
    if (payload.employeeNumber === null) {
      await this.repo.deleteCaseAssignment(payload);
    } else {
      if (!(await this.repo.userExists(payload.employeeNumber))) {
        throw new BadRequestError(`ユーザーが見つかりません: ${payload.employeeNumber}`);
      }
      await this.repo.upsertCaseAssignment(
        { ...payload, employeeNumber: payload.employeeNumber },
        await this.scope.operatorId(),
      );
    }
    this.scope.recordAudit("UPDATE_PROGRESS_CASE_ASSIGNMENT", "progress_overview", `${payload.rootKind}:${payload.rootId}`, null, payload);
    return { success: true };
  }
}
