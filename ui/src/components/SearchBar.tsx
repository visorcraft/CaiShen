import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { SearchHitDto } from "@/ipc/types";

const TABLE_LABEL_MAP: Record<string, StaticMessageId> = {
  person: "search-table-person",
  institution: "search-table-institution",
  account: "search-table-account",
  login: "search-table-login",
};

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

      {open && (
        <div className="search-popover" data-testid="search-results">
          {errorText ? (
            <div className="banner banner--error">{errorText}</div>
          ) : hits.length === 0 ? (
            <div className="field-hint">{t("search-no-results", { query: searchedQuery })}</div>
          ) : (
            <>
              <div className="field-hint">{t("search-result-count", { count: hits.length })}</div>
              {hits.map((hit, idx) => {
                const tableKey = TABLE_LABEL_MAP[hit.table];
                return (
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
                      <span className="field-hint">({hit.field})</span>
                    </span>
                    <span className="tag-badge">
                      {tableKey ? t(tableKey) : hit.table}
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
}
