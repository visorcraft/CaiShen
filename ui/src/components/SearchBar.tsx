import { useEffect, useState } from "react";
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

export function SearchBar({
  client,
  lockEpoch,
  onSelectHit,
  onLockedError,
}: SearchBarProps) {
  const { t, formatError } = useI18n();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHitDto[]>([]);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    setQuery("");
    setHits([]);
    setSearchedQuery("");
    setOpen(false);
    setErrorText(null);
  }, [lockEpoch]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      setSearchedQuery("");
      setOpen(false);
      setErrorText(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void client
        .searchBook(trimmed)
        .then((res) => {
          if (!cancelled) {
            setHits(res);
            setSearchedQuery(trimmed);
            setOpen(true);
            setErrorText(null);
          }
        })
        .catch((err) => {
          if (cancelled) {
            return;
          }
          const ipcErr = normalizeIpcError(err);
          if (ipcErr.code === "locked") {
            onLockedError();
            return;
          }
          setErrorText(formatError(ipcErr.code));
          setOpen(true);
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, client, formatError, onLockedError]);

  const liveSummary =
    !open
      ? ""
      : errorText
        ? errorText
        : hits.length === 0
          ? t("search-no-results", { query: searchedQuery })
          : t("search-result-count", { count: hits.length });

  return (
    <div className="search-box" role="search" aria-label={t("search-label")}>
      <div className="search-input-row">
        <input
          type="text"
          aria-label={t("search-label")}
          placeholder={t("search-placeholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            if (searchedQuery) {
              setOpen(true);
            }
          }}
        />
        {query && (
          <button
            type="button"
            className="btn-sm btn-subtle"
            onClick={() => {
              setQuery("");
              setHits([]);
              setOpen(false);
            }}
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
          className="search-popover"
          aria-live="polite"
          data-testid="search-results"
        >
          {errorText ? (
            <div className="banner banner--error">{errorText}</div>
          ) : hits.length === 0 ? (
            <div className="field-hint">{t("search-no-results", { query: searchedQuery })}</div>
          ) : (
            <>
              <div className="field-hint">{t("search-result-count", { count: hits.length })}</div>
              {hits.map((hit, idx) => (
                <button
                  key={`${hit.table}-${hit.record_id}-${hit.field}-${idx}`}
                  type="button"
                  className="search-hit-item"
                  onClick={() => {
                    setOpen(false);
                    onSelectHit(hit);
                  }}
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
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
