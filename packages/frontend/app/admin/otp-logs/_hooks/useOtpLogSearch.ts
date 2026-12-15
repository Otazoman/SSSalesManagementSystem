import { useState } from "react";
import useSWR from "swr";
import { OtpDownloadLogRecord, WarehouseLookup } from "../_types";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

const NO_WAREHOUSES: WarehouseLookup[] = [];
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";

interface OtpLogSearchBody {
  startDate: string;
  endDate: string;
  email: string;
  partnerId: string;
  subject: string;
  documentType: string;
  warehouseId: string;
}

export function useOtpLogSearch() {

  // 検索条件フォームState
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [email, setEmail] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [subject, setSubject] = useState("");
  const [documentType, setDocumentType] = useState("");
  const [warehouseId, setWarehouseId] = useState("");

  // 倉庫はリストボックス選択式にするため、マスタから一覧を取得する
  // (過去のOTPログが停止/廃止済みの倉庫を参照している場合にも検索できるよう全件取得)
  // 倉庫の一覧(MASTER: 5分キャッシュ)。取引先は全件を読まず、検索欄の候補検索で選ぶ(PERF-13)
  const {
    data: warehouseData,
    error: warehousesError,
    mutate: mutateWarehouses,
  } = useSWR<WarehouseLookup[]>(
    "/api/warehouses?status=all",
    (key: string) => swrFetcher(key) as Promise<WarehouseLookup[]>,
    masterSwrOptions("倉庫マスタ"),
  );
  const warehouses = warehouseData ?? NO_WAREHOUSES;
  // 選択肢のマスタが読めなかった時に、画面上部へ通知するための一覧
  const masterLoadFailures = useMasterLoadErrors([
    { label: "倉庫マスタ", error: warehousesError, retry: mutateWarehouses },
  ]);

  const {
    items: logs,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    loading,
    refetch,
    reset,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
  } = usePaginatedList<OtpDownloadLogRecord, OtpLogSearchBody>(
    "/api/otp-logs/search",
    {
      method: "POST",
      autoFetch: false, // 画面を開いた直後には検索しない（明示的な検索ボタン押下時のみ）
      body: { startDate, endDate, email, partnerId, subject, documentType, warehouseId },
    },
  );

  const handleSearch = (e?: React.SyntheticEvent) => {
    if (e) e.preventDefault();
    void refetch();
  };

  const handleClearFields = () => {
    setStartDate("");
    setEndDate("");
    setEmail("");
    setPartnerId("");
    setSubject("");
    setDocumentType("");
    setWarehouseId("");
    reset();
  };

  // PERF-14: CSV のエラー(件数超過などのサーバーの案内文)を画面に出す
  const [csvError, setCsvError] = useState("");
  const { download: downloadCsv, downloading: csvDownloading } = useCsvDownload({
    fileNamePrefix: "otp_download_log",
    onError: setCsvError,
  });
  const handleDownloadCsvFile = async () => {
    // 0件の時は画面のボタンが押せない(BUG-037: 念のための確認のため、alert は出さない)
    if (total === 0) return;
    setCsvError("");
    const params = new URLSearchParams({
      startDate,
      endDate,
      email,
      partnerId,
      subject,
      documentType,
      warehouseId,
    });
    await downloadCsv(`/api/otp-logs/csv-download?${params.toString()}`);
  };

  return {
    logs,
    loading,
    masterLoadFailures,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    email,
    setEmail,
    partnerId,
    setPartnerId,
    subject,
    setSubject,
    documentType,
    setDocumentType,
    warehouseId,
    setWarehouseId,
    warehouses,
    handleSearch,
    handleClearFields,
    handleDownloadCsvFile,
    csvDownloading,
    csvError,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
  };
}
