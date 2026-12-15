"use client";

// マスタ(品目・取引先など)を「入力して探し、候補から選ぶ」欄(PERF-13)。
// 全件を native の <select> に読み込まないため、入力した文字で backend に候補を探しに行く(候補は最大20件)。
// 選んだ行は onChange(row) で返す。選択中の値の名前は、row が無い時は by-ids で読んで出す。
// 必須(required)は「選んだ値」で判定する: 文字を入力しただけで候補から選んでいない時は、入力欄を無効にして「候補から選んでください」を出す。
// 入力中の文字は、欄から出る(blur)・Escape で元の選択中の名前に戻す(選んだ値は、選ぶ・クリアの時だけ変わる)。
// 色は CLAUDE.md の決まり(入力欄は bg-white text-slate-900、文字は text-slate-700 以上)に従う。
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useDebouncedValue } from "../hooks/use-debounced-value";
import { useMasterRowById, useMasterSearch } from "../hooks/use-master-search";

/** 必須で、候補から選んでいない時に出す文言(入力欄の validity に入れる) */
export const MASTER_SEARCH_REQUIRED_MESSAGE = "候補から選んでください";
/** 候補の表示件数(検索の page 1・limit と同じ) */
export const MASTER_SEARCH_LIMIT = 20;
/** 入力が止まってから候補を探すまでの時間(ミリ秒) */
export const MASTER_SEARCH_DEBOUNCE_MS = 300;

export interface MasterSearchSelectProps<Row> {
  /** input の id(label の htmlFor と合わせる) */
  id?: string;
  /** label が無い時の、入力欄の名前 */
  ariaLabel?: string;
  /** 選択中の id。未選択は "" */
  value: string;
  /** 選択中の行(分かっている時だけ。無い時は byIdsBaseUrl で名前を読む) */
  selected?: Row | null;
  /** 選ぶ・解除した時に呼ぶ。解除は null */
  onChange: (row: Row | null) => void;
  /** キーワードから候補の一覧の URL を作る(件数は MASTER_SEARCH_LIMIT 以下) */
  searchUrl: (keyword: string) => string;
  /**
   * 行を id で読む by-ids の URL(例: "/api/products/by-ids")。選択中の値の名前を出す時に使う。
   * 同じ tick の複数の欄の読みは1回の by-ids にまとめ、読んだ行はキャッシュする(master-row-batch.ts)
   */
  byIdsBaseUrl: string;
  /** 行の id(値として保存する値) */
  getId: (row: Row) => string;
  /** 行の表示名。省略時は「id 名前」(行に name があれば) */
  getLabel?: (row: Row) => string;
  /** 候補に出すかどうか(省略時は全部)。出さない行も、選択中なら名前は表示する */
  isCandidate?: (row: Row) => boolean;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  /** 選択を解除するボタンを出すか(省略時は true) */
  clearable?: boolean;
  className?: string;
}

function defaultLabel<Row>(row: Row, getId: (row: Row) => string): string {
  const name = (row as { name?: unknown }).name;
  return [getId(row), typeof name === "string" ? name : ""].filter((s) => s !== "").join(" ");
}

