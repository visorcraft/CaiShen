import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { localizeFieldName, localizeSearchTableName } from "@/i18n/fieldLabels";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { SearchHitDto } from "@/ipc/types";

export interface SearchBarProps {
  client: CaiShenClient;
  lockEpoch: number;
  onSelectHit: (hit: SearchHitDto) => void;
  onLockedError: () => void;
}

interface SearchHitGroup {
  table: string;
  items: Array<{ hit: SearchHitDto; flatIndex: number }>;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderHighlightedText(text: string, rawQuery: string): ReactNode {
  const trimmed = rawQuery.trim();
  if (!text || !trimmed) {
    return text;
  }

  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const token of trimmed.split(/\s+/)) {
    if (!token) {
      continue;
    }
    const lower = token.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      tokens.push(token);
    }
  }
  if (tokens.length === 0) {
    return text;
  }

  tokens.sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
  const parts = text.split(pattern);
  if (parts.length <= 1) {
    return text;
  }

  return parts.map((part, idx) => {
    if (!part) {
      return null;
    }
    if (idx % 2 === 1) {
      return (
        <mark key={idx} className="search-highlight">
          {part}
        </mark>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export const SearchBar = memo(function SearchBar({
  client,
  lockEpoch,
  onSelectHit,
  onLockedError,
}: SearchBarProps) {
  const { t, formatError } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const debounceTimerRef = useRef<number | null>(null);
  const searchSeqRef = useRef(0);
  const listboxId = useId();

  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [hits, setHits] = useState<SearchHitDto[]>([]);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [selectedTable, setSelectedTable] = useState<string>("all");
  const [errorText, setErrorText] = useState<string | null>(null);

  const allGroups = useMemo(() => {
    const byTable = new Map<string, SearchHitDto[]>();
    for (const hit of hits) {
      const existing = byTable.get(hit.table);
      if (existing) {
        existing.push(hit);
      } else {
        byTable.set(hit.table, [hit]);
      }
    }
    return Array.from(byTable.entries()).map(([table, tableHits]) => ({
      table,
      hits: tableHits,
    }));
  }, [hits]);

  const effectiveSelectedTable =
    selectedTable === "all" || allGroups.some((g) => g.table === selectedTable)
      ? selectedTable
      : "all";

  const { groups, orderedHits } = useMemo(() => {
    const grouped: SearchHitGroup[] = [];
    const flat: SearchHitDto[] = [];
    for (const group of allGroups) {
      if (effectiveSelectedTable !== "all" && group.table !== effectiveSelectedTable) {
        continue;
      }
      const items: Array<{ hit: SearchHitDto; flatIndex: number }> = [];
      for (const hit of group.hits) {
        const flatIndex = flat.length;
        flat.push(hit);
        items.push({ hit, flatIndex });
      }
      grouped.push({ table: group.table, items });
    }
    return { groups: grouped, orderedHits: flat };
  }, [allGroups, effectiveSelectedTable]);

  const cancelPendingSearch = useCallback(() => {
    searchSeqRef.current += 1;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const dismissPopover = useCallback(() => {
    cancelPendingSearch();
    setOpen(false);
    setActiveIndex(-1);
    setSelectedTable("all");
  }, [cancelPendingSearch]);

  const clearSearchState = useCallback(() => {
    cancelPendingSearch();
    setQuery("");
    setHits([]);
    setSearchedQuery("");
    setOpen(false);
    setActiveIndex(-1);
    setSelectedTable("all");
    setErrorText(null);
  }, [cancelPendingSearch]);

  useLayoutEffect(() => {
    clearSearchState();
  }, [lockEpoch, clearSearchState]);

  useEffect(() => {
    setSelectedTable("all");
    const trimmed = query.trim();
    if (!trimmed) {
      cancelPendingSearch();
      setHits([]);
      setSearchedQuery("");
      setOpen(false);
      setActiveIndex(-1);
      setErrorText(null);
      return;
    }

    let cancelled = false;
    cancelPendingSearch();
    const seq = searchSeqRef.current;
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void client
        .searchBook(trimmed)
        .then((res) => {
          if (!cancelled && seq === searchSeqRef.current) {
            setHits(res);
            setSearchedQuery(trimmed);
            setSelectedTable("all");
            setOpen(true);
            setActiveIndex(res.length > 0 ? 0 : -1);
            setErrorText(null);
          }
        })
        .catch((err) => {
          if (cancelled || seq !== searchSeqRef.current) {
            return;
          }
          const ipcErr = normalizeIpcError(err);
          if (ipcErr.code === "locked") {
            onLockedError();
            return;
          }
          setErrorText(formatError(ipcErr.code));
          setActiveIndex(-1);
          setSelectedTable("all");
          setOpen(true);
        });
    }, 120);

    return () => {
      cancelled = true;
      cancelPendingSearch();
    };
  }, [query, client, formatError, onLockedError, cancelPendingSearch]);

  // Dismiss popover on outside pointer interaction or focus leaving the search widget.
  // Attached synchronously in useLayoutEffect so outside clicks right after commit are never missed.
  useLayoutEffect(() => {
    if (!open || typeof document === "undefined") {
      return;
    }
    const handlePointerDown = (e: MouseEvent) => {
      const root = containerRef.current;
      if (root && e.target instanceof Node && !root.contains(e.target)) {
        dismissPopover();
      }
    };
    const handleFocusIn = (e: FocusEvent) => {
      const root = containerRef.current;
      if (root && e.target instanceof Node && !root.contains(e.target)) {
        dismissPopover();
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, [open, dismissPopover]);

  useEffect(() => {
    if (!open || activeIndex < 0) {
      return;
    }
    const activeEl = optionRefs.current.get(activeIndex);
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [open, activeIndex]);

  const handleSelectHit = (hit: SearchHitDto) => {
    dismissPopover();
    onSelectHit(hit);
  };

  const handleClear = () => {
    clearSearchState();
    inputRef.current?.focus();
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        dismissPopover();
      } else if (query) {
        e.preventDefault();
        clearSearchState();
        inputRef.current?.blur();
      } else {
        inputRef.current?.blur();
      }
      return;
    }

    if (orderedHits.length === 0) {
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(0);
      } else {
        setActiveIndex((prev) => (prev + 1) % orderedHits.length);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(orderedHits.length - 1);
      } else {
        setActiveIndex((prev) => (prev <= 0 ? orderedHits.length - 1 : prev - 1));
      }
      return;
    }

    if (e.key === "Home" && open) {
      e.preventDefault();
      setActiveIndex(0);
      return;
    }

    if (e.key === "End" && open) {
      e.preventDefault();
      setActiveIndex(orderedHits.length - 1);
      return;
    }

    if (e.key === "Enter" && open) {
      const targetIndex =
        activeIndex >= 0 && activeIndex < orderedHits.length ? activeIndex : 0;
      const targetHit = orderedHits[targetIndex];
      if (targetHit) {
        e.preventDefault();
        handleSelectHit(targetHit);
      }
    }
  };

  const activeHitId =
    open && activeIndex >= 0 && activeIndex < orderedHits.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  const highlightQuery = searchedQuery || query;
  const showKbdHint = query === "" && !focused;

  const summaryText =
    orderedHits.length === 0
      ? ""
      : groups.length >= 2
        ? t("search-summary-matches-groups", {
            count: orderedHits.length,
            groups: groups.length,
          })
        : t("search-summary-matches", { count: orderedHits.length });

  const liveSummary =
    !open
      ? ""
      : errorText
        ? errorText
        : orderedHits.length === 0
          ? t("search-no-results", { query: searchedQuery })
          : summaryText;

  const inputClassName =
    query.length > 0
      ? "search-input search-input--has-clear"
      : showKbdHint
        ? "search-input search-input--has-hint"
        : "search-input";

  return (
    <div
      ref={containerRef}
      className="search-box"
      role="search"
      aria-label={t("search-label")}
    >
      <div className="search-input-row">
        <input
          ref={inputRef}
          type="text"
          className={inputClassName}
          aria-label={t("search-label")}
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={activeHitId}
          aria-autocomplete="list"
          placeholder={t("search-placeholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleInputKeyDown}
          onFocus={() => {
            setFocused(true);
            if (searchedQuery) {
              setOpen(true);
              if (orderedHits.length > 0 && activeIndex < 0) {
                setActiveIndex(0);
              }
            }
          }}
          onBlur={() => setFocused(false)}
        />
        {showKbdHint && (
          <kbd
            className="search-kbd-hint mono-num"
            aria-hidden="true"
            data-testid="search-kbd-hint"
          >
            Ctrl+K
          </kbd>
        )}
        {query.length > 0 && (
          <button
            type="button"
            className="search-clear-btn"
            data-testid="search-clear-btn"
            aria-label={t("search-clear-label")}
            title={t("search-clear-label")}
            onClick={handleClear}
          >
            ×
          </button>
        )}
      </div>

      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveSummary}
      </div>

      {open && (
        <div
          id={listboxId}
          className="search-popover"
          role={orderedHits.length > 0 && !errorText ? "listbox" : undefined}
          aria-label={t("search-label")}
          aria-live="polite"
          data-testid="search-results"
        >
          {errorText ? (
            <div className="banner banner--error" role="alert">
              {errorText}
            </div>
          ) : orderedHits.length === 0 ? (
            <div className="field-hint">{t("search-no-results", { query: searchedQuery })}</div>
          ) : (
            <>
              <div className="search-popover-header" role="presentation">
                <div
                  className="field-hint search-total-summary"
                  data-testid="search-results-summary"
                >
                  {summaryText}
                </div>
                {allGroups.length >= 2 && (
                  <div
                    className="search-table-filter-bar"
                    data-testid="search-table-filter-bar"
                    role="group"
                    aria-label={t("search-filter-tables-aria")}
                  >
                    <button
                      type="button"
                      className={
                        effectiveSelectedTable === "all"
                          ? "search-table-chip search-table-chip--active"
                          : "search-table-chip"
                      }
                      data-testid="search-table-chip-all"
                      aria-pressed={effectiveSelectedTable === "all"}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSelectedTable("all");
                        setActiveIndex(0);
                      }}
                    >
                      <span>{t("search-filter-table-all")}</span>
                      <span className="search-table-chip-count">{hits.length}</span>
                    </button>
                    {allGroups.map((group) => {
                      const isSelected = effectiveSelectedTable === group.table;
                      return (
                        <button
                          key={group.table}
                          type="button"
                          className={
                            isSelected
                              ? "search-table-chip search-table-chip--active"
                              : "search-table-chip"
                          }
                          data-testid={`search-table-chip-${group.table}`}
                          aria-pressed={isSelected}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setSelectedTable(group.table);
                            setActiveIndex(0);
                          }}
                        >
                          <span>{localizeSearchTableName(group.table, t)}</span>
                          <span className="search-table-chip-count">{group.hits.length}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              {groups.map((group) => (
                <div key={group.table} className="search-group" role="presentation">
                  <div
                    className="search-group-header"
                    role="presentation"
                    data-testid={`search-group-${group.table}`}
                  >
                    <span className="search-group-label">
                      {localizeSearchTableName(group.table, t)}
                    </span>{" "}
                    <span className="search-group-count">({group.items.length})</span>
                  </div>
                  {group.items.map(({ hit, flatIndex }) => {
                    const isActive = flatIndex === activeIndex;
                    return (
                      <button
                        key={`${hit.table}-${hit.record_id}-${hit.field}-${flatIndex}`}
                        ref={(el) => {
                          if (el) {
                            optionRefs.current.set(flatIndex, el);
                          } else {
                            optionRefs.current.delete(flatIndex);
                          }
                        }}
                        id={`${listboxId}-opt-${flatIndex}`}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        className={
                          isActive
                            ? "search-hit-item search-hit-item--active search-hit--active"
                            : "search-hit-item"
                        }
                        onMouseEnter={() => setActiveIndex(flatIndex)}
                        onClick={() => handleSelectHit(hit)}
                      >
                        <span className="search-hit-main">
                          <span className="search-hit-title-row">
                            <strong>{renderHighlightedText(hit.label, highlightQuery)}</strong>{" "}
                            <span className="field-hint">
                              ({localizeFieldName(hit.field, t, "search")})
                            </span>
                          </span>
                          {hit.snippet ? (
                            <span className="search-hit-snippet">
                              {renderHighlightedText(hit.snippet, highlightQuery)}
                            </span>
                          ) : null}
                        </span>
                        <span className="tag-badge">
                          {localizeSearchTableName(hit.table, t)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
});
