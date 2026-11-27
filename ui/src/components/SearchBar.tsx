import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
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

export const SearchBar = memo(function SearchBar({
  client,
  lockEpoch,
  onSelectHit,
  onLockedError,
}: SearchBarProps) {
  const { t, formatError } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const searchSeqRef = useRef(0);
  const listboxId = useId();

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHitDto[]>([]);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [errorText, setErrorText] = useState<string | null>(null);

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
  }, [cancelPendingSearch]);

  useLayoutEffect(() => {
    cancelPendingSearch();
    setQuery("");
    setHits([]);
    setSearchedQuery("");
    setOpen(false);
    setActiveIndex(-1);
    setErrorText(null);
  }, [lockEpoch, cancelPendingSearch]);

  useEffect(() => {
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

  const handleSelectHit = (hit: SearchHitDto) => {
    dismissPopover();
    onSelectHit(hit);
  };

  const handleClear = () => {
    cancelPendingSearch();
    setQuery("");
    setHits([]);
    setSearchedQuery("");
    setOpen(false);
    setActiveIndex(-1);
    setErrorText(null);
    inputRef.current?.focus();
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        dismissPopover();
      } else if (query) {
        e.preventDefault();
        handleClear();
      }
      return;
    }

    if (hits.length === 0) {
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(0);
      } else {
        setActiveIndex((prev) => (prev + 1) % hits.length);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(hits.length - 1);
      } else {
        setActiveIndex((prev) => (prev <= 0 ? hits.length - 1 : prev - 1));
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
      setActiveIndex(hits.length - 1);
      return;
    }

    if (e.key === "Enter" && open) {
      const targetIndex = activeIndex >= 0 && activeIndex < hits.length ? activeIndex : 0;
      const targetHit = hits[targetIndex];
      if (targetHit) {
        e.preventDefault();
        handleSelectHit(targetHit);
      }
    }
  };

  const activeHitId =
    open && activeIndex >= 0 && activeIndex < hits.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  const liveSummary =
    !open
      ? ""
      : errorText
        ? errorText
        : hits.length === 0
          ? t("search-no-results", { query: searchedQuery })
          : t("search-result-count", { count: hits.length });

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
            if (searchedQuery) {
              setOpen(true);
              if (hits.length > 0 && activeIndex < 0) {
                setActiveIndex(0);
              }
            }
          }}
        />
        {query && (
          <button
            type="button"
            className="btn-sm btn-subtle"
            onClick={handleClear}
          >
            {t("search-clear")}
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
          role={hits.length > 0 && !errorText ? "listbox" : undefined}
          aria-label={t("search-label")}
          aria-live="polite"
          data-testid="search-results"
        >
          {errorText ? (
            <div className="banner banner--error" role="alert">
              {errorText}
            </div>
          ) : hits.length === 0 ? (
            <div className="field-hint">{t("search-no-results", { query: searchedQuery })}</div>
          ) : (
            <>
              <div className="field-hint">{t("search-result-count", { count: hits.length })}</div>
              {hits.map((hit, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={`${hit.table}-${hit.record_id}-${hit.field}-${idx}`}
                    id={`${listboxId}-opt-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={
                      isActive ? "search-hit-item search-hit-item--active" : "search-hit-item"
                    }
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelectHit(hit)}
                  >
                    <span>
                      <strong>{hit.label}</strong>{" "}
                      <span className="field-hint">
                        ({localizeFieldName(hit.field, t, "search")})
                      </span>
                    </span>
                    <span className="tag-badge">
                      {localizeSearchTableName(hit.table, t)}
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}
    </div>
  );
});