export function MasterSearchSelect<Row>({
  id,
  ariaLabel,
  value,
  selected,
  onChange,
  searchUrl,
  byIdsBaseUrl,
  getId,
  getLabel,
  isCandidate,
  placeholder = "コード・名前で検索",
  disabled = false,
  required = false,
  clearable = true,
  className = "",
}: MasterSearchSelectProps<Row>) {
  const reactId = useId();
  const listboxId = `${reactId}-listbox`;
  const optionId = (index: number) => `${reactId}-option-${index}`;
  const inputRef = useRef<HTMLInputElement>(null);

  // query: 入力中の文字(null の時は選択中の名前を表示する)
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  // 直前に選んだ行(親が selected を渡さなくても、選んだ直後に名前を出すため)
  const [picked, setPicked] = useState<Row | null>(null);

  const label = (row: Row) => (getLabel ? getLabel(row) : defaultLabel(row, getId));

  // 入力中の文字(前後の空白を除く)。選んだ・クリアした・欄から出た時は空になる
  const typedText = (query ?? "").trim();
  // 必須の判定: 値が無い、または文字を入力したまま選んでいない時は無効(文字があっても値は無いため)
  const requiredMessage = required && !disabled && (value === "" || typedText !== "") ? MASTER_SEARCH_REQUIRED_MESSAGE : "";
  useEffect(() => {
    inputRef.current?.setCustomValidity(requiredMessage);
  }, [requiredMessage]);

  // 選択中の行: selected が今の value と一致すればそれを使う。違う・無い時は by-ids で読む
  const selectedMatches = selected != null && value !== "" && getId(selected) === value;
  const pickedMatches = !selectedMatches && picked != null && value !== "" && getId(picked) === value;
  const { row: resolvedRow, error: resolveError } = useMasterRowById<Row>(
    byIdsBaseUrl,
    value !== "" && !selectedMatches && !pickedMatches ? value : null,
  );
  const current: Row | null = selectedMatches
    ? (selected as Row)
    : pickedMatches
      ? (picked as Row)
      : (resolvedRow ?? null);
  const selectedLabel =
    value === ""
      ? ""
      : current
        ? label(current)
        : resolveError
          ? value
          : resolvedRow === undefined
            ? "読み込み中…"
            : value;

  // 候補の検索: 入力が止まってから(300ms)、空白を除いた文字が1文字以上の時だけ読む
  const keyword = useDebouncedValue(typedText, MASTER_SEARCH_DEBOUNCE_MS).trim();
  const showPanel = open && typedText !== "";
  const search = useMasterSearch<Row>(showPanel && keyword !== "" ? searchUrl(keyword) : null);
  const fetchedRows = search.page?.rows ?? [];
  const candidates = (isCandidate ? fetchedRows.filter(isCandidate) : fetchedRows).slice(0, MASTER_SEARCH_LIMIT);
  // 取得した件数より総件数が多い時は、さらに候補がある(文字を足して絞ってもらう)
  const hasMore = search.page !== undefined && search.page.total > fetchedRows.length;

  const choose = (row: Row) => {
    setPicked(row);
    onChange(row);
    setQuery(null);
    setOpen(false);
  };

  const clear = () => {
    setPicked(null);
    onChange(null);
    setQuery(null);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActiveIndex((i) => Math.min(i + 1, Math.max(candidates.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (showPanel && candidates[activeIndex]) {
        e.preventDefault();
        choose(candidates[activeIndex]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setQuery(null);
      }
    }
  };

  const activeDescendant =
    showPanel && candidates.length > 0 && candidates[activeIndex] ? optionId(activeIndex) : undefined;

  return (
    <div className={`flex items-start gap-2 ${className}`}>
      <div className="relative min-w-0 flex-1">
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-label={ariaLabel}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={showPanel}
          aria-controls={showPanel ? listboxId : undefined}
          aria-activedescendant={activeDescendant}
          aria-required={required || undefined}
          aria-invalid={requiredMessage !== "" || undefined}
          required={required}
          disabled={disabled}
          placeholder={placeholder}
          value={query ?? selectedLabel}
          onFocus={() => {
            if (!disabled) setQuery("");
          }}
          onBlur={() => {
            setOpen(false);
            setQuery(null);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
          className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-400 disabled:opacity-60"
        />
        {showPanel && (
          <div className="absolute left-0 right-0 z-30 mt-1 max-h-72 overflow-auto rounded border border-slate-300 bg-white shadow-lg">
            <ul id={listboxId} role="listbox" aria-label={ariaLabel ?? "候補"} className="divide-y divide-slate-200">
              {search.error ? (
                <li role="none" className="px-3 py-2 text-sm text-red-700">
                  候補の取得に失敗しました
                </li>
              ) : search.loading || keyword === "" ? (
                <li role="none" className="px-3 py-2 text-sm text-slate-700">
                  検索中…
                </li>
              ) : candidates.length === 0 ? (
                <li role="none" className="px-3 py-2 text-sm text-slate-700">
                  該当なし
                </li>
              ) : (
                candidates.map((row, index) => (
                  <li
                    key={getId(row)}
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === activeIndex}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => choose(row)}
                    className={`cursor-pointer px-3 py-2 text-sm text-slate-900 ${
                      index === activeIndex ? "bg-slate-100" : "bg-white"
                    }`}
                  >
                    {label(row)}
                  </li>
                ))
              )}
              {hasMore && (
                <li role="none" className="px-3 py-2 text-xs text-slate-600">
                  さらに候補があります。文字を足して絞ってください
                </li>
              )}
            </ul>
          </div>
        )}
      </div>
      {clearable && !disabled && value !== "" && (
        <button
          type="button"
          onClick={clear}
          className="shrink-0 rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 hover:bg-slate-100"
        >
          クリア
        </button>
      )}
    </div>
  );
}
