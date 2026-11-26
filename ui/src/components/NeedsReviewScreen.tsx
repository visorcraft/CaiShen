import { useEffect, useState, type CSSProperties, type ClipboardEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale, minorUnitsToEditableString } from "@/i18n/format";
import { createIdempotencyKey, normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, NeedsReviewDto, SaveBalanceResponseDto } from "@/ipc/types";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { StalenessBadge, localizeKind } from "./StalenessBadge";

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
  const { t, formatMoney, formatDate, formatError, sanitizeMoneyInput } = useI18n();
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [busyRowId, setBusyRowId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );

  useEffect(() => {
    setDrafts((prev) => {
      const next: Record<number, string> = {};
      for (const row of data.rows) {
        if (row.id in prev) {
          next[row.id] = prev[row.id] ?? "";
        } else {
          const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
          next[row.id] = minorUnitsToEditableString(row.balance_minor, scale);
        }
      }
      return next;
    });
  }, [data.rows]);

  const handleOutcome = async (
    row: AccountRowDto,
    res: SaveBalanceResponseDto,
    cleared: boolean,
  ) => {
    if (res.outcome === "conflict") {
      setBanner({
        kind: "warning",
        text: t("register-conflict-banner", {
          name: row.name,
          version: res.current_version ?? res.row.version,
        }),
      });
    } else if (res.outcome === "confirmed") {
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
      const next = { ...prev };
      delete next[row.id];
      return next;
    });
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[row.id];
      return next;
    });
    await onDataUpdated();
  };

  const handleSave = async (row: AccountRowDto, forceClear = false) => {
    if (readOnly) {
      return;
    }
    const raw = forceClear ? "" : (drafts[row.id] ?? "").trim();
    setBusyRowId(row.id);
    setBanner(null);

    try {
      let amountMinor: string | null = null;
      if (raw.length > 0) {
        const sanitized = sanitizeMoneyInput(raw);
        try {
          amountMinor = await client.parseMoneyInput(sanitized, row.currency);
        } catch (parseErr) {
          const ipcErr = normalizeIpcError(parseErr);
          if (ipcErr.code === "locked") {
            onLockedError();
            return;
          }
          setRowErrors((prev) => ({
            ...prev,
            [row.id]: t("register-invalid-money"),
          }));
          return;
        }
      }

      const res = await client.saveBalance({
        account_id: row.id,
        expected_version: row.version,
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
      setBusyRowId(null);
    }
  };

  const handleConfirmUnchanged = async (row: AccountRowDto) => {
    if (readOnly) {
      return;
    }
    setBusyRowId(row.id);
    setBanner(null);
    try {
      const res = await client.saveBalance({
        account_id: row.id,
        expected_version: row.version,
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
      setBusyRowId(null);
    }
  };

  const handlePaste = (row: AccountRowDto, e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (!pasted) {
      return;
    }
    e.preventDefault();
    const cleaned = sanitizeMoneyInput(pasted);
    setDrafts((prev) => ({ ...prev, [row.id]: cleaned }));
  };

  const handleOpenLogin = async (url: string) => {
    try {
      await client.openLoginUrl(url);
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    }
  };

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

      {banner && (
        <div className={`banner banner--${banner.kind}`} role="status">
          <span>{banner.text}</span>
          <button type="button" className="btn-sm btn-subtle" onClick={() => setBanner(null)}>
            {t("settings-close")}
          </button>
        </div>
      )}

      <div className="review-list-scroll">
        {data.rows.length === 0 ? (
          <div className="banner banner--success">{t("review-empty")}</div>
        ) : (
          data.rows.map((row) => {
            const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
            const accentColor = row.is_joint
              ? "var(--color-joint-accent)"
              : row.primary_owner_color || "var(--accent)";
            const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
            const draftValue = drafts[row.id] ?? "";
            const isBusy = busyRowId === row.id;

            return (
              <article
                key={row.id}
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
                      placeholder={t("review-balance-placeholder")}
                      value={draftValue}
                      disabled={isBusy || readOnly}
                      onChange={(e) => {
                        setDrafts((prev) => ({ ...prev, [row.id]: e.target.value }));
                        if (rowErrors[row.id]) {
                          setRowErrors((prev) => {
                            const next = { ...prev };
                            delete next[row.id];
                            return next;
                          });
                        }
                      }}
                      onPaste={(e) => handlePaste(row, e)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !readOnly) {
                          e.preventDefault();
                          void handleSave(row, false);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      disabled={isBusy || readOnly}
                      onClick={() => void handleSave(row, false)}
                    >
                      {t("review-save")}
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      disabled={isBusy || readOnly}
                      onClick={() => void handleConfirmUnchanged(row)}
                    >
                      {t("review-confirm-unchanged")}
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-subtle"
                      disabled={isBusy || readOnly}
                      onClick={() => void handleSave(row, true)}
                    >
                      {t("review-clear-balance")}
                    </button>
                    {row.login_url && (
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        onClick={() => void handleOpenLogin(row.login_url!)}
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
                  {rowErrors[row.id] && (
                    <div
                      role="alert"
                      className="field-hint"
                      style={{ color: "var(--status-stale-text)", fontWeight: 600 }}
                    >
                      {rowErrors[row.id]}
                    </div>
                  )}
                </div>
              </article>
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
