import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  formatInvalidPasteForInput,
  minorUnitsToEditableString,
  parseSanitizedDecimalToMinor,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import { createIdempotencyKey, normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, NeedsReviewDto, SaveBalanceResponseDto } from "@/ipc/types";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { StalenessBadge, localizeKind } from "./StalenessBadge";
import { StatusBanner } from "./StatusBanner";

interface ReviewDraft {
  value: string;
  baseVersion: number;
  dirty: boolean;
}

function buildReviewDrafts(
  rows: readonly AccountRowDto[],
  prev?: Record<number, ReviewDraft>,
): Record<number, ReviewDraft> {
  const next: Record<number, ReviewDraft> = {};
  for (const row of rows) {
    const existing = prev?.[row.id];
    if (existing && existing.dirty) {
      // Preserve in-progress user draft AND the original baseVersion observed when editing started
      // so a background refresh never silently bypasses optimistic concurrency conflict detection.
      next[row.id] = existing;
    } else {
      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
      next[row.id] = {
        value: minorUnitsToEditableString(row.balance_minor, scale),
        baseVersion: row.version,
        dirty: false,
      };
    }
  }
  return next;
}

interface NeedsReviewRowCardProps {
  row: AccountRowDto;
  draftValue: string;
  errorText: string | undefined;
  isBusy: boolean;
  readOnly: boolean;
  onDraftChange: (row: AccountRowDto, nextVal: string) => void;
  onRevertDraft: (row: AccountRowDto) => void;
  onPaste: (row: AccountRowDto, e: ClipboardEvent<HTMLInputElement>) => void;
  onSave: (row: AccountRowDto, forceClear?: boolean) => void;
  onConfirmUnchanged: (row: AccountRowDto) => void;
  onOpenLogin: (url: string) => void;
  onSelectRow: (row: AccountRowDto) => void;
}

const NeedsReviewRowCard = memo(function NeedsReviewRowCard({
  row,
  draftValue,
  errorText,
  isBusy,
  readOnly,
  onDraftChange,
  onRevertDraft,
  onPaste,
  onSave,
  onConfirmUnchanged,
  onOpenLogin,
  onSelectRow,
}: NeedsReviewRowCardProps) {
  const { t, formatMoney, formatDate } = useI18n();
  const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
  const accentColor = row.is_joint
    ? "var(--color-joint-accent)"
    : row.primary_owner_color || "var(--accent)";
  const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;

  return (
    <article
      className="review-card"
      style={cardStyle}
      data-testid={`review-row-${row.id}`}
    >
      <div className="review-card-info">
        <div className="review-card-title-row">
          {!row.is_joint && row.primary_owner_color && (
            <span
              className="owner-dot"
              style={{ background: row.primary_owner_color }}
              aria-hidden="true"
            />
          )}
          <strong>{row.name}</strong>
          <StalenessBadge staleness={row.staleness} />
          {row.is_joint && (
            <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
          )}
          {row.closed_on && <span className="tag-badge">{t("badge-closed")}</span>}
        </div>
        <div className="field-hint">
          {localizeKind(row.kind, t)} · {row.owner_names.join(", ")} ·{" "}
          {row.last_checked
            ? t("review-last-checked", { date: formatDate(row.last_checked) })
            : t("review-never-checked")}
        </div>
        <div className="mono-num">
          {t("col-balance")}:{" "}
          <strong>{formatMoney(row.balance_minor, row.currency, scale)}</strong>
        </div>
      </div>

      <div className="review-card-controls">
        <div className="review-input-row">
          <input
            type="text"
            className="mono-num"
            aria-label={`${row.name} ${t("review-balance-label", { currency: row.currency })}`}
            aria-invalid={Boolean(errorText)}
            placeholder={t("review-balance-placeholder")}
            value={draftValue}
            disabled={isBusy || readOnly}
            onChange={(e) => onDraftChange(row, e.target.value)}
            onPaste={(e) => onPaste(row, e)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !readOnly) {
                e.preventDefault();
                onSave(row, false);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onRevertDraft(row);
              }
            }}
          />
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={isBusy || readOnly}
            onClick={() => onSave(row, false)}
          >
            {t("review-save")}
          </button>
          <button
            type="button"
            className="btn-sm"
            disabled={isBusy || readOnly}
            onClick={() => onConfirmUnchanged(row)}
          >
            {t("review-confirm-unchanged")}
          </button>
          <button
            type="button"
            className="btn-sm btn-subtle"
            disabled={isBusy || readOnly}
            onClick={() => onSave(row, true)}
          >
            {t("review-clear-balance")}
          </button>
          {row.login_url && (
            <button
              type="button"
              className="btn-sm btn-subtle"
              onClick={() => onOpenLogin(row.login_url!)}
            >
              {t("register-open-login")}
            </button>
          )}
          <button
            type="button"
            className="btn-sm btn-subtle"
            onClick={() => onSelectRow(row)}
          >
            {t("register-inspect-row")}
          </button>
        </div>
        {errorText && (
          <div
            role="alert"
            className="field-hint"
            style={{ color: "var(--status-stale-text)", fontWeight: 600 }}
          >
            {errorText}
          </div>
        )}
      </div>
    </article>
  );
});

export interface NeedsReviewScreenProps {
  client: CaiShenClient;
  data: NeedsReviewDto;
  reportingCurrency: string;
  reportingScale: number;
  readOnly?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
}

export function NeedsReviewScreen({
  client,
  data,
  reportingCurrency,
  reportingScale,
  readOnly = false,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: NeedsReviewScreenProps) {
  const { locale, t, formatDate, formatError } = useI18n();
  const [drafts, setDrafts] = useState<Record<number, ReviewDraft>>(() =>
    buildReviewDrafts(data.rows),
  );
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [busyRowId, setBusyRowId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );

  const prevRowsRef = useRef(data.rows);
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const rowErrorsRef = useRef(rowErrors);
  rowErrorsRef.current = rowErrors;
  const inFlightRowsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    if (prevRowsRef.current === data.rows) {
      return;
    }
    prevRowsRef.current = data.rows;
    setDrafts((prev) => buildReviewDrafts(data.rows, prev));
  }, [data.rows]);

  const handleOutcome = useCallback(
    async (row: AccountRowDto, res: SaveBalanceResponseDto, cleared: boolean) => {
      if (res.outcome === "conflict") {
        const refreshedVersion = res.current_version ?? res.row.version;
        setBanner({
          kind: "warning",
          text: t("register-conflict-banner", {
            name: row.name,
            version: refreshedVersion,
          }),
        });
        // Keep the user's draft value for explicit retry after inspecting the refreshed row,
        // advancing its baseVersion to the latest acknowledged version.
        setDrafts((prev) => {
          const current = prev[row.id];
          if (!current || !current.dirty) {
            const next = { ...prev };
            delete next[row.id];
            return next;
          }
          return {
            ...prev,
            [row.id]: {
              ...current,
              baseVersion: refreshedVersion,
            },
          };
        });
        await onDataUpdated();
        return;
      }

      if (res.outcome === "confirmed") {
        setBanner({
          kind: "success",
          text: t("review-saved-confirmed", { name: row.name }),
        });
      } else if (res.outcome === "replay") {
        setBanner({
          kind: "success",
          text: t("review-saved-replay", { name: row.name }),
        });
      } else if (cleared) {
        setBanner({
          kind: "success",
          text: t("review-saved-cleared", { name: row.name }),
        });
      } else {
        setBanner({
          kind: "success",
          text: t("review-saved-applied", { name: row.name }),
        });
      }
      setRowErrors((prev) => {
        if (!(row.id in prev)) return prev;
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      setDrafts((prev) => {
        if (!(row.id in prev)) return prev;
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      await onDataUpdated();
    },
    [onDataUpdated, t],
  );

  const handleSave = useCallback(
    async (row: AccountRowDto, forceClear = false) => {
      if (readOnly || inFlightRowsRef.current.has(row.id)) {
        return;
      }
      const draft = draftsRef.current[row.id];
      const rawValue = forceClear ? "" : (draft?.value ?? "");
      const expectedVersion = draft?.baseVersion ?? row.version;
      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);

      let amountMinor: string | null = null;
      if (rawValue.length > 0 && rawValue.trim().length > 0) {
        const sanitizedRes = trySanitizeMoneyInput(rawValue, locale);
        if (!sanitizedRes.ok) {
          setRowErrors((prev) => ({
            ...prev,
            [row.id]:
              sanitizedRes.reason === "multi_cell"
                ? t("register-invalid-money-multicell")
                : t("register-invalid-money"),
          }));
          return;
        }
        const parsed = parseSanitizedDecimalToMinor(sanitizedRes.value, scale);
        if (!parsed.ok) {
          setRowErrors((prev) => ({
            ...prev,
            [row.id]: t("register-invalid-money"),
          }));
          return;
        }
        amountMinor = parsed.minorUnits;
      } else if (!forceClear && (rawValue.includes("\t") || rawValue.includes("\r") || rawValue.includes("\n"))) {
        setRowErrors((prev) => ({
          ...prev,
          [row.id]: t("register-invalid-money-multicell"),
        }));
        return;
      }

      inFlightRowsRef.current.add(row.id);
      setBusyRowId(row.id);
      setBanner(null);

      try {
        const res = await client.saveBalance({
          account_id: row.id,
          expected_version: expectedVersion,
          idempotency_key: createIdempotencyKey(),
          edit: {
            kind: "set",
            amount_minor: amountMinor,
            as_of: data.today,
          },
        });
        await handleOutcome(row, res, amountMinor === null);
      } catch (err) {
        const ipcErr = normalizeIpcError(err);
        if (ipcErr.code === "locked") {
          onLockedError();
          return;
        }
        setBanner({ kind: "error", text: formatError(ipcErr.code) });
      } finally {
        inFlightRowsRef.current.delete(row.id);
        setBusyRowId(null);
      }
    },
    [client, data.today, formatError, handleOutcome, locale, onLockedError, readOnly, t],
  );

  const handleConfirmUnchanged = useCallback(
    async (row: AccountRowDto) => {
      if (readOnly || inFlightRowsRef.current.has(row.id)) {
        return;
      }
      const expectedVersion = draftsRef.current[row.id]?.baseVersion ?? row.version;
      inFlightRowsRef.current.add(row.id);
      setBusyRowId(row.id);
      setBanner(null);
      try {
        const res = await client.saveBalance({
          account_id: row.id,
          expected_version: expectedVersion,
          idempotency_key: createIdempotencyKey(),
          edit: { kind: "confirm_unchanged" },
        });
        await handleOutcome(row, res, false);
      } catch (err) {
        const ipcErr = normalizeIpcError(err);
        if (ipcErr.code === "locked") {
          onLockedError();
          return;
        }
        setBanner({ kind: "error", text: formatError(ipcErr.code) });
      } finally {
        inFlightRowsRef.current.delete(row.id);
        setBusyRowId(null);
      }
    },
    [client, formatError, handleOutcome, onLockedError, readOnly],
  );

  const handleDraftChange = useCallback((row: AccountRowDto, nextVal: string) => {
    setDrafts((prev) => ({
      ...prev,
      [row.id]: {
        value: nextVal,
        baseVersion: prev[row.id]?.baseVersion ?? row.version,
        dirty: true,
      },
    }));
    if (rowErrorsRef.current[row.id]) {
      setRowErrors((prev) => {
        if (!(row.id in prev)) return prev;
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    }
  }, []);

  const handleRevertDraft = useCallback((row: AccountRowDto) => {
    const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
    setDrafts((prev) => ({
      ...prev,
      [row.id]: {
        value: minorUnitsToEditableString(row.balance_minor, scale),
        baseVersion: row.version,
        dirty: false,
      },
    }));
    if (rowErrorsRef.current[row.id]) {
      setRowErrors((prev) => {
        if (!(row.id in prev)) return prev;
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    }
  }, []);

  const handlePaste = useCallback(
    (row: AccountRowDto, e: ClipboardEvent<HTMLInputElement>) => {
      const pasted = e.clipboardData.getData("text");
      if (!pasted) {
        return;
      }
      e.preventDefault();
      const res = trySanitizeMoneyInput(pasted, locale);
      if (res.ok) {
        setDrafts((prev) => ({
          ...prev,
          [row.id]: {
            value: res.value,
            baseVersion: prev[row.id]?.baseVersion ?? row.version,
            dirty: true,
          },
        }));
        if (rowErrorsRef.current[row.id]) {
          setRowErrors((prev) => {
            if (!(row.id in prev)) return prev;
            const next = { ...prev };
            delete next[row.id];
            return next;
          });
        }
      } else {
        const preserved = formatInvalidPasteForInput(pasted);
        setDrafts((prev) => ({
          ...prev,
          [row.id]: {
            value: preserved,
            baseVersion: prev[row.id]?.baseVersion ?? row.version,
            dirty: true,
          },
        }));
        setRowErrors((prev) => ({
          ...prev,
          [row.id]:
            res.reason === "multi_cell"
              ? t("register-invalid-money-multicell")
              : t("register-invalid-money"),
        }));
      }
    },
    [locale, t],
  );

  const handleOpenLogin = useCallback(
    async (url: string) => {
      try {
        await client.openLoginUrl(url);
      } catch (err) {
        const ipcErr = normalizeIpcError(err);
        setBanner({ kind: "error", text: formatError(ipcErr.code) });
      }
    },
    [client, formatError],
  );

  const handleSaveCard = useCallback(
    (row: AccountRowDto, forceClear = false) => {
      void handleSave(row, forceClear);
    },
    [handleSave],
  );

  const handleConfirmCard = useCallback(
    (row: AccountRowDto) => {
      void handleConfirmUnchanged(row);
    },
    [handleConfirmUnchanged],
  );

  const handleOpenLoginCard = useCallback(
    (url: string) => {
      void handleOpenLogin(url);
    },
    [handleOpenLogin],
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px", flex: 1, minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
        <div>
          <h2 style={{ margin: 0 }}>{t("review-title")}</h2>
          <div className="field-hint">
            {t("review-subtitle", { today: formatDate(data.today) })}
          </div>
        </div>
        <span className="tag-badge" data-testid="review-count-badge">
          {t("review-count", { count: data.rows.length })}
        </span>
      </div>

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} />

      <div className="review-list-scroll">
        {data.rows.length === 0 ? (
          <div className="banner banner--success">{t("review-empty")}</div>
        ) : (
          data.rows.map((row) => {
            const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
            const draftValue =
              drafts[row.id]?.value ?? minorUnitsToEditableString(row.balance_minor, scale);

            return (
              <NeedsReviewRowCard
                key={row.id}
                row={row}
                draftValue={draftValue}
                errorText={rowErrors[row.id]}
                isBusy={busyRowId === row.id}
                readOnly={readOnly}
                onDraftChange={handleDraftChange}
                onRevertDraft={handleRevertDraft}
                onPaste={handlePaste}
                onSave={handleSaveCard}
                onConfirmUnchanged={handleConfirmCard}
                onOpenLogin={handleOpenLoginCard}
                onSelectRow={onSelectRow}
              />
            );
          })
        )}
      </div>

      <FooterAndSnapshot
        footer={data.footer}
        snapshot={data.snapshot}
        rows={data.rows}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        isFiltered={false}
      />
    </div>
  );
}
